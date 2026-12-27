/**
 * Cron (panggil tiap 10 menit dari crontab VPS):
 *   curl -s "https://<domain>/api/followup?secret=$CRON_SECRET"
 *
 * 1. Kirim ulang link order yang sudah ACC tapi belum terkirim (mis. VPS sempat mati).
 * 1b. Sapa customer yang order lewat form token (kalau produk menyalakan sapa), 2+ menit setelah order masuk.
 * 2. Follow up percakapan yang diam, maks 1x per hari, maks 3 hari:
 *    - gratis_belum_beli : sudah dapat ebook gratis, belum beli (jeda 2 jam)
 *    - dingin            : belum dapat gratis & belum beli (jeda 2 jam)
 *    Tidak di-FU: order sedang dicek, sudah pernah beli, batal.
 *    Hanya kalau pesan terakhir dari bot (customer tidak sedang menunggu jawaban).
 * 3. Matikan QR nomor WA yang ditinggal (belum di-scan > 10 menit).
 * Workspace yang pending / disuspend dilewati (tidak kirim apa pun).
 */
const crypto = require('crypto');
const { sbGet, sbPost, sbDelete, rp } = require('./_lib/helpers');
const { kirimTeks } = require('./_lib/send');
const { kirimOrder } = require('./_lib/kirim-link');
const { simpanPesan, updateState } = require('./_lib/customer');
const { formatPaket, linkAman, isiTemplate } = require('./_lib/paket');
const { ambilWorkspace, wsAktif } = require('./_lib/auth');
const { bersihkanQRBasi } = require('./wa');

const MAKS_FU_PER_JALAN = 10;
const MAKS_HARI = 3;
const JEDA = { gratis_belum_beli: 120, dingin: 120 }; // menit
const PESAN_FORM = 'Halo kak {nama} 👋 Pesanan *{paket}* sudah kami terima. Pembayarannya sedang dicek tim, link ebook-nya kami kirim di chat ini begitu selesai ya 🙏';

/**
 * Sapa customer order form (form token, produk yang menyalakan sapa) yang jadwalnya sudah lewat.
 * Tidak dikirim kalau customer sudah chat duluan setelah order masuk, atau order-nya sudah diproses.
 */
async function sapaForm(aktif, hasil, mulai) {
  const conv = await sbGet('conversations', `?state->>sapa_form_jadwal=lte.${new Date().toISOString()}&order=created_at.asc&limit=20&select=id,workspace_id,product_id,customer_id,state`);
  for (const c of conv) {
    if (Date.now() - mulai > 15000) break;
    const s = c.state || {};
    // Hapus jadwal dulu supaya 2 cron berbarengan tidak kirim dobel
    await updateState(c.id, { sapa_form_jadwal: undefined });
    if (!(await aktif(c.workspace_id))) continue;
    const [o] = s.sapa_form_order ? await sbGet('orders', `?id=eq.${s.sapa_form_order}&workspace_id=eq.${c.workspace_id}&limit=1`) : [];
    if (!o || o.qc_status !== 'pending') { hasil.sapa.push({ conv: c.id, lewati: 'order_sudah_diproses' }); continue; }
    const chat = await sbGet('conv_messages', `?conversation_id=eq.${c.id}&role=eq.customer&created_at=gte.${o.created_at}&select=id&limit=1`);
    if (chat.length) { hasil.sapa.push({ conv: c.id, lewati: 'customer_sudah_chat' }); continue; }
    const [[product], [cust]] = await Promise.all([
      sbGet('products', `?id=eq.${c.product_id}&workspace_id=eq.${c.workspace_id}&limit=1`),
      sbGet('customers', `?id=eq.${c.customer_id}&workspace_id=eq.${c.workspace_id}&limit=1`),
    ]);
    if (!product?.wa_session_id || product.sapa_form !== true || !cust) continue;
    const pesan = isiTemplate(product.pesan_form || PESAN_FORM, { nama: cust.nama, paket: o.paket_nama || 'ebook', total: o.total, judul: product.nama });
    const pernahChat = await sbGet('conv_messages', `?conversation_id=eq.${c.id}&role=eq.customer&select=id&limit=1`);
    try {
      await kirimTeks(product.wa_session_id, cust.reply_jid || cust.wa_number, pesan, !pernahChat.length);
      await simpanPesan(c.id, 'ai', pesan);
      await updateState(c.id, { sapa_form_terkirim_at: new Date().toISOString() });
      hasil.sapa.push({ conv: c.id, ok: true });
    } catch (e) { hasil.sapa.push({ conv: c.id, error: e.message }); }
  }
}

function secretOK(s) {
  const a = String(process.env.CRON_SECRET || ''), b = String(s || '');
  if (!a || !b) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
}

function tahapFU(state, conv = {}) {
  // CS sudah ambil alih / AI dimatikan / percakapan ditutup → tidak di-FU otomatis
  if (conv.status === 'eskalasi' || conv.status === 'selesai' || conv.ai_aktif === false) return null;
  if (state.is_cancelled || state.awaiting_qc || state.order_terakhir_at) return null;
  if (state.produk_pasti === false) return null;   // nomor banyak produk, belum jelas produknya
  if (state.gratis_terkirim_at) return 'gratis_belum_beli';
  return 'dingin';
}

function pesanFU(tahap, ke, product, nama) {
  const sapa = nama ? `Kak ${String(nama).split(' ')[0]}` : 'Kak';
  const link = linkAman(product.link_order);
  const order = link ? `\nOrder di sini ya kak: ${link}` : '';
  if (tahap === 'gratis_belum_beli') {
    return ke === 1
      ? `${sapa}, ebook gratisnya sudah sempat dibuka? 😊 Kalau mau lanjut, ini paketnya:\n${formatPaket(product)}${order}`
      : `${sapa}, mau aku bantu pilihkan paket yang paling pas buat jualan? Tinggal balas chat ini ya 🙏`;
  }
  return ke === 1
    ? `${sapa}, masih ada yang mau ditanyakan soal resepnya? 😊 Aku punya hadiah ebook gratis kalau kakak mau.`
    : `${sapa}, kalau berminat tinggal balas chat ini ya, nanti aku kirimkan ebook gratisnya dulu 🙏`;
}

const handler = async (req, res) => {
  if (!secretOK(req.query?.secret || req.headers['x-cron-secret'])) return res.status(401).json({ error: 'Unauthorized' });
  const mulai = Date.now();
  const hasil = { kirim_ulang: [], fu: [], sapa: [] };
  const cacheWs = {};
  const aktif = async id => {
    if (!(id in cacheWs)) cacheWs[id] = wsAktif(await ambilWorkspace(id).catch(() => null));
    return cacheWs[id];
  };

  try {
    // ── 1. Link order ACC yang belum terkirim ────────────────────
    const tertunda = await sbGet('orders', `?jenis=eq.berbayar&qc_status=eq.approved&status_kirim=eq.belum&qc_at=lt.${new Date(Date.now() - 2 * 60000).toISOString()}&order=qc_at.asc&limit=30`);
    for (const o of tertunda) {
      if (Date.now() - mulai > 20000 || hasil.kirim_ulang.length >= 5) break;
      if (!(await aktif(o.workspace_id))) continue;
      const r = await kirimOrder(o.id).catch(e => ({ ok: false, error: e.message }));
      hasil.kirim_ulang.push({ id: o.id, ...r });
    }

    // ── 1b. Sapa customer order form ─────────────────────────────
    await sapaForm(aktif, hasil, mulai).catch(e => hasil.sapa.push({ error: e.message }));

    // ── 2. Follow up ─────────────────────────────────────────────
    const sejak = new Date(Date.now() - MAKS_HARI * 86400000).toISOString();
    const convs = await sbGet('conversations',
      `?status=in.(baru,aktif)&last_msg_at=gte.${sejak}&order=last_msg_at.asc&limit=200&select=id,workspace_id,product_id,customer_id,state,last_msg_at,sumber,status,ai_aktif`);
    const hariIni = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10); // tanggal WIB
    let terkirim = 0;
    const cacheProduk = {};

    for (const c of convs) {
      if (terkirim >= MAKS_FU_PER_JALAN || Date.now() - mulai > 45000) break;
      const s = c.state || {};
      const tahap = tahapFU(s, c);
      if (!tahap) continue;
      if (!(await aktif(c.workspace_id))) continue;

      const [last] = await sbGet('conv_messages', `?conversation_id=eq.${c.id}&order=created_at.desc&limit=1&select=role,created_at`);
      if (!last || last.role === 'customer') continue;
      if (Date.now() - new Date(last.created_at).getTime() < JEDA[tahap] * 60000) continue;

      const log = await sbGet('followup_log', `?conversation_id=eq.${c.id}&select=hari`);
      if (log.some(l => l.hari === hariIni) || log.length >= MAKS_HARI) continue;

      const product = cacheProduk[c.product_id] || (cacheProduk[c.product_id] = (await sbGet('products', `?id=eq.${c.product_id}&aktif=eq.true&limit=1`))[0]);
      if (!product?.wa_session_id || product.workspace_id !== c.workspace_id || product.followup_aktif === false) continue;
      const [cust] = await sbGet('customers', `?id=eq.${c.customer_id}&limit=1`);
      if (!cust) continue;

      // Catat dulu (unik per hari) supaya 2 cron berbarengan tidak kirim dobel
      try { await sbPost('followup_log', { conversation_id: c.id, tahap, hari: hariIni }, 'return=minimal'); }
      catch { continue; }

      // Customer form yang belum pernah chat → pesan pertama ke nomornya = outbound (kena batas harian)
      const pernahChat = await sbGet('conv_messages', `?conversation_id=eq.${c.id}&role=eq.customer&select=id&limit=1`);
      const pesan = pesanFU(tahap, log.length + 1, product, cust.nama);
      try {
        await kirimTeks(product.wa_session_id, cust.reply_jid || cust.wa_number, pesan, !pernahChat.length);
        await simpanPesan(c.id, 'ai', `[FU ${tahap}] ${pesan}`);
        terkirim++;
        hasil.fu.push({ conv: c.id, tahap });
      } catch (e) {
        hasil.fu.push({ conv: c.id, tahap, error: e.message });
      }
    }
    // ── 3. Sesi QR yang ditinggal ────────────────────────────────
    if (process.env.BAILEYS_URL && process.env.WEBHOOK_SECRET) {
      hasil.qr_basi = await bersihkanQRBasi().catch(e => [{ error: e.message }]);
    }
    // Bersihkan sesi login yang sudah kedaluwarsa
    await sbDelete('sessions', `?expires_at=lt.${new Date().toISOString()}`).catch(() => {});
    return res.status(200).json({ ok: true, ...hasil });
  } catch (e) {
    console.error('[followup]', e);
    return res.status(500).json({ error: e.message, ...hasil });
  }
};

module.exports = handler;
module.exports.tahapFU = tahapFU;
module.exports.JEDA = JEDA;
module.exports.MAKS_HARI = MAKS_HARI;
module.exports.PESAN_FORM = PESAN_FORM;
