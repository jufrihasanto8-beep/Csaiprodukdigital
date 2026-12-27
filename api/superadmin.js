/**
 * Superadmin (pemilik platform).
 *  GET                                                 → semua workspace + pemilik + produk
 *  POST {action:'status', workspace_id, status}        → aktif | suspend | pending
 *  POST {action:'set-session', product_id, wa_session_id} → pasang nomor WA (session VPS) ke produk workspace mana pun
 *                                                           (session boleh dipakai banyak produk, tapi satu workspace saja)
 *  POST {action:'reset-password', workspace_id}       → password sementara untuk owner yang lupa (tampil sekali, sesi lamanya keluar)
 *
 *  WA session id hanya bisa diisi superadmin, karena session dibuat di VPS milik platform.
 *  Kalau pemilik workspace bisa mengisi sendiri, dia bisa "mengambil" session nomor orang lain.
 */
const { sbGet, sbPatch, sbDelete, bacaBody } = require('./_lib/helpers');
const A = require('./_lib/auth');
const { cekSesiWorkspace } = require('./_lib/rute');

const UUID = /^[0-9a-f-]{36}$/i;
const STATUS = ['aktif', 'suspend', 'pending'];

module.exports = async (req, res) => {
  const s = await A.wajibSuperadmin(req, res); if (!s) return;
  try {
    if (req.method === 'GET') {
      const [wss, members, users, products] = await Promise.all([
        sbGet('workspaces', '?order=created_at.desc&limit=500'),
        sbGet('workspace_members', '?select=workspace_id,user_id,role&limit=5000'),
        sbGet('users', '?select=id,nama,email&limit=5000'),
        sbGet('products', '?select=id,nama,workspace_id,wa_session_id,aktif&order=created_at.asc&limit=5000'),
      ]);
      const u = Object.fromEntries(users.map(x => [x.id, x]));
      return res.status(200).json(wss.map(w => {
        const ang = members.filter(m => m.workspace_id === w.id);
        const owner = u[w.owner_user_id] || u[ang.find(m => m.role === 'owner')?.user_id] || null;
        return {
          id: w.id, nama: w.nama, status: w.status, created_at: w.created_at, aktif_at: w.aktif_at,
          utama: w.id === A.WS_ADSY,
          owner: owner ? { nama: owner.nama, email: owner.email } : null,
          jumlah_anggota: ang.length,
          produk: products.filter(p => p.workspace_id === w.id).map(p => ({ id: p.id, nama: p.nama, wa_session_id: p.wa_session_id, aktif: p.aktif })),
        };
      }));
    }

    const b = await bacaBody(req);
    if (b.action === 'status') {
      if (!UUID.test(b.workspace_id || '')) return res.status(400).json({ error: 'workspace_id tidak valid' });
      if (!STATUS.includes(b.status)) return res.status(400).json({ error: 'status harus aktif, suspend atau pending' });
      if (b.workspace_id === A.WS_ADSY && b.status !== 'aktif') return res.status(400).json({ error: 'Workspace ADSY tidak bisa dinonaktifkan dari sini' });
      const patch = { status: b.status };
      if (b.status === 'aktif') patch.aktif_at = new Date().toISOString();
      const r = await sbPatch('workspaces', `?id=eq.${b.workspace_id}`, patch);
      if (!r.length) return res.status(404).json({ error: 'Workspace tidak ditemukan' });
      return res.status(200).json({ ok: true, workspace: { id: r[0].id, status: r[0].status } });
    }

    if (b.action === 'set-session') {
      if (!UUID.test(b.product_id || '')) return res.status(400).json({ error: 'product_id tidak valid' });
      const sesi = String(b.wa_session_id || '').trim().slice(0, 100) || null;
      const [prod] = await sbGet('products', `?id=eq.${b.product_id}&select=id,workspace_id&limit=1`);
      if (!prod) return res.status(404).json({ error: 'Produk tidak ditemukan' });
      let nomorId = null;
      if (sesi) {
        // Satu session boleh dipakai banyak produk, tapi hanya di satu workspace
        const c = await cekSesiWorkspace(sesi, prod.workspace_id, prod.id);
        if (!c.boleh) return res.status(409).json({ error: 'WA session id ini sudah dipakai workspace lain' });
        nomorId = c.nomor?.id || null;
      }
      try {
        const r = await sbPatch('products', `?id=eq.${b.product_id}`, { wa_session_id: sesi, wa_nomor_id: nomorId });
        if (!r.length) return res.status(404).json({ error: 'Produk tidak ditemukan' });
        return res.status(200).json({ ok: true, product: { id: r[0].id, wa_session_id: r[0].wa_session_id } });
      } catch (e) {
        if (/duplicate|unique/i.test(e.message)) return res.status(409).json({ error: 'WA session id ini sudah dipakai produk lain' });
        throw e;
      }
    }
    if (b.action === 'reset-password') {
      if (!UUID.test(b.workspace_id || '')) return res.status(400).json({ error: 'workspace_id tidak valid' });
      const [m] = await sbGet('workspace_members', `?workspace_id=eq.${b.workspace_id}&role=eq.owner&limit=1`);
      if (!m) return res.status(404).json({ error: 'Owner workspace tidak ditemukan' });
      if (m.user_id === s.user.id) return res.status(400).json({ error: 'Untuk akunmu sendiri pakai Ganti Password' });
      const sementara = A.tokenAcak(9);
      await sbPatch('users', `?id=eq.${m.user_id}`, { password_hash: A.hashPassword(sementara), gagal_login: 0, kunci_sampai: null });
      await sbDelete('sessions', `?user_id=eq.${m.user_id}`).catch(() => {});
      return res.status(200).json({ ok: true, password_sementara: sementara });
    }
    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[superadmin]', e);
    return res.status(500).json({ error: e.message });
  }
};
