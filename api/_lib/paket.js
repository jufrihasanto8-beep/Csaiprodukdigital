/**
 * Paket & template pesan — fungsi murni (tanpa database), dipakai webhook, order-masuk, QC dan tes.
 */
const { rp } = require('./helpers');

function daftarPaket(product) {
  return (Array.isArray(product?.paket) ? product.paket : []).filter(p => p && (p.kode || p.nama));
}

const norm = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/* Cari paket dari kiriman order ADSY: cocokkan kode dulu, lalu nama. Produk dengan 1 paket boleh tanpa paket. */
function cariPaket(product, kiriman) {
  const list = daftarPaket(product);
  const k = norm(kiriman);
  if (!k) return list.length === 1 ? list[0] : null;
  return list.find(p => norm(p.kode) === k) || list.find(p => norm(p.nama) === k) || null;
}

function formatPaket(product) {
  return daftarPaket(product).map(p =>
    `${p.prioritas ? '⭐ ' : ''}${p.nama || p.kode}${p.kode && p.nama ? ` (kode ${p.kode})` : ''} = ${rp(p.harga)}${p.isi ? ` — ${p.isi}` : ''}`
  ).join('\n');
}

/* Isi {nama}, {paket}, {link}, {judul}, {total} di template */
function isiTemplate(tmpl, data) {
  return String(tmpl || '').replace(/\{(nama|paket|link|judul|total)\}/g, (_, k) => {
    if (k === 'nama') return data.nama ? String(data.nama).split(' ')[0] : '';
    if (k === 'total') return rp(data.total);
    return data[k] ?? '';
  }).replace(/ {2,}/g, ' ');
}

function linkAman(u) {
  try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : null; } catch { return null; }
}

module.exports = { daftarPaket, cariPaket, formatPaket, isiTemplate, linkAman };
