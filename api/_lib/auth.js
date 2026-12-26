/**
 * Akun, sesi dan workspace.
 *  - Password di-hash scrypt (salt acak per akun), tidak pernah disimpan polos.
 *  - Sesi: token acak di cookie HttpOnly; yang disimpan di database hanya sha256 token.
 *  - Setiap request dashboard → user + workspace + role (owner | cs). Semua query data difilter workspace_id.
 */
const crypto = require('crypto');
const { sbGet, sbPost, sbPatch, sbDelete } = require('./helpers');

/* Workspace bawaan untuk data ADSY yang sudah ada (dibuat oleh migrasi dengan id ini) */
const WS_ADSY = 'adadadad-0000-4000-8000-000000000001';

const COOKIE = 'bd_sesi';
const UMUR_SESI_HARI = 30;
const MAKS_GAGAL = 5;           // salah password berturut-turut sebelum akun dikunci sementara
const KUNCI_MENIT = 15;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/* ── Password ─────────────────────────────────────────────── */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pw), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${h.toString('base64')}`;
}

function cekPassword(pw, simpan) {
  try {
    const [alg, N, r, p, salt, hash] = String(simpan || '').split('$');
    if (alg !== 'scrypt') return false;
    const want = Buffer.from(hash, 'base64');
    const got = crypto.scryptSync(String(pw), Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(want, got);
  } catch { return false; }
}

/* Hash palsu untuk email yang tidak ada → waktu jawab login sama (tidak bocor email mana yang terdaftar) */
const HASH_PALSU = hashPassword(crypto.randomBytes(12).toString('hex'));

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const tokenAcak = (n = 32) => crypto.randomBytes(n).toString('base64url');

function samaAman(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
}

/* ── Validasi input ───────────────────────────────────────── */
const normEmail = e => String(e || '').trim().toLowerCase();
const emailValid = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 120;
function passwordSalah(pw) {
  pw = String(pw || '');
  if (pw.length < 8) return 'Password minimal 8 karakter';
  if (pw.length > 200) return 'Password terlalu panjang';
  return null;
}

/* ── Cookie ───────────────────────────────────────────────── */
function bacaCookie(req, nama = COOKIE) {
  const raw = String(req.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === nama) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

function setCookie(res, nilai, maxAgeDetik) {
  const c = `${COOKIE}=${encodeURIComponent(nilai)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeDetik}`;
  if (typeof res.setHeader === 'function') res.setHeader('Set-Cookie', c);
}

async function buatSesi(res, userId) {
  const token = tokenAcak();
  const exp = new Date(Date.now() + UMUR_SESI_HARI * 86400000).toISOString();
  await sbPost('sessions', { user_id: userId, token_hash: sha256(token), expires_at: exp }, 'return=minimal');
  setCookie(res, token, UMUR_SESI_HARI * 86400);
  return token;
}

async function hapusSesi(req, res) {
  const token = bacaCookie(req);
  if (token) await sbDelete('sessions', `?token_hash=eq.${sha256(token)}`).catch(() => {});
  setCookie(res, '', 0);
}

/* ── Workspace ────────────────────────────────────────────── */
async function ambilWorkspace(id) {
  if (!id) return null;
  const [ws] = await sbGet('workspaces', `?id=eq.${encodeURIComponent(id)}&limit=1`);
  return ws || null;
}

const wsAktif = ws => !!ws && ws.status === 'aktif';

/* ── Siapa yang memanggil ─────────────────────────────────── */
async function siapa(req) {
  const token = bacaCookie(req);
  if (!token || token.length > 200) return null;
  const [sesi] = await sbGet('sessions', `?token_hash=eq.${sha256(token)}&limit=1`);
  if (!sesi || new Date(sesi.expires_at).getTime() < Date.now()) return null;
  const [user] = await sbGet('users', `?id=eq.${sesi.user_id}&limit=1`);
  if (!user) return null;
  const [member] = await sbGet('workspace_members', `?user_id=eq.${user.id}&limit=1`);
  const workspace = member ? await ambilWorkspace(member.workspace_id) : null;
  return { user, workspace, role: member?.role || null, sesiId: sesi.id };
}

/* Bentuk aman untuk dikirim ke browser */
function profil(s) {
  if (!s) return null;
  const { user, workspace, role } = s;
  return {
    user: { id: user.id, nama: user.nama, email: user.email, is_superadmin: !!user.is_superadmin },
    workspace: workspace ? { id: workspace.id, nama: workspace.nama, status: workspace.status, punya_secret_order: !!workspace.order_secret_hash } : null,
    role,
  };
}

/**
 * Wajib login + punya workspace yang AKTIF. opsi.role = 'owner' → hanya owner.
 * opsi.bolehBelumAktif = true → workspace pending/suspend tetap boleh (mis. ganti password).
 * Mengembalikan konteks, atau null setelah mengirim 401/403.
 */
async function wajibLogin(req, res, opsi = {}) {
  let s;
  try { s = await siapa(req); }
  catch (e) { res.status(500).json({ error: e.message }); return null; }
  if (!s) { res.status(401).json({ error: 'Silakan login dulu', kode: 'belum_login' }); return null; }
  if (!s.workspace) { res.status(403).json({ error: 'Akun ini belum punya workspace' }); return null; }
  // Workspace pending / suspend dikunci total sampai di-ACC superadmin (superadmin sendiri tidak terkunci)
  if (!opsi.bolehBelumAktif && !wsAktif(s.workspace) && !s.user.is_superadmin) {
    res.status(403).json({
      error: s.workspace.status === 'suspend' ? 'Workspace ini dinonaktifkan admin.' : 'Akun kamu menunggu persetujuan admin.',
      kode: 'workspace_tidak_aktif', status: s.workspace.status,
    });
    return null;
  }
  if (opsi.role === 'owner' && s.role !== 'owner') { res.status(403).json({ error: 'Hanya pemilik workspace yang bisa melakukan ini' }); return null; }
  return s;
}

async function wajibSuperadmin(req, res) {
  let s;
  try { s = await siapa(req); }
  catch (e) { res.status(500).json({ error: e.message }); return null; }
  if (!s) { res.status(401).json({ error: 'Silakan login dulu', kode: 'belum_login' }); return null; }
  if (!s.user.is_superadmin) { res.status(403).json({ error: 'Khusus superadmin' }); return null; }
  return s;
}

/* Jawaban standar untuk aksi yang butuh workspace aktif (AI / kirim WA) */
function tolakKalauBelumAktif(s, res) {
  if (wsAktif(s.workspace)) return false;
  const st = s.workspace?.status;
  res.status(403).json({
    error: st === 'suspend' ? 'Workspace ini sedang disuspend. Hubungi admin.' : 'Workspace belum diaktifkan admin. AI dan kirim WA belum bisa dipakai.',
    kode: 'workspace_tidak_aktif',
  });
  return true;
}

/* Grup WA notif: isian produk; env QC_GROUP_JID / RECAP_GROUP_JID hanya cadangan untuk workspace ADSY */
function grupNotif(product, jenis) {
  const isi = jenis === 'qc' ? product?.qc_group_jid : product?.recap_group_jid;
  if (isi) return isi;
  if (product?.workspace_id !== WS_ADSY) return null;
  return (jenis === 'qc' ? process.env.QC_GROUP_JID : process.env.RECAP_GROUP_JID) || null;
}

/* Login gagal → hitung; 5x berturut-turut → kunci 15 menit */
async function catatGagal(user) {
  const gagal = (user.gagal_login || 0) + 1;
  const patch = { gagal_login: gagal };
  if (gagal >= MAKS_GAGAL) Object.assign(patch, { gagal_login: 0, kunci_sampai: new Date(Date.now() + KUNCI_MENIT * 60000).toISOString() });
  await sbPatch('users', `?id=eq.${user.id}`, patch).catch(() => {});
}

module.exports = {
  WS_ADSY, COOKIE, hashPassword, cekPassword, HASH_PALSU, sha256, tokenAcak, samaAman,
  normEmail, emailValid, passwordSalah, bacaCookie, setCookie, buatSesi, hapusSesi,
  ambilWorkspace, wsAktif, siapa, profil, wajibLogin, wajibSuperadmin, tolakKalauBelumAktif, catatGagal, grupNotif,
};
