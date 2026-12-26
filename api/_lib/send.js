/**
 * Kirim WA lewat gateway Baileys di VPS — endpoint /send yang sudah ada (sama dengan Botwa).
 * Hanya teks; ebook dikirim sebagai link, jadi VPS tidak perlu diubah.
 */
const { fetchWithTimeout } = require('./helpers');

/* isOutbound = true hanya untuk pesan PERTAMA ke nomor yang belum pernah chat (kena batas harian anti-blokir) */
async function kirimTeks(sessionId, jid, message, isOutbound = false) {
  if (!process.env.BAILEYS_URL) throw new Error('BAILEYS_URL belum diset');
  const res = await fetchWithTimeout(`${process.env.BAILEYS_URL}/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: process.env.WEBHOOK_SECRET, session_id: sessionId, wa_number: jid, message, is_outbound: isOutbound }),
  }, 30000);
  const teks = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`Baileys ${res.status}: ${teks.slice(0, 200)}`);
  let data = {};
  try { data = JSON.parse(teks); } catch {}
  if (data.ok === false) throw new Error(`Baileys: ${data.error || 'gagal kirim'}`);
  return data;
}

module.exports = { kirimTeks };
