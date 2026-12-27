/**
 * Tambah lead manual (owner & CS): nama + nomor WA + produk (paket opsional).
 * Bot menyapa duluan lewat nomor WA produk itu, lalu percakapan berjalan normal
 * (jualan → bukti TF → QC → ACC = closing).
 *
 *  - Satu lead per panggilan. Banyak lead dikirim satu-satu dari browser dengan jeda acak,
 *    supaya nomor bot tidak dianggap spam oleh WhatsApp.
 *  - Nomor yang sudah punya percakapan / order di workspace ini dilewati (tidak disapa).
 *  - Sapaan dikirim dulu; customer + percakapan baru dibuat kalau sapaan berhasil,
 *    jadi lead yang gagal bisa dicoba lagi.
 */
const { sbGet, normalizeWA } = require('./helpers');
const { cariAtauBuatCustomer, updateState, simpanPesan } = require('./customer');
const { percakapanUntukProduk } = require('./rute');
const { kirimTeks } = require('./send');
const { cariPaket } = require('./paket');

const PESAN_LEAD = 'Halo kak {nama} 👋 Aku {cs} dari {produk}. Kemarin kakak sempat tertarik sama ebook {produk} ya? Ada yang mau ditanyakan dulu kak? 😊';
const UUID = /^[0-9a-f-]{36}$/i;

function galat(pesan, status = 400) { const e = new Error(pesan); e.status = status; return e; }

function isiPesan(tmpl, { nama, produk, paket, cs }) {
  const depan = String(nama || '').trim().split(/\s+/)[0] || '';
  return String(tmpl || PESAN_LEAD)
    .replace(/\{nama\}/g, depan)
    .replace(/\{produk\}/g, produk || '')
    .replace(/\{paket\}/g, paket || '')
    .replace(/\{cs\}/g, cs || 'CS')
    .replace(/kak\s+(?=[👋,.!?])/g, 'kak ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/* Produk yang bisa dipakai lead manual: yang sudah punya nomor WA */
async function produkLead(W) {
  const rows = await sbGet('products', `?workspace_id=eq.${W}&order=created_at.asc&select=id,nama,aktif,wa_session_id,paket,persona_cs_nama`);
  return rows.filter(p => p.wa_session_id).map(p => ({ id: p.id, nama: p.nama, aktif: p.aktif !== false, cs: p.persona_cs_nama || 'Sari',
    paket: (Array.isArray(p.paket) ? p.paket : []).filter(k => k && (k.kode || k.nama)).map(k => ({ kode: k.kode || k.nama, nama: k.nama || k.kode })) }));
}

/* → { ok:true, conv_id } | { ok:false, lewati:true, alasan } */
async function tambahLead({ W, b, user }) {
  if (!UUID.test(b.product_id || '')) throw galat('Pilih produk dulu');
  const [product] = await sbGet('products', `?id=eq.${b.product_id}&workspace_id=eq.${W}&limit=1`);
  if (!product) throw galat('Produk tidak ditemukan', 404);
  if (!product.wa_session_id) throw galat('Produk ini belum punya nomor WA');
  if (product.aktif === false) throw galat('Produk ini nonaktif');
  const paket = b.paket ? cariPaket(product, b.paket) : null;
  if (b.paket && !paket) throw galat('Paket tidak ditemukan');

  const nama = String(b.nama || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const wa = normalizeWA(b.nomor);
  if (!/^62\d{8,12}$/.test(wa)) throw galat('Nomor WA tidak valid');

  // Nomor yang sudah pernah ngobrol / beli tidak disapa lagi
  const [lama] = await sbGet('customers', `?workspace_id=eq.${W}&wa_number=eq.${wa}&select=id&limit=1`);
  if (lama) {
    const [[c], [o]] = await Promise.all([
      sbGet('conversations', `?workspace_id=eq.${W}&customer_id=eq.${lama.id}&select=id&limit=1`),
      sbGet('orders', `?workspace_id=eq.${W}&customer_id=eq.${lama.id}&select=id&limit=1`),
    ]);
    if (c || o) return { ok: false, lewati: true, alasan: o ? 'sudah pernah order' : 'sudah punya percakapan' };
  }

  const pesan = isiPesan(b.pesan, { nama, produk: product.nama, paket: paket ? (paket.nama || paket.kode) : '', cs: product.persona_cs_nama || 'Sari' });  // sama dengan nama default di prompt AI
  try {
    await kirimTeks(product.wa_session_id, wa, pesan, true);
  } catch (e) {
    throw galat(`Gagal kirim WA: ${e.message}`, 502);
  }

  const customer = await cariAtauBuatCustomer(W, wa, nama || null, null);
  const { conv } = await percakapanUntukProduk({ W, customer, p: product, sumber: 'manual' });
  await simpanPesan(conv.id, 'sistem', `Lead manual ditambahkan oleh ${user?.nama || 'CS'}${paket ? ` · minat ${paket.nama || paket.kode}` : ''}`);
  await simpanPesan(conv.id, 'ai', pesan);
  await updateState(conv.id, { produk_pasti: true, lead_manual_at: new Date().toISOString(), paket_minat: paket ? (paket.nama || paket.kode) : undefined },
    { status: 'aktif', sumber: 'manual', last_preview: pesan.slice(0, 200), last_role: 'ai' });
  return { ok: true, conv_id: conv.id };
}

module.exports = { tambahLead, produkLead, isiPesan, PESAN_LEAD };
