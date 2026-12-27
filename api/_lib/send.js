/**
 * Kirim WA lewat gateway Baileys produk digital di VPS — endpoint /send.
 *  - kirimTeks    : pesan teks
 *  - kirimDokumen : file PDF dari link (gateway mengunduh dari document_url lalu kirim sebagai dokumen)
 */
const { fetchWithTimeout } = require('./helpers');

async function kirimKeGateway(body, timeoutMs) {
  if (!process.env.BAILEYS_URL) throw new Error('BAILEYS_URL belum diset');
  const res = await fetchWithTimeout(`${String(process.env.BAILEYS_URL).replace(/\/+$/, '')}/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.WEBHOOK_SECRET, ...body }),
  }, timeoutMs);
  const teks = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`Baileys ${res.status}: ${teks.slice(0, 200)}`);
  let data = {};
  try { data = JSON.parse(teks); } catch {}
  if (data.ok === false) throw new Error(`Baileys: ${data.error || 'gagal kirim'}`);
  return data;
}

/* isOutbound = true hanya untuk pesan PERTAMA ke nomor yang belum pernah chat (kena batas harian anti-blokir) */
async function kirimTeks(sessionId, jid, message, isOutbound = false) {
  return kirimKeGateway({ session_id: sessionId, wa_number: jid, message, is_outbound: isOutbound }, 30000);
}

/* PDF lebih lama: gateway unduh file (maks 15 MB) lalu kirim, ditunggu gateway sampai 70 detik.
   Semua route api diberi maxDuration 180 detik di vercel.json. */
async function kirimDokumen(sessionId, jid, { url, namaFile, caption = '' }, isOutbound = false) {
  return kirimKeGateway({
    session_id: sessionId, wa_number: jid, document_url: url, file_name: namaFile, mimetype: 'application/pdf',
    caption, is_outbound: isOutbound,
  }, 80000);
}

module.exports = { kirimTeks, kirimDokumen };
