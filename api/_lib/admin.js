/**
 * Kunci dashboard: header x-admin-key harus sama dengan env ADMIN_PASSWORD.
 */
const crypto = require('crypto');

function adminOK(req) {
  const pass = process.env.ADMIN_PASSWORD || '';
  const kirim = String(req.headers['x-admin-key'] || '');
  if (!pass || !kirim) return false;
  const a = crypto.createHash('sha256').update(pass).digest();
  const b = crypto.createHash('sha256').update(kirim).digest();
  return crypto.timingSafeEqual(a, b);
}

function tolakKalauBukanAdmin(req, res) {
  if (adminOK(req)) return false;
  res.status(401).json({ error: 'Password dashboard salah atau belum diisi' });
  return true;
}

module.exports = { adminOK, tolakKalauBukanAdmin };
