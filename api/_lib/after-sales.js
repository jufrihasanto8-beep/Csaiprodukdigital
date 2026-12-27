/**
 * Setelah customer beli (after-sales):
 *  - kirimUlangEbook : penanda [KIRIM_ULANG] → kirim ulang link / PDF paket dari order lunas terakhir chat ini.
 *                      Dibatasi MAKS_KIRIM_ULANG kali per 24 jam per percakapan (state.kirim_ulang = daftar waktu).
 *  - eskalasiKeCs    : penanda [ESKALASI] (komplain / refund / minta admin) → chat pindah ke Eskalasi, AI mati,
 *                      grup WA tim diberi tahu (grup QC, cadangan grup rekap).
 */
const { sbGet, sbPatch } = require('./helpers');
const { kirimTeks, kirimDokumen } = require('./send');
const { cariPaket, linkAman, daftarPdf, namaFilePdf } = require('./paket');
const { simpanPesan } = require('./customer');
const { grupNotif } = require('./auth');

const MAKS_KIRIM_ULANG = 2;
const JENDELA_MS = 24 * 3600 * 1000;
const BATAS_MULAI_MS = 90000;   // sama dengan kirim manual: 1 PDF bisa ~80 detik, fungsi maks 180 detik

function kirimUlangTerbaru(state, now = Date.now()) {
  return (Array.isArray(state?.kirim_ulang) ? state.kirim_ulang : []).filter(t => now - new Date(t).getTime() < JENDELA_MS);
}
const sisaKirimUlang = (state, now) => MAKS_KIRIM_ULANG - kirimUlangTerbaru(state, now).length;

/* → { ok, terkirim, sisa, paket, alasan } */
async function kirimUlangEbook({ W, product, conv, customer, sessionId, jid }) {
  const [o] = await sbGet('orders', `?workspace_id=eq.${W}&conversation_id=eq.${conv.id}&jenis=eq.berbayar&qc_status=eq.approved&order=qc_at.desc.nullslast&limit=1`);
  if (!o) return { ok: false, alasan: 'belum ada order lunas di chat ini' };
  const prod = o.product_id === product.id ? product : (await sbGet('products', `?id=eq.${o.product_id}&workspace_id=eq.${W}&limit=1`))[0];
  const pk = prod ? cariPaket(prod, o.paket_kode || o.paket_nama) : null;
  const paket = pk ? (pk.nama || pk.kode) : (o.paket_nama || 'paket');
  const link = linkAman(pk?.link);
  const pdfs = pk ? daftarPdf(pk) : [];
  if (!link && !pdfs.length) return { ok: false, paket, alasan: `paket ${paket} belum punya link / PDF` };

  const tujuan = jid || customer.reply_jid || customer.wa_number;
  const mulai = Date.now();
  let terkirim = 0, sisa = 0;
  if (link) {
    const teks = `Ini ebook *${paket}* kak, aku kirim ulang ya 🙏\n${link}`;
    await kirimTeks(sessionId, tujuan, teks);
    await simpanPesan(conv.id, 'sistem', teks);
    terkirim++;
  }
  for (const [i, f] of pdfs.entries()) {
    if (terkirim && Date.now() - mulai > BATAS_MULAI_MS) { sisa = pdfs.length - i; break; }
    const nama = namaFilePdf(f, i, pdfs.length, paket);
    const caption = `📘 ${paket}${pdfs.length > 1 ? ` (${i + 1}/${pdfs.length})` : ''}`;
    await kirimDokumen(sessionId, tujuan, { url: f.url, namaFile: nama, caption });
    await simpanPesan(conv.id, 'sistem', `[PDF] ${nama}\n${caption}`);
    terkirim++;
  }
  return { ok: true, terkirim, sisa, paket };
}

async function eskalasiKeCs({ W, product, conv, customer, sessionId, pesan }) {
  await sbPatch('conversations', `?id=eq.${conv.id}&workspace_id=eq.${W}`, { status: 'eskalasi', ai_aktif: false, eskalasi_at: new Date().toISOString() });
  await simpanPesan(conv.id, 'sistem', '🚨 Customer komplain / minta bantuan admin. Bot mengoper ke CS, AI dimatikan untuk chat ini.');
  const grup = grupNotif(product, 'qc') || grupNotif(product, 'recap');
  if (grup && sessionId) {
    const kutip = String(pesan || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const notif = `🚨 Perlu CS: customer komplain / minta bantuan\n${product?.nama || '-'}\n${customer?.nama || '-'} · ${customer?.wa_number || '-'}${kutip ? `\n"${kutip}"` : ''}\nBuka Percakapan → tab Eskalasi.`;
    await kirimTeks(sessionId, grup, notif).catch(e => console.error('[eskalasi] notif grup gagal:', e.message));
  }
}

module.exports = { kirimUlangEbook, eskalasiKeCs, kirimUlangTerbaru, sisaKirimUlang, MAKS_KIRIM_ULANG };
