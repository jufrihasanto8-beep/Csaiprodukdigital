/**
 * Gateway Baileys produk digital di VPS (pm2 prodig-gateway).
 *  - Secret (WEBHOOK_SECRET = PRODIG_GATEWAY_SECRET di VPS) hanya dipakai di server, tidak pernah ke browser.
 *  - GET  → header x-gateway-secret.  POST → field "secret" di body (cara lama Botwa) + header yang sama.
 */
const crypto = require('crypto');
const { fetchWithTimeout } = require('./helpers');

const SESI_VALID = /^[A-Za-z0-9_-]{3,100}$/;

function dasar() {
  const url = String(process.env.BAILEYS_URL || '').trim().replace(/\/+$/, '');
  if (!url) throw new Error('BAILEYS_URL belum diisi di Vercel');
  if (!process.env.WEBHOOK_SECRET) throw new Error('WEBHOOK_SECRET belum diisi di Vercel');
  return url;
}

const sesiBaru = () => 'pd_' + crypto.randomBytes(9).toString('hex');

async function minta(path, { method = 'GET', body, timeout = 10000 } = {}) {
  const url = dasar() + path;
  const opt = { method, headers: { 'Content-Type': 'application/json', 'x-gateway-secret': process.env.WEBHOOK_SECRET } };
  if (method !== 'GET') opt.body = JSON.stringify({ ...(body || {}), secret: process.env.WEBHOOK_SECRET });
  let res;
  try { res = await fetchWithTimeout(url, opt, timeout); }
  catch (e) { throw new Error(e.name === 'AbortError' ? 'Server WA tidak menjawab (timeout)' : 'Server WA tidak bisa dihubungi'); }
  const teks = await res.text().catch(() => '');
  let data = {};
  try { data = JSON.parse(teks); } catch { data = { error: teks.slice(0, 200) }; }
  return { status: res.status, ok: res.ok, data };
}

function cekSesi(id) { if (!SESI_VALID.test(String(id || ''))) throw new Error('WA session id tidak valid'); return id; }

/* { status: connected | connecting | qr_ready | reconnecting | logged_out | not_found, nomor } */
async function statusSesi(id) {
  const r = await minta(`/session/status/${encodeURIComponent(cekSesi(id))}`);
  if (r.status === 401 || r.status === 403) throw new Error('Secret gateway ditolak. Samakan WEBHOOK_SECRET di Vercel dengan secret gateway di VPS');
  if (!r.ok) throw new Error(r.data.error || `Server WA HTTP ${r.status}`);
  return { status: r.data.status || 'not_found', nomor: r.data.waNumber || null };
}

async function qrSesi(id) {
  const r = await minta(`/qr-data/${encodeURIComponent(cekSesi(id))}`);
  if (!r.ok) throw new Error(r.data.error || `Server WA HTTP ${r.status}`);
  const qr = String(r.data.qrDataUrl || '');
  return { qr: qr.startsWith('data:image/') ? qr : null, status: r.data.status || null };
}

async function mulaiSesi(id) {
  const body = { session_id: cekSesi(id) };
  if (process.env.WA_WEBHOOK_URL) body.webhook_url = process.env.WA_WEBHOOK_URL;
  const r = await minta('/session/start', { method: 'POST', body, timeout: 20000 });
  if (!r.ok) throw new Error(r.status === 401 ? 'Secret gateway ditolak. Samakan WEBHOOK_SECRET di Vercel dengan secret gateway di VPS' : (r.data.error || `Server WA HTTP ${r.status}`));
  return true;
}

/* true kalau sesi sudah berhenti (atau memang tidak ada di gateway) */
async function stopSesi(id) {
  const r = await minta('/session/stop', { method: 'POST', body: { session_id: cekSesi(id), remove: true }, timeout: 20000 });
  if (r.ok || r.status === 404) return true;
  throw new Error(r.status === 401 ? 'Secret gateway ditolak' : (r.data.error || `Server WA HTTP ${r.status}`));
}

module.exports = { sesiBaru, statusSesi, qrSesi, mulaiSesi, stopSesi, SESI_VALID };
