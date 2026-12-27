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
 *  - Sapaan ditulis AI, beda-beda tiap orang (lebih natural dan tidak seragam = lebih aman dari blokir).
 *    Template dari CS dipakai sebagai arahan, dan sebagai cadangan kalau AI gagal / key AI belum diisi.
 */
const { sbGet, normalizeWA } = require('./helpers');
const { cariAtauBuatCustomer, updateState, simpanPesan } = require('./customer');
const { percakapanUntukProduk } = require('./rute');
const { kirimTeks } = require('./send');
const { cariPaket } = require('./paket');
const { resolveAI, callClaude } = require('./ai');
const { hapusPenanda } = require('./markers');

const AI_MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';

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

/* Sapaan pembuka ditulis AI → teks, atau null (pakai template) */
async function sapaanAI({ product, nama, paket, cs, arahan }) {
  const ai = resolveAI(product);
  if (!ai.key) return null;
  const info = String(product.product_knowledge || '').replace(/\s+/g, ' ').slice(0, 1200);
  const sistem = `Kamu ${cs}, CS WhatsApp produk digital (ebook) "${product.nama}". Tulis SATU pesan WhatsApp pembuka untuk calon pembeli yang belum pernah chat dan belum bayar. Kita yang menyapa duluan.
- Bahasa Indonesia santai dan sopan, sapa "kak" + nama depannya, perkenalkan diri singkat sebagai ${cs} dari ${product.nama}.
- 2–3 kalimat pendek, emoji secukupnya (maks 2). Akhiri dengan satu pertanyaan ringan yang mengajak membalas.
- Variasikan susunan kalimat, jangan kaku seperti template, jangan seperti iklan massal.
- JANGAN tulis harga, link, nomor rekening, diskon atau janji apa pun. Jangan pakai tanda kutip.
- Tulis pesannya saja, tanpa penjelasan.
${info ? `\nInfo produk (untuk konteks, jangan disalin panjang):\n${info}` : ''}
${arahan ? `\nArahan / contoh gaya dari tim (boleh diubah susunannya):\n${arahan}` : ''}`;
  const minta = `Nama calon pembeli: ${nama || '(tidak diketahui, sapa "kak" saja)'}${paket ? `\nDia tertarik: ${paket}` : ''}`;
  try {
    const teks = hapusPenanda(await callClaude(sistem, [{ role: 'user', content: minta }], AI_MODEL, ai.key, ai.base, ai.fallback))
      .replace(/^["'“”]+|["'“”]+$/g, '').trim();
    return teks && teks.length >= 10 && teks.length <= 600 ? teks : null;
  } catch (e) {
    console.error('[lead-manual] sapaan AI gagal:', e.message);
    return null;
  }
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

  const cs = product.persona_cs_nama || 'Sari';   // sama dengan nama default di prompt AI
  const paketNama = paket ? (paket.nama || paket.kode) : '';
  const cadangan = isiPesan(b.pesan, { nama, produk: product.nama, paket: paketNama, cs });
  const ai = await sapaanAI({ product, nama, paket: paketNama, cs, arahan: String(b.pesan || '').trim() ? cadangan : '' });
  const pesan = ai || cadangan;
  try {
    await kirimTeks(product.wa_session_id, wa, pesan, true);
  } catch (e) {
    throw galat(`Gagal kirim WA: ${e.message}`, 502);
  }

  const customer = await cariAtauBuatCustomer(W, wa, nama || null, null);
  const { conv } = await percakapanUntukProduk({ W, customer, p: product, sumber: 'manual' });
  await simpanPesan(conv.id, 'sistem', `Lead manual ditambahkan oleh ${user?.nama || 'CS'}${paket ? ` · minat ${paket.nama || paket.kode}` : ''}`);
  await simpanPesan(conv.id, 'ai', pesan);
  await updateState(conv.id, { produk_pasti: true, lead_manual_at: new Date().toISOString(), sapa_lead: pesan.slice(0, 500), paket_minat: paket ? (paket.nama || paket.kode) : undefined },
    { status: 'aktif', sumber: 'manual', last_preview: pesan.slice(0, 200), last_role: 'ai' });
  return { ok: true, conv_id: conv.id, pakai_ai: !!ai };
}

module.exports = { tambahLead, produkLead, isiPesan, PESAN_LEAD };
