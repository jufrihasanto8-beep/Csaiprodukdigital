/**
 * Akun & workspace.
 *  GET  ?aksi=me                                     → profil login (atau {login:false})
 *  GET  ?aksi=tim                                    → anggota workspace (owner)
 *  POST {action:'daftar', nama_bisnis, nama, email, password}   → workspace baru (status pending) + akun owner.
 *       Selama pending, dashboard terkunci (hanya halaman "menunggu persetujuan"), semua API workspace 403.
 *  POST {action:'login', email, password}
 *  POST {action:'logout'}
 *  POST {action:'setup', admin_password, nama, email, password} → akun superadmin pertama (pakai env ADMIN_PASSWORD, sekali saja)
 *  POST {action:'ganti-password', lama, baru}
 *  GET  ?aksi=rekening                               → rekening pembayaran workspace
 *  POST {action:'rekening-simpan', rekening:[{bank, nomor, nama}]}  → simpan rekening (owner, maks 5)
 *  POST {action:'secret-order'}                      → buat secret order baru untuk workspace (owner), tampil sekali
 *  POST {action:'tim-tambah', nama, email, password} → tambah CS (owner)
 *  POST {action:'tim-hapus', user_id}                → hapus anggota (owner)
 */
const { sbGet, sbPost, sbPatch, sbDelete, bacaBody } = require('./_lib/helpers');
const { rapikanRekening, daftarRekening, pesanRekening } = require('./_lib/rekening');
const A = require('./_lib/auth');

const UUID = /^[0-9a-f-]{36}$/i;
const teks = (s, maks) => String(s || '').trim().slice(0, maks);

async function emailDipakai(email) {
  return (await sbGet('users', `?email=eq.${encodeURIComponent(email)}&select=id&limit=1`)).length > 0;
}

async function buatUser({ nama, email, password, is_superadmin = false }) {
  const [u] = await sbPost('users', { nama, email, password_hash: A.hashPassword(password), is_superadmin });
  return u;
}

function cekIsian({ nama, email, password }) {
  const salah = [];
  if (!nama) salah.push('Nama wajib diisi');
  if (!A.emailValid(email)) salah.push('Email tidak valid');
  const pw = A.passwordSalah(password);
  if (pw) salah.push(pw);
  return salah;
}

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') {
      const aksi = req.query?.aksi || 'me';
      if (aksi === 'me') {
        const s = await A.siapa(req);
        return res.status(200).json(s ? { login: true, ...A.profil(s) } : { login: false });
      }
      if (aksi === 'rekening') {
        const s = await A.wajibLogin(req, res); if (!s) return;
        const list = daftarRekening(s.workspace);
        return res.status(200).json({ rekening: list, contoh: list.length ? pesanRekening(list) : null });
      }
      if (aksi === 'tim') {
        const s = await A.wajibLogin(req, res, { role: 'owner' }); if (!s) return;
        const members = await sbGet('workspace_members', `?workspace_id=eq.${s.workspace.id}&order=created_at.asc`);
        const ids = members.map(m => m.user_id);
        const users = ids.length ? await sbGet('users', `?id=in.(${ids.join(',')})&select=id,nama,email`) : [];
        return res.status(200).json(members.map(m => {
          const u = users.find(x => x.id === m.user_id) || {};
          return { id: m.user_id, nama: u.nama || '', email: u.email || '', role: m.role, saya: m.user_id === s.user.id };
        }));
      }
      return res.status(400).json({ error: 'aksi tidak dikenal' });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Pakai POST' });

    const b = await bacaBody(req);

    // ── Daftar: bikin workspace baru (pending) + owner ──────────
    if (b.action === 'daftar') {
      const nama = teks(b.nama, 80), nama_bisnis = teks(b.nama_bisnis, 80), email = A.normEmail(b.email);
      const salah = cekIsian({ nama, email, password: b.password });
      if (!nama_bisnis) salah.push('Nama bisnis wajib diisi');
      if (salah.length) return res.status(400).json({ error: salah.join('. ') });
      if (await emailDipakai(email)) return res.status(409).json({ error: 'Email ini sudah terdaftar, silakan login' });

      let user;
      try { user = await buatUser({ nama, email, password: b.password }); }
      catch (e) { if (/duplicate|unique/i.test(e.message)) return res.status(409).json({ error: 'Email ini sudah terdaftar, silakan login' }); throw e; }
      const [ws] = await sbPost('workspaces', { nama: nama_bisnis, status: 'pending', owner_user_id: user.id });
      await sbPost('workspace_members', { workspace_id: ws.id, user_id: user.id, role: 'owner' }, 'return=minimal');
      await A.buatSesi(res, user.id);
      return res.status(200).json({ ok: true, ...A.profil({ user, workspace: ws, role: 'owner' }) });
    }

    // ── Login ───────────────────────────────────────────────────
    if (b.action === 'login') {
      const email = A.normEmail(b.email);
      const pw = String(b.password || '');
      const [user] = A.emailValid(email) ? await sbGet('users', `?email=eq.${encodeURIComponent(email)}&limit=1`) : [];
      if (user?.kunci_sampai && new Date(user.kunci_sampai).getTime() > Date.now()) {
        return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.' });
      }
      const cocok = A.cekPassword(pw, user ? user.password_hash : A.HASH_PALSU);
      if (!user || !cocok) {
        if (user) await A.catatGagal(user);
        return res.status(401).json({ error: 'Email atau password salah' });
      }
      if (user.gagal_login || user.kunci_sampai) await sbPatch('users', `?id=eq.${user.id}`, { gagal_login: 0, kunci_sampai: null }).catch(() => {});
      await A.buatSesi(res, user.id);
      const [member] = await sbGet('workspace_members', `?user_id=eq.${user.id}&limit=1`);
      const workspace = member ? await A.ambilWorkspace(member.workspace_id) : null;
      return res.status(200).json({ ok: true, ...A.profil({ user, workspace, role: member?.role || null }) });
    }

    if (b.action === 'logout') {
      await A.hapusSesi(req, res);
      return res.status(200).json({ ok: true });
    }

    // ── Setup superadmin pertama (pakai ADMIN_PASSWORD, sekali saja) ──
    if (b.action === 'setup') {
      if (!process.env.ADMIN_PASSWORD) return res.status(403).json({ error: 'ADMIN_PASSWORD belum diisi di Vercel' });
      if (!A.samaAman(b.admin_password, process.env.ADMIN_PASSWORD)) return res.status(401).json({ error: 'Password admin salah' });
      const ada = await sbGet('users', '?is_superadmin=eq.true&select=id&limit=1');
      if (ada.length) return res.status(409).json({ error: 'Superadmin sudah dibuat. Silakan login.' });
      const nama = teks(b.nama, 80), email = A.normEmail(b.email);
      const salah = cekIsian({ nama, email, password: b.password });
      if (salah.length) return res.status(400).json({ error: salah.join('. ') });
      if (await emailDipakai(email)) return res.status(409).json({ error: 'Email ini sudah terdaftar' });
      const ws = await A.ambilWorkspace(A.WS_ADSY);
      if (!ws) return res.status(500).json({ error: 'Workspace ADSY belum ada. Jalankan migrasi SQL dulu.' });
      const user = await buatUser({ nama, email, password: b.password, is_superadmin: true });
      await sbPost('workspace_members', { workspace_id: ws.id, user_id: user.id, role: 'owner' }, 'return=minimal');
      if (!ws.owner_user_id) await sbPatch('workspaces', `?id=eq.${ws.id}`, { owner_user_id: user.id }).catch(() => {});
      await A.buatSesi(res, user.id);
      return res.status(200).json({ ok: true, ...A.profil({ user, workspace: ws, role: 'owner' }) });
    }

    // ── Butuh login ─────────────────────────────────────────────
    if (b.action === 'ganti-password') {
      const s = await A.wajibLogin(req, res, { bolehBelumAktif: true }); if (!s) return;
      if (!A.cekPassword(b.lama, s.user.password_hash)) return res.status(400).json({ error: 'Password lama salah' });
      const pw = A.passwordSalah(b.baru); if (pw) return res.status(400).json({ error: pw });
      await sbPatch('users', `?id=eq.${s.user.id}`, { password_hash: A.hashPassword(b.baru) });
      // keluarkan sesi lain, sesi ini tetap
      await sbDelete('sessions', `?user_id=eq.${s.user.id}&id=neq.${s.sesiId}`).catch(() => {});
      return res.status(200).json({ ok: true });
    }

    if (b.action === 'rekening-simpan') {
      const s = await A.wajibLogin(req, res, { role: 'owner' }); if (!s) return;
      const { list, salah } = rapikanRekening(b.rekening);
      if (salah.length) return res.status(400).json({ error: salah.join('. ') });
      await sbPatch('workspaces', `?id=eq.${s.workspace.id}`, { rekening: list });
      return res.status(200).json({ ok: true, rekening: list, contoh: list.length ? pesanRekening(list) : null });
    }

    if (b.action === 'secret-order') {
      const s = await A.wajibLogin(req, res, { role: 'owner' }); if (!s) return;
      const secret = 'bdo_' + A.tokenAcak(24);
      await sbPatch('workspaces', `?id=eq.${s.workspace.id}`, { order_secret_hash: A.sha256(secret) });
      return res.status(200).json({ ok: true, secret });
    }

    if (b.action === 'tim-tambah') {
      const s = await A.wajibLogin(req, res, { role: 'owner' }); if (!s) return;
      const nama = teks(b.nama, 80), email = A.normEmail(b.email);
      const salah = cekIsian({ nama, email, password: b.password });
      if (salah.length) return res.status(400).json({ error: salah.join('. ') });
      if (await emailDipakai(email)) return res.status(409).json({ error: 'Email ini sudah dipakai akun lain' });
      const user = await buatUser({ nama, email, password: b.password });
      await sbPost('workspace_members', { workspace_id: s.workspace.id, user_id: user.id, role: 'cs' }, 'return=minimal');
      return res.status(200).json({ ok: true, user: { id: user.id, nama, email, role: 'cs' } });
    }

    if (b.action === 'tim-hapus') {
      const s = await A.wajibLogin(req, res, { role: 'owner' }); if (!s) return;
      if (!UUID.test(b.user_id || '')) return res.status(400).json({ error: 'user_id tidak valid' });
      if (b.user_id === s.user.id) return res.status(400).json({ error: 'Tidak bisa menghapus akun sendiri' });
      const [m] = await sbGet('workspace_members', `?workspace_id=eq.${s.workspace.id}&user_id=eq.${b.user_id}&limit=1`);
      if (!m) return res.status(404).json({ error: 'Anggota tidak ditemukan' });
      if (m.role === 'owner') return res.status(400).json({ error: 'Pemilik workspace tidak bisa dihapus' });
      await sbDelete('sessions', `?user_id=eq.${b.user_id}`).catch(() => {});
      await sbDelete('workspace_members', `?workspace_id=eq.${s.workspace.id}&user_id=eq.${b.user_id}`);
      await sbDelete('users', `?id=eq.${b.user_id}&is_superadmin=eq.false`);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[akun]', e);
    return res.status(500).json({ error: 'Terjadi kesalahan, coba lagi' });
  }
};
