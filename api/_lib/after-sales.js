/**
 * Setelah customer beli (after-sales) / butuh orang:
 *  - eskalasiKeCs : penanda [ESKALASI] (komplain, minta refund, minta admin, ebook hilang / tidak bisa dibuka)
 *                   → chat pindah ke Eskalasi, AI mati, grup WA tim diberi tahu (grup QC, cadangan grup rekap).
 *                   Bot tidak mengirim file sendiri; CS yang kirim ulang lewat tombol Kirim Produk.
 */
const { sbPatch } = require('./helpers');
const { kirimTeks } = require('./send');
const { simpanPesan } = require('./customer');
const { grupNotif } = require('./auth');

async function eskalasiKeCs({ W, product, conv, customer, sessionId, pesan }) {
  await sbPatch('conversations', `?id=eq.${conv.id}&workspace_id=eq.${W}`, { status: 'eskalasi', ai_aktif: false, eskalasi_at: new Date().toISOString() });
  await simpanPesan(conv.id, 'sistem', '🚨 Customer butuh bantuan admin (komplain / refund / ebook hilang). Bot mengoper ke CS, AI dimatikan untuk chat ini.');
  const grup = grupNotif(product, 'qc') || grupNotif(product, 'recap');
  if (grup && sessionId) {
    const kutip = String(pesan || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const notif = `🚨 Perlu CS: customer butuh bantuan admin\n${product?.nama || '-'}\n${customer?.nama || '-'} · ${customer?.wa_number || '-'}${kutip ? `\n"${kutip}"` : ''}\nBuka Percakapan → tab Eskalasi.`;
    await kirimTeks(sessionId, grup, notif).catch(e => console.error('[eskalasi] notif grup gagal:', e.message));
  }
}

module.exports = { eskalasiKeCs };
