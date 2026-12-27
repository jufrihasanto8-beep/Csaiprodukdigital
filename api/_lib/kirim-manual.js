/**
 * Kirim produk digital manual dari dashboard (cadangan kalau kirim otomatis gagal / customer minta ulang).
 *
 *  katalogKirim(W)  → semua produk workspace + paket & ebook gratis-nya, tiap link / PDF punya "kunci":
 *                       <product_id>|paket|<kode>|link       <product_id>|paket|<kode>|pdf|<i>
 *                       <product_id>|gratis||link            <product_id>|gratis||pdf|<i>
 *  kirimManual(...) → kirim kunci yang dipilih ke customer percakapan, lewat nomor WA percakapan itu.
 *                     Link = teks, PDF = dokumen. Berurutan sesuai daftar pilihan.
 *
 *  Batas waktu: 1 PDF bisa sampai ~80 detik, fungsi Vercel maks 180 detik, jadi kiriman berikutnya tidak
 *  dimulai lewat BATAS_MULAI_MS. Sisanya dikembalikan sebagai "belum" supaya bisa dikirim lagi.
 *  Tidak membuat order: kirim manual tidak dihitung closing.
 */
const { sbGet } = require('./helpers');
const { kirimTeks, kirimDokumen } = require('./send');
const { daftarPaket, daftarPdf, namaFilePdf, linkAman } = require('./paket');
const { simpanPesan } = require('./customer');

const BATAS_MULAI_MS = 90000;
const MAKS_PILIH = 25;

/* Produk → daftar item yang bisa dikirim */
function itemProduk(p) {
  const grup = [];
  for (const pk of daftarPaket(p)) {
    const kode = pk.kode || pk.nama;
    const nama = pk.nama || pk.kode;
    const isi = [];
    const link = linkAman(pk.link);
    if (link) isi.push({ kunci: `${p.id}|paket|${kode}|link`, jenis: 'link', label: 'Link', url: link });
    daftarPdf(pk).forEach((f, i, arr) => isi.push({ kunci: `${p.id}|paket|${kode}|pdf|${i}`, jenis: 'pdf', label: namaFilePdf(f, i, arr.length, nama), url: f.url, ke: i + 1, dari: arr.length }));
    if (isi.length) grup.push({ judul: nama, sumber: 'paket', kode, isi });
  }
  const g = p.ebook_gratis;
  if (g) {
    const judul = g.judul || 'Ebook gratis';
    const isi = [];
    const link = linkAman(g.link);
    if (link) isi.push({ kunci: `${p.id}|gratis||link`, jenis: 'link', label: 'Link', url: link });
    daftarPdf(g).forEach((f, i, arr) => isi.push({ kunci: `${p.id}|gratis||pdf|${i}`, jenis: 'pdf', label: namaFilePdf(f, i, arr.length, judul), url: f.url, ke: i + 1, dari: arr.length }));
    if (isi.length) grup.push({ judul: `🎁 ${judul}`, sumber: 'gratis', kode: '', isi });
  }
  return grup;
}

async function katalogKirim(W) {
  const rows = await sbGet('products', `?workspace_id=eq.${W}&order=created_at.asc&select=id,nama,aktif,paket,ebook_gratis`);
  return rows.map(p => ({ id: p.id, nama: p.nama, aktif: p.aktif !== false,
    grup: itemProduk(p).map(g => ({ ...g, isi: g.isi.map(({ url, ...x }) => x) })) }));   // url tidak perlu ke browser
}

/**
 * → { terkirim: [kunci], belum: [kunci], gagal: [{kunci, error}] }
 */
async function kirimManual({ W, conv, pilih, user }) {
  const kunci = [...new Set((Array.isArray(pilih) ? pilih : []).map(String))];
  if (!kunci.length) { const e = new Error('Pilih minimal satu link atau PDF'); e.status = 400; throw e; }
  if (kunci.length > MAKS_PILIH) { const e = new Error(`Maksimal ${MAKS_PILIH} item sekali kirim`); e.status = 400; throw e; }

  const [[product], [customer]] = await Promise.all([
    sbGet('products', `?id=eq.${conv.product_id}&workspace_id=eq.${W}&select=id,wa_session_id&limit=1`),
    sbGet('customers', `?id=eq.${conv.customer_id}&workspace_id=eq.${W}&limit=1`),
  ]);
  if (!product?.wa_session_id) { const e = new Error('Percakapan ini belum punya nomor WA'); e.status = 400; throw e; }
  if (!customer) { const e = new Error('Customer tidak ditemukan'); e.status = 400; throw e; }

  // Item hanya dari produk workspace ini (kunci dari browser dicocokkan ke katalog server)
  const ids = [...new Set(kunci.map(k => k.split('|')[0]).filter(x => /^[0-9a-f-]{36}$/i.test(x)))];
  const produk = ids.length ? await sbGet('products', `?workspace_id=eq.${W}&id=in.(${ids.join(',')})&select=id,nama,paket,ebook_gratis`) : [];
  const peta = {};
  for (const p of produk) for (const g of itemProduk(p)) for (const it of g.isi) peta[it.kunci] = { ...it, judul: g.judul.replace(/^🎁 /, '') };
  const salah = kunci.filter(k => !peta[k]);
  if (salah.length) { const e = new Error('Ada pilihan yang tidak ada lagi di katalog, buka ulang daftarnya'); e.status = 400; throw e; }

  const jid = customer.reply_jid || customer.wa_number;
  const pernahChat = await sbGet('conv_messages', `?conversation_id=eq.${conv.id}&role=eq.customer&select=id&limit=1`);
  let outbound = !pernahChat.length;
  const mulai = Date.now();
  const hasil = { terkirim: [], belum: [], gagal: [] };
  for (const k of kunci) {
    if (hasil.terkirim.length + hasil.gagal.length > 0 && Date.now() - mulai > BATAS_MULAI_MS) { hasil.belum.push(k); continue; }
    const it = peta[k];
    try {
      if (it.jenis === 'link') {
        const teks = `Ini ebook *${it.judul}* kak 🙏\n${it.url}`;
        await kirimTeks(product.wa_session_id, jid, teks, outbound);
        await simpanPesan(conv.id, 'cs', teks, null, user.id);
      } else {
        const caption = `📘 ${it.judul}${it.dari > 1 ? ` (${it.ke}/${it.dari})` : ''}`;
        await kirimDokumen(product.wa_session_id, jid, { url: it.url, namaFile: it.label, caption }, outbound);
        await simpanPesan(conv.id, 'cs', `[PDF] ${it.label}\n${caption}`, null, user.id);
      }
      outbound = false;   // hanya pesan pertama ke nomor yang belum pernah chat yang dihitung outbound
      hasil.terkirim.push(k);
    } catch (e) {
      hasil.gagal.push({ kunci: k, error: e.message });
    }
  }
  const ringkas = `Kirim manual oleh ${user.nama}: ${hasil.terkirim.length} terkirim` +
    (hasil.gagal.length ? `, ${hasil.gagal.length} gagal` : '') + (hasil.belum.length ? `, ${hasil.belum.length} belum sempat` : '');
  await simpanPesan(conv.id, 'sistem', ringkas).catch(() => {});
  return hasil;
}

module.exports = { katalogKirim, kirimManual, itemProduk, MAKS_PILIH };
