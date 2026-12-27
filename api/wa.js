/**
 * Hubungkan WA (dashboard, login). Satu nomor WA = satu sesi di gateway VPS produk digital,
 * dan satu nomor bisa dipakai banyak produk di workspace yang sama (tabel wa_nomor).
 *  GET  ?aksi=status                         → daftar nomor + status live + produk (owner & CS)
 *  GET  ?aksi=qr&nomor_id=…                  → status + gambar QR (owner)
 *  POST {action:'tambah', label}             → nomor baru, sesi baru, minta QR (owner)
 *  POST {action:'mulai', nomor_id}           → minta QR lagi untuk nomor yang terputus (owner)
 *  POST {action:'batal', nomor_id}           → batalkan QR yang belum di-scan; nomor baru tanpa produk dihapus (owner)
 *  POST {action:'putus', nomor_id}           → logout nomor + hapus sesi di gateway, nomor & produk tetap tercatat (owner)
 *  POST {action:'hapus', nomor_id}           → putus + lepas dari semua produk + hapus nomor (owner)
 *  POST {action:'pasang', product_id, nomor_id|null} → pilih nomor untuk produk, tanpa scan (owner)
 *
 *  Session id selalu dibuat server dan hanya diambil dari nomor milik workspace yang login,
 *  jadi workspace lain tidak bisa menyentuh sesi WA orang lain. Secret gateway tidak pernah ke browser.
 *  products.wa_session_id tetap diisi (salinan session nomor) karena dipakai untuk kirim pesan.
 */
const { sbGet, sbPost, sbPatch, sbDelete, bacaBody } = require('./_lib/helpers');
const { wajibLogin } = require('./_lib/auth');
const G = require('./_lib/gateway');

const UUID = /^[0-9a-f-]{36}$/i;
const QR_BASI_MENIT = 10;   // sesi yang belum di-scan selama ini dimatikan cron
const MAKS_NOMOR = 20;

const labelBersih = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60);

async function nomorSaya(W, id) {
  if (!UUID.test(String(id || ''))) return null;
  const [n] = await sbGet('wa_nomor', `?id=eq.${id}&workspace_id=eq.${W}&limit=1`);
  return n || null;
}

async function produkSaya(W, id) {
  if (!UUID.test(String(id || ''))) return null;
  const [p] = await sbGet('products', `?id=eq.${id}&workspace_id=eq.${W}&limit=1`);
  return p || null;
}

async function catatTersambung(n, st) {
  const ubah = {};
  if (n.qr_mulai) ubah.qr_mulai = null;
  if (st.nomor && st.nomor !== n.nomor) ubah.nomor = st.nomor;
  if (Object.keys(ubah).length) await sbPatch('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${n.workspace_id}`, ubah).catch(e => console.error('[wa] catat', e.message));
}

async function lepasDariProduk(n) {
  await sbPatch('products', `?workspace_id=eq.${n.workspace_id}&wa_nomor_id=eq.${n.id}`, { wa_session_id: null, wa_nomor_id: null });
  // Produk lama yang belum punya wa_nomor_id tapi memakai session yang sama
  await sbPatch('products', `?workspace_id=eq.${n.workspace_id}&wa_session_id=eq.${n.session_id}`, { wa_session_id: null, wa_nomor_id: null });
}

/**
 * Cadangan di server (dipanggil cron /api/followup): QR yang ditinggal lebih dari 10 menit
 * (tab ditutup, HP mati, dsb) dimatikan di gateway. Nomor baru yang belum pernah tersambung
 * dan belum dipakai produk ikut dihapus; nomor lama cukup ditandai terputus.
 * Hanya status yang jelas belum tersambung yang dimatikan; connecting/reconnecting dicek lagi di putaran berikutnya.
 */
async function bersihkanQRBasi() {
  const batas = new Date(Date.now() - QR_BASI_MENIT * 60000).toISOString();
  const rows = await sbGet('wa_nomor', `?qr_mulai=lt.${batas}&order=qr_mulai.asc&limit=20`);
  const hasil = [];
  for (const n of rows) {
    try {
      const st = await G.statusSesi(n.session_id);
      if (st.status === 'connected') { await catatTersambung(n, st); hasil.push({ id: n.id, aksi: 'tersambung' }); continue; }
      if (!['qr_ready', 'not_found', 'logged_out'].includes(st.status)) { hasil.push({ id: n.id, aksi: 'tunggu', status: st.status }); continue; }
      await G.stopSesi(n.session_id);
      await buangAtauTandai(n);
      hasil.push({ id: n.id, aksi: 'dimatikan' });
    } catch (e) { hasil.push({ id: n.id, error: e.message }); }
  }
  return hasil;
}

/* Setelah QR dibatalkan: nomor baru tanpa produk dihapus, sisanya cukup hapus jam QR */
async function buangAtauTandai(n) {
  const dipakai = await sbGet('products', `?workspace_id=eq.${n.workspace_id}&wa_nomor_id=eq.${n.id}&select=id&limit=1`);
  if (!n.nomor && !dipakai.length) await sbDelete('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${n.workspace_id}`);
  else await sbPatch('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${n.workspace_id}`, { qr_mulai: null });
}

async function statusAman(sid) {
  if (!sid || !G.SESI_VALID.test(sid)) return { status: 'belum', nomor: null };
  try { return await G.statusSesi(sid); }
  catch (e) { return { status: 'error', nomor: null, error: e.message }; }
}

const handler = async (req, res) => {
  const s = await wajibLogin(req, res); if (!s) return;
  const W = s.workspace.id;
  const owner = s.role === 'owner';
  try {
    if (req.method === 'GET') {
      const aksi = req.query?.aksi || 'status';
      if (aksi === 'status') {
        const [nomor, produk] = await Promise.all([
          sbGet('wa_nomor', `?workspace_id=eq.${W}&order=created_at.asc`),
          sbGet('products', `?workspace_id=eq.${W}&order=created_at.asc&select=id,nama,aktif,wa_nomor_id,wa_session_id`),
        ]);
        const list = await Promise.all(nomor.map(async n => {
          const st = await statusAman(n.session_id);
          if (st.status === 'connected') await catatTersambung(n, st);
          const pakai = produk.filter(p => p.wa_nomor_id === n.id || (!p.wa_nomor_id && p.wa_session_id === n.session_id));
          return { id: n.id, label: n.label, nomor_tercatat: n.nomor, ...st, nomor: st.nomor || n.nomor || null,
                   produk: pakai.map(p => ({ id: p.id, nama: p.nama, aktif: p.aktif })) };
        }));
        const pr = produk.map(p => {
          const n = nomor.find(x => x.id === p.wa_nomor_id) || (p.wa_session_id ? nomor.find(x => x.session_id === p.wa_session_id) : null);
          return { id: p.id, nama: p.nama, aktif: p.aktif, nomor_id: n ? n.id : null };
        });
        return res.status(200).json({ nomor: list, produk: pr, bisa_ubah: owner, gateway_siap: !!(process.env.BAILEYS_URL && process.env.WEBHOOK_SECRET) });
      }
      if (aksi === 'qr') {
        if (!owner) return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa menghubungkan WA' });
        const n = await nomorSaya(W, req.query.nomor_id);
        if (!n) return res.status(404).json({ error: 'Nomor tidak ditemukan' });
        const st = await G.statusSesi(n.session_id);
        if (st.status === 'connected') await catatTersambung(n, st);
        const qr = st.status === 'qr_ready' ? (await G.qrSesi(n.session_id)).qr : null;
        return res.status(200).json({ ...st, qr });
      }
      return res.status(400).json({ error: 'aksi tidak dikenal' });
    }

    if (!owner) return res.status(403).json({ error: 'Hanya pemilik workspace yang bisa mengatur nomor WA' });
    const b = await bacaBody(req);

    if (b.action === 'tambah') {
      const ada = await sbGet('wa_nomor', `?workspace_id=eq.${W}&select=id`);
      if (ada.length >= MAKS_NOMOR) return res.status(400).json({ error: `Maksimal ${MAKS_NOMOR} nomor per workspace` });
      const sid = G.sesiBaru();
      const [n] = await sbPost('wa_nomor', { workspace_id: W, session_id: sid, label: labelBersih(b.label) || null, qr_mulai: new Date().toISOString() });
      try { await G.mulaiSesi(sid); }
      catch (e) { await sbDelete('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${W}`).catch(() => {}); throw e; }
      return res.status(200).json({ ok: true, nomor_id: n.id, status: 'connecting' });
    }

    if (b.action === 'pasang') {
      const p = await produkSaya(W, b.product_id);
      if (!p) return res.status(404).json({ error: 'Produk tidak ditemukan' });
      if (b.nomor_id == null || b.nomor_id === '') {
        await sbPatch('products', `?id=eq.${p.id}&workspace_id=eq.${W}`, { wa_nomor_id: null, wa_session_id: null });
        return res.status(200).json({ ok: true });
      }
      const n = await nomorSaya(W, b.nomor_id);
      if (!n) return res.status(404).json({ error: 'Nomor tidak ditemukan' });
      await sbPatch('products', `?id=eq.${p.id}&workspace_id=eq.${W}`, { wa_nomor_id: n.id, wa_session_id: n.session_id });
      return res.status(200).json({ ok: true });
    }

    const n = await nomorSaya(W, b.nomor_id);
    if (!n) return res.status(404).json({ error: 'Nomor tidak ditemukan' });

    if (b.action === 'mulai') {
      const st = await G.statusSesi(n.session_id);
      if (st.status === 'connected') return res.status(409).json({ error: `Nomor ini sudah tersambung ke +${st.nomor || '?'}.` });
      await G.mulaiSesi(n.session_id);
      await sbPatch('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${W}`, { qr_mulai: new Date().toISOString() });
      return res.status(200).json({ ok: true, status: 'connecting' });
    }

    if (b.action === 'batal') {
      const st = await statusAman(n.session_id);
      if (st.status === 'connected') { await catatTersambung(n, st); return res.status(200).json({ ok: true, status: 'connected' }); }
      await G.stopSesi(n.session_id);
      await buangAtauTandai(n);
      return res.status(200).json({ ok: true });
    }

    if (b.action === 'putus') {
      // Gateway harus memastikan berhenti dulu, supaya tidak ada sesi yatim yang chat-nya hilang
      await G.stopSesi(n.session_id);
      await sbPatch('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${W}`, { qr_mulai: null });
      return res.status(200).json({ ok: true });
    }

    if (b.action === 'hapus') {
      await G.stopSesi(n.session_id);
      await lepasDariProduk(n);
      await sbDelete('wa_nomor', `?id=eq.${n.id}&workspace_id=eq.${W}`);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'action tidak dikenal' });
  } catch (e) {
    console.error('[wa]', e.message);
    return res.status(502).json({ error: e.message });
  }
};

module.exports = handler;
module.exports.bersihkanQRBasi = bersihkanQRBasi;
module.exports.QR_BASI_MENIT = QR_BASI_MENIT;
