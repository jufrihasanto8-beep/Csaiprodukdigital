/**
 * Helper bersama — Supabase REST, fetch dengan timeout, normalisasi nomor WA.
 * Diambil dari Botwa (api/_lib/helpers.js), ditambah sbDelete.
 */

const SUPABASE_URL         = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

const sbH = () => ({
  'Content-Type': 'application/json',
  'apikey': SUPABASE_SERVICE_KEY,
  'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
});

function sbErrMsg(table, method, status, body) {
  if (body.startsWith('<!') || body.startsWith('<html')) return `${method} ${table}: HTTP ${status} — Supabase tidak bisa dihubungi`;
  return `${method} ${table}: ${body.slice(0, 300)}`;
}

async function sbGet(table, query = '') {
  const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}${query}`, { headers: sbH() });
  if (!res.ok) throw new Error(sbErrMsg(table, 'sbGet', res.status, await res.text()));
  return res.json();
}

async function sbPost(table, body, prefer = 'return=representation') {
  const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: { ...sbH(), 'Prefer': prefer },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(sbErrMsg(table, 'sbPost', res.status, await res.text()));
  return prefer.includes('representation') ? res.json() : [];
}

async function sbPatch(table, query, body) {
  const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
    method: 'PATCH',
    headers: { ...sbH(), 'Prefer': 'return=representation' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(sbErrMsg(table, 'sbPatch', res.status, await res.text()));
  return res.json();
}

async function sbDelete(table, query) {
  const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}${query}`, { method: 'DELETE', headers: sbH() });
  if (!res.ok) throw new Error(sbErrMsg(table, 'sbDelete', res.status, await res.text()));
  return true;
}

/* Nomor WA → 62xxx. Digit LID (>13 digit) dikembalikan apa adanya. */
function normalizeWA(num) {
  const raw = String(num || '').split('@')[0];
  let n = raw.replace(/\D/g, '');
  if (!n) return '';
  if (n.startsWith('0')) n = '62' + n.slice(1);
  if (!n.startsWith('62')) n = '62' + n;
  if (n.length > 13) return raw.replace(/\D/g, '');
  return n;
}

/* Baca body JSON (Vercel biasanya sudah parse, ini jaga-jaga) */
async function bacaBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  return {};
}

const rp = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');

module.exports = {
  SUPABASE_URL, SUPABASE_SERVICE_KEY,
  fetchWithTimeout, sbH, sbGet, sbPost, sbPatch, sbDelete,
  normalizeWA, bacaBody, rp,
};
