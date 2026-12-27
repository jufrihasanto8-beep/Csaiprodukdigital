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

/**
 * Link PDF yang dikirim sebagai dokumen WA: harus https dan langsung mengunduh file PDF.
 * Link berbagi Google Drive (…/file/d/ID/view) diubah ke link unduh langsung.
 */
function pdfAman(u) {
  const x = linkAman(String(u || '').trim());
  if (!x) return null;
  const url = new URL(x);
  if (url.hostname === 'drive.google.com') {
    const id = (url.pathname.match(/\/file\/d\/([\w-]{10,})/) || [])[1] || url.searchParams.get('id');
    if (id && /^[\w-]{10,}$/.test(id)) return `https://drive.google.com/uc?export=download&id=${id}`;
  }
  return x;
}

/* Nama file PDF di WA dari nama paket / judul: aman untuk nama file, selalu berakhiran .pdf */
function namaPdf(nama) {
  const n = String(nama || 'ebook').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'ebook';
  return /\.pdf$/i.test(n) ? n : `${n}.pdf`;
}

const MAKS_PDF_PAKET = 10;
const MAKS_PDF_GRATIS = 3;

/**
 * Daftar PDF sebuah paket / ebook gratis → [{ url, nama }] yang aman dikirim, urut, tanpa dobel.
 * Bentuk baru: pdfs: [{ url, nama }]. Bentuk lama (sebelum banyak PDF): pdf: 'https://...'.
 */
function daftarPdf(x) {
  const mentah = Array.isArray(x?.pdfs) && x.pdfs.length ? x.pdfs : (x?.pdf ? [{ url: x.pdf, nama: '' }] : []);
  const out = [], ada = new Set();
  for (const p of mentah) {
    const url = pdfAman(typeof p === 'string' ? p : p?.url);
    if (!url || ada.has(url)) continue;
    ada.add(url);
    out.push({ url, nama: String((typeof p === 'object' && p?.nama) || '').trim().slice(0, 100) });
  }
  return out;
}

/* Nama file tiap PDF: nama yang diisi, atau nama paket (+ nomor urut kalau lebih dari 1) */
function namaFilePdf(pdf, i, total, cadangan) {
  return namaPdf(pdf.nama || (total > 1 ? `${cadangan || 'ebook'} (${i + 1})` : cadangan));
}

/* Ebook gratis siap dikirim kalau ada link atau PDF */
const gratisSiap = product => !!(linkAman(product?.ebook_gratis?.link) || daftarPdf(product?.ebook_gratis).length);

module.exports = { daftarPaket, cariPaket, formatPaket, isiTemplate, linkAman, pdfAman, namaPdf, daftarPdf, namaFilePdf, gratisSiap, MAKS_PDF_PAKET, MAKS_PDF_GRATIS };
