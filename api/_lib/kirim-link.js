/**
 * Kirim link ebook ke customer.
 *  - kirimGratis : ebook gratis (1x per percakapan), dicatat sebagai order jenis 'gratis'
 *  - kirimOrder  : order berbayar yang sudah ACC → pesan pengantar berisi link paket
 *  Link dan/atau PDF: kalau dua-duanya diisi, link dikirim dulu (pesan pengantar), lalu file PDF.
 *  Kalau cuma PDF, PDF dikirim dengan pengantar sebagai keterangan.
 */
const { sbGet, sbPost, sbPatch } = require('./helpers');
const { kirimTeks, kirimDokumen } = require('./send');
const { isiTemplate, cariPaket, linkAman, pdfAman, namaPdf } = require('./paket');
const { ambilWorkspace, wsAktif } = require('./auth');

const MAKS_COBA = 5;
const CAPTION_GRATIS = 'Ini ebook gratis buat kakak: *{judul}* 🎁\nSemoga bermanfaat ya kak 🙏';
const CAPTION_ORDER = 'Halo kak {nama}, pembayarannya sudah kami cek ✅\nIni ebook *{paket}* kakak (PDF). Simpan file-nya ya kak. Selamat mencoba 🙏';

async function kirimGratis({ product, conv, customer, sessionId }) {
  const g = product.ebook_gratis;
  const link = linkAman(g?.link);
  const pdf = pdfAman(g?.pdf);
  if (!link && !pdf) return { ok: false, alasan: 'link / PDF ebook gratis belum diisi' };
  if (conv.state?.gratis_terkirim_at) return { ok: false, alasan: 'sudah pernah dikirim' };
  const jid = customer.reply_jid || customer.wa_number;
  const catatan = [];
  if (link) {
    const teks = isiTemplate(product.pesan_gratis, { nama: customer.nama, judul: g.judul, link });
    await kirimTeks(sessionId, jid, teks);
    catatan.push(teks);
  }
  if (pdf) {
    const nama = namaPdf(g.judul);
    const caption = link ? `📘 ${g.judul || 'Ebook gratis'}` : isiTemplate(CAPTION_GRATIS, { judul: g.judul || 'Ebook gratis' });
    try {
      await kirimDokumen(sessionId, jid, { url: pdf, namaFile: nama, caption });
      catatan.push(`[PDF] ${nama}\n${caption}`);
    } catch (e) {
      if (!link) throw e;   // link sudah sampai; PDF gagal cukup dicatat
      catatan.push(`⚠️ PDF ${nama} gagal dikirim: ${e.message}`);
    }
  }
  await sbPost('orders', {
    workspace_id: product.workspace_id, product_id: product.id, customer_id: customer.id, conversation_id: conv.id, jenis: 'gratis',
    paket_nama: g.judul, link: link || pdf, total: 0, qc_status: 'approved', status_kirim: 'terkirim', terkirim_at: new Date().toISOString(),
    customer_nama: customer.nama, customer_phone: customer.wa_number, product_nama: product.nama,
  }, 'return=minimal').catch(e => console.error('[gratis] catat order gagal:', e.message));
  return { ok: true, teks: catatan.join('\n\n') };
}

/* Kirim link paket untuk order yang sudah ACC. Link diambil dari produk saat ini (kalau link diganti, yang terbaru yang dikirim). */
async function kirimOrder(orderId) {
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
    const pdf = pdfAman(paket?.pdf);
    if (!link && !pdf) throw new Error(`link / PDF paket ${order.paket_kode || order.paket_nama || ''} belum diisi di produk`);
    const data = { nama: customer.nama || order.customer_nama, paket: paket?.nama || order.paket_nama || 'paket', link, total: order.total };
    const jid = customer.reply_jid || customer.wa_number;
    // Customer form yang belum pernah chat → pesan ini pesan pertama ke nomornya (dihitung outbound di VPS)
    const pernahChat = order.conversation_id
      ? await sbGet('conv_messages', `?conversation_id=eq.${order.conversation_id}&role=eq.customer&select=id&limit=1`).catch(() => [{}])
      : [];
    let outbound = !pernahChat.length;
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
    // 2. File PDF
    if (pdf) {
      const nama = namaPdf(paket?.nama || order.paket_nama);
      const caption = link ? `📘 ${data.paket}` : isiTemplate(CAPTION_ORDER, data);
      await kirimDokumen(product.wa_session_id, jid, { url: pdf, namaFile: nama, caption }, outbound);
      await catat(`[PDF] ${nama}\n${caption}`);
    }
    Object.assign(patch, { link: link || pdf, status_kirim: 'terkirim', terkirim_at: new Date().toISOString() });
  } catch (e) {
    patch.kirim_error = e.message.slice(0, 300);
    patch.status_kirim = patch.kirim_coba >= MAKS_COBA ? 'gagal' : 'belum';
    console.error(`[kirimOrder] ${order.id}:`, e.message);
  }
  await sbPatch('orders', `?id=eq.${order.id}`, patch);
  return { ok: !patch.kirim_error, status: patch.status_kirim, error: patch.kirim_error };
}

module.exports = { kirimGratis, kirimOrder };
