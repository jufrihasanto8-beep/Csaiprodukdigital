/**
 * Hubungkan WA (dashboard, login). Satu produk = satu nomor WA = satu sesi di gateway VPS produk digital.
 *  GET  ?aksi=status                       → semua produk workspace + status WA-nya (owner & CS)
 *  GET  ?aksi=qr&product_id=…               → status + gambar QR (owner)
 *  POST {action:'mulai', product_id}        → bikin/pakai sesi produk, minta QR ke gateway (owner)
 *  POST {action:'putus', product_id}        → logout nomor + hapus sesi di gateway, sesi dilepas dari produk (owner)
 *
 *  Session id selalu dibuat server dan hanya diambil dari produk milik workspace yang login,
 *  jadi workspace lain tidak bisa menyentuh sesi WA orang lain. Secret gateway tidak pernah ke browser.
 */
const { sbGet, sbPatch, bacaBody } = require('./_lib/helpers');
const { wajibLogin } = require('./_lib/auth');
const G = require('./_lib/gateway');

const UUID = /^[0-9a-f-]{36}$/i;

async function produkSaya(W, id) {
  if (!UUID.test(String(id || ''))) return null;
  const [p] = await sbGet('products', `?id=eq.${id}&workspace_id=eq.${W}&select=id,nama,aktif,wa_session_id&limit=1`);
  return p || null;
}

async function statusAman(sid) {
  if (!sid || !G.SESI_VALID.test(sid)) return { status: 'belum', nomor: null };
  try { return await G.statusSesi(sid); }
  catch (e) { return { status: 'error', nomor: null, error: e.message }; }
}

module.exports = async (req, res) => {
  const s = await wajibLogin(req, res); if (!s) return;
  const W = s.workspace.id;
  const owner = s.role === 'owner';
  try {
    if (req.method === 'GET') {
      const aksi = req.query?.aksi || 'status';
      if (aksi === 'status') {
        const rows = await sbGet('products', `?workspace_id=eq.${W}&select=id,nama,aktif,wa_session_id&order=created_at.asc`);
        const list = await Promise.all(rows.map(async p => ({ id: p.id, nama: p.nama, aktif: p.aktif, ...(await statusAman(p.wa_session_id)) })));
        return res.status(200).json({ produk: list, bisa_ubah: owner, gateway_siap: !!(process.env.BAILEYS_URL && process.env.WEBHOOK_SECRET) });
      }
      if (aksi === 'qr') {
        if (!owner) return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa menghubungkan WA' });
        const p = await produkSaya(W, req.query.product_id);
        if (!p) return res.status(404).json({ error: 'Produk tidak ditemukan' });
        if (!p.wa_session_id) return res.status(200).json({ status: 'belum', nomor: null, qr: null });
        const st = await G.statusSesi(p.wa_session_id);
        const qr = st.status === 'qr_ready' ? (await G.qrSesi(p.wa_session_id)).qr : null;
        return res.status(200).json({ ...st, qr });
      }
      return res.status(400).json({ error: 'aksi tidak dikenal' });
    }

    if (!owner) return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa menghubungkan atau memutus WA' });
    const b = await bacaBody(req);
    const p = await produkSaya(W, b.product_id);
    if (!p) return res.status(404).json({ error: 'Produk tidak ditemukan' });

    if (b.action === 'mulai') {
      let sid = p.wa_session_id && G.SESI_VALID.test(p.wa_session_id) ? p.wa_session_id : null;
      if (sid) {
        const st = await G.statusSesi(sid);
        if (st.status === 'connected') return res.status(409).json({ error: `Produk ini sudah tersambung ke +${st.nomor || '?'}. Putuskan dulu kalau mau ganti nomor.` });
      } else {
        sid = G.sesiBaru();
        const r = await sbPatch('products', `?id=eq.${p.id}&workspace_id=eq.${W}`, { wa_session_id: sid });
        if (!r.length) return res.status(404).json({ error: 'Produk tidak ditemukan' });
      }
      await G.mulaiSesi(sid);
      return res.status(200).json({ ok: true, status: 'connecting' });
    }

    if (b.action === 'putus') {
      if (!p.wa_session_id) return res.status(200).json({ ok: true });
      if (G.SESI_VALID.test(p.wa_session_id)) await G.stopSesi(p.wa_session_id);
      // Sesi dilepas dari produk hanya setelah gateway memastikan berhenti, supaya tidak ada nomor yatim yang chat-nya hilang
      await sbPatch('products', `?id=eq.${p.id}&workspace_id=eq.${W}`, { wa_session_id: null });
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[wa]', e.message);
    return res.status(502).json({ error: e.message });
  }
};
