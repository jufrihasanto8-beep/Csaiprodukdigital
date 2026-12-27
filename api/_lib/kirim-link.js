/**
 * Kirim link ebook ke customer.
 *  - kirimGratis : ebook gratis (1x per percakapan), dicatat sebagai order jenis 'gratis'
 *  - kirimOrder  : order berbayar yang sudah ACC → pesan pengantar berisi link paket
 *  Link dan/atau PDF (bisa beberapa PDF): link dikirim dulu (pesan pengantar), lalu tiap PDF satu per satu sebagai dokumen.
 *  Kalau cuma PDF, PDF pertama membawa pengantar sebagai keterangan.
 *
 *  Batas waktu: satu PDF bisa makan sampai ~80 detik (gateway unduh + kirim), fungsi Vercel maks 180 detik.
 *  Jadi PDF baru hanya dimulai kalau waktu yang terpakai belum lewat BATAS_MULAI_MS; sisanya dikirim di
 *  percobaan berikutnya (tombol kirim ulang / cron tiap 10 menit). PDF yang sudah sampai dicatat di
 *  orders.pdf_terkirim, jadi tidak pernah dikirim dobel.
 */
const { sbGet, sbPost, sbPatch } = require('./helpers');
const { kirimTeks, kirimDokumen } = require('./send');
const { isiTemplate, cariPaket, linkAman, daftarPdf, namaFilePdf } = require('./paket');
const { ambilWorkspace, wsAktif } = require('./auth');

const MAKS_COBA = 5;
const BATAS_MULAI_MS = 60000;         // order berbayar: PDF berikutnya tidak dimulai lewat dari ini
const BATAS_MULAI_GRATIS_MS = 40000;  // ebook gratis (dipanggil dari webhook yang sudah memakai waktu untuk AI)
const CAPTION_GRATIS = 'Ini ebook gratis buat kakak: *{judul}* 🎁\nSemoga bermanfaat ya kak 🙏';
const CAPTION_ORDER = 'Halo kak {nama}, pembayarannya sudah kami cek ✅\nIni ebook *{paket}* kakak (PDF). Simpan file-nya ya kak. Selamat mencoba 🙏';

async function kirimGratis({ product, conv, customer, sessionId }) {
  const mulai = Date.now();
  const g = product.ebook_gratis;
  const link = linkAman(g?.link);
  const pdfs = daftarPdf(g);
  if (!link && !pdfs.length) return { ok: false, alasan: 'link / PDF ebook gratis belum diisi' };
  if (conv.state?.gratis_terkirim_at) return { ok: false, alasan: 'sudah pernah dikirim' };
  const jid = customer.reply_jid || customer.wa_number;
  const judul = g.judul || 'Ebook gratis';
  const catatan = [];
  let adaYangSampai = false;
  if (link) {
    const teks = isiTemplate(product.pesan_gratis, { nama: customer.nama, judul: g.judul, link });
    await kirimTeks(sessionId, jid, teks);
    catatan.push(teks);
    adaYangSampai = true;
  }
  for (const [i, f] of pdfs.entries()) {
    const nama = namaFilePdf(f, i, pdfs.length, judul);
    if (i > 0 && Date.now() - mulai > BATAS_MULAI_GRATIS_MS) { catatan.push(`⚠️ PDF ${nama} tidak sempat dikirim (waktu habis)`); continue; }
    const caption = adaYangSampai ? `📘 ${judul}${pdfs.length > 1 ? ` (${i + 1}/${pdfs.length})` : ''}` : isiTemplate(CAPTION_GRATIS, { judul });
    try {
      await kirimDokumen(sessionId, jid, { url: f.url, namaFile: nama, caption });
      catatan.push(`[PDF] ${nama}\n${caption}`);
      adaYangSampai = true;
    } catch (e) {
      if (!adaYangSampai) throw e;   // belum ada yang sampai sama sekali → gagal, bisa dicoba lagi nanti
      catatan.push(`⚠️ PDF ${nama} gagal dikirim: ${e.message}`);
    }
  }
  await sbPost('orders', {
    workspace_id: product.workspace_id, product_id: product.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'gratis',
    paket_nama: g.judul, link: link || pdfs[0]?.url, total: 0, qc_status: 'approved', status_kirim: 'terkirim', terkirim_at: new Date().toISOString(),
    customer_nama: customer.nama, customer_phone: customer.wa_number, product_nama: product.nama,
  }, 'return=minimal').catch(e => console.error('[gratis] catat order gagal:', e.message));
  return { ok: true, teks: catatan.join('\n\n') };
}

/* Kirim link paket untuk order yang sudah ACC. Link diambil dari produk saat ini (kalau link diganti, yang terbaru yang dikirim). */
async function kirimOrder(orderId, { batasMulaiMs = BATAS_MULAI_MS } = {}) {
  const mulai = Date.now();
  const [order] = await sbGet('orders', `?id=eq.${orderId}&limit=1`);
  if (!order) throw new Error('order tidak ditemukan');
  if (order.qc_status !== 'approved') throw new Error('order belum di-ACC');
  if (order.status_kirim === 'terkirim') return { ok: true, status: 'terkirim', sudah: true };
  const patch = { kirim_coba: (order.kirim_coba || 0) + 1, kirim_error: null };
  try {
    const [[product], [customer]] = await Promise.all([
      sbGet('products', `?id=eq.${order.product_id}&limit=1`),
      sbGet('customers', `?id=eq.${order.customer_id}&limit=1`),
    ]);
    if (!product?.wa_session_id) throw new Error('produk tidak punya WA session id');
    if (product.workspace_id !== order.workspace_id) throw new Error('produk bukan milik workspace order ini');
    if (!wsAktif(await ambilWorkspace(product.workspace_id))) throw new Error('workspace belum aktif / disuspend');
    if (!customer) throw new Error('customer tidak ditemukan');
    const paket = cariPaket(product, order.paket_kode || order.paket_nama);
    const link = linkAman(paket?.link || order.link);
    const pdfs = daftarPdf(paket);
    if (!link && !pdfs.length) throw new Error(`link / PDF paket ${order.paket_kode || order.paket_nama || ''} belum diisi di produk`);
    const data = { nama: customer.nama || order.customer_nama, paket: paket?.nama || order.paket_nama || 'paket', link, total: order.total };
    const jid = customer.reply_jid || customer.wa_number;
    // Customer form yang belum pernah chat → pesan ini pesan pertama ke nomornya (dihitung outbound di VPS)
    const pernahChat = order.conversation_id
      ? await sbGet('conv_messages', `?conversation_id=eq.${order.conversation_id}&role=eq.customer&select=id&limit=1`).catch(() => [{}])
      : [];
    const sudahPdf = Array.isArray(order.pdf_terkirim) ? [...order.pdf_terkirim] : [];
    let outbound = !pernahChat.length && !sudahPdf.length;
    const catat = isi => order.conversation_id
      ? sbPost('conv_messages', { conversation_id: order.conversation_id, role: 'sistem', isi }, 'return=minimal').catch(() => {})
      : null;

    // 1. Pesan pengantar + link. order.link terisi = pesan ini sudah sampai di percobaan sebelumnya (jangan kirim dobel)
    if (link && !order.link) {
      const teks = isiTemplate(product.pesan_pengantar, data);
      await kirimTeks(product.wa_session_id, jid, teks, outbound);
      outbound = false;
      await sbPatch('orders', `?id=eq.${order.id}`, { link });
      await catat(teks);
    } else if (link) outbound = false;

    // 2. File PDF satu per satu, urut. Yang sudah sampai (orders.pdf_terkirim) dilewati.
    let sisa = 0;
    for (const [i, f] of pdfs.entries()) {
      if (sudahPdf.includes(f.url)) continue;
      if (Date.now() - mulai > batasMulaiMs) { sisa = pdfs.filter(x => !sudahPdf.includes(x.url)).length; break; }
      const nama = namaFilePdf(f, i, pdfs.length, data.paket);
      const urut = pdfs.length > 1 ? ` (${i + 1}/${pdfs.length})` : '';
      const caption = link || sudahPdf.length ? `📘 ${data.paket}${urut}` : isiTemplate(CAPTION_ORDER, data) + (urut ? `\nFile${urut}` : '');
      await kirimDokumen(product.wa_session_id, jid, { url: f.url, namaFile: nama, caption }, outbound);
      outbound = false;
      sudahPdf.push(f.url);
      // dicatat langsung (bukan di akhir) supaya kalau fungsi berhenti di tengah, PDF ini tidak dikirim lagi
      await sbPatch('orders', `?id=eq.${order.id}`, { pdf_terkirim: sudahPdf }).catch(e => console.error('[kirimOrder] catat pdf_terkirim:', e.message));
      await catat(`[PDF] ${nama}\n${caption}`);
    }

    if (sisa) {
      // Sebagian sudah sampai, sisanya dilanjut percobaan berikutnya. Tidak dihitung sebagai percobaan gagal.
      Object.assign(patch, { kirim_coba: order.kirim_coba || 0, status_kirim: 'belum',
        kirim_error: `Sebagian terkirim (${pdfs.length - sisa}/${pdfs.length} PDF), sisanya dikirim otomatis` });
      patch.sebagian = true;
    } else {
      Object.assign(patch, { link: link || pdfs[0]?.url, status_kirim: 'terkirim', terkirim_at: new Date().toISOString() });
    }
  } catch (e) {
    patch.kirim_error = e.message.slice(0, 300);
    patch.status_kirim = patch.kirim_coba >= MAKS_COBA ? 'gagal' : 'belum';
    console.error(`[kirimOrder] ${order.id}:`, e.message);
  }
  const sebagian = !!patch.sebagian;
  delete patch.sebagian;
  await sbPatch('orders', `?id=eq.${order.id}`, patch);
  return { ok: !patch.kirim_error || sebagian, status: patch.status_kirim, error: patch.kirim_error, sebagian };
}

module.exports = { kirimGratis, kirimOrder };
