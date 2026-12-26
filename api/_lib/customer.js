/**
 * Customer, percakapan dan pesan.
 */
const { sbGet, sbPost, sbPatch } = require('./helpers');

/* Customer dipisah per workspace: nomor yang sama di 2 bisnis = 2 data customer */
async function cariAtauBuatCustomer(workspaceId, waNumber, nama, replyJid) {
  if (!workspaceId) throw new Error('workspace_id wajib');
  const cari = `?workspace_id=eq.${workspaceId}&wa_number=eq.${encodeURIComponent(waNumber)}&limit=1`;
  const ada = await sbGet('customers', cari);
  if (ada.length) {
    const c = ada[0];
    const patch = {};
    if (replyJid && c.reply_jid !== replyJid) patch.reply_jid = replyJid;
    if (nama && (!c.nama || c.nama === c.wa_number)) patch.nama = nama;
    if (Object.keys(patch).length) {
      const u = await sbPatch('customers', `?id=eq.${c.id}`, patch).catch(() => []);
      return u[0] || { ...c, ...patch };
    }
    return c;
  }
  try {
    const r = await sbPost('customers', { workspace_id: workspaceId, wa_number: waNumber, nama: nama || null, reply_jid: replyJid || null });
    return r[0];
  } catch (e) {
    // balapan 2 pesan sekaligus → ambil yang sudah dibuat
    const lagi = await sbGet('customers', cari);
    if (lagi.length) return lagi[0];
    throw e;
  }
}

/* Percakapan terbaru customer untuk produk ini; dibuat kalau belum ada */
async function cariAtauBuatPercakapan(workspaceId, customerId, productId, sumber) {
  const ada = await sbGet('conversations',
    `?customer_id=eq.${customerId}&product_id=eq.${productId}&order=created_at.desc&limit=1`);
  if (ada.length) return { conv: ada[0], baru: false };
  const r = await sbPost('conversations', { workspace_id: workspaceId, customer_id: customerId, product_id: productId, sumber, status: 'baru', state: {} });
  return { conv: r[0], baru: true };
}

/* Gabung state dengan versi terbaru di DB (cegah saling timpa antar request) */
async function updateState(convId, patch, extra = {}) {
  const fresh = await sbGet('conversations', `?id=eq.${convId}&select=state&limit=1`).catch(() => []);
  const state = { ...(fresh[0]?.state || {}), ...patch };
  for (const k of Object.keys(state)) if (state[k] === undefined) delete state[k];
  await sbPatch('conversations', `?id=eq.${convId}`, { state, last_msg_at: new Date().toISOString(), ...extra });
  return state;
}

/* Preview pesan terakhir di percakapan (dipakai inbox dashboard) */
async function tandaiPesanTerakhir(convId, role, isi) {
  await sbPatch('conversations', `?id=eq.${convId}`, {
    last_preview: String(isi || '').slice(0, 200), last_role: role, last_msg_at: new Date().toISOString(),
  }).catch(e => console.error('[tandaiPesanTerakhir]', e.message));
}

async function simpanPesan(convId, role, isi, wamid = null, userId = null) {
  const row = { conversation_id: convId, role, isi, wamid };
  if (userId) row.user_id = userId;
  const r = await sbPost('conv_messages', row, 'return=representation')
    .catch(e => { console.error('[simpanPesan]', e.message); return []; });
  await tandaiPesanTerakhir(convId, role, isi);
  return r;
}

/* Riwayat untuk AI: 20 pesan terakhir, peran customer → user, lainnya → assistant (digabung kalau berurutan) */
async function riwayatAI(convId, limit = 20) {
  const rows = await sbGet('conv_messages',
    `?conversation_id=eq.${convId}&role=in.(customer,ai,cs)&order=created_at.desc&limit=${limit}&select=role,isi`);
  const msgs = [];
  for (const r of rows.reverse()) {
    const role = r.role === 'customer' ? 'user' : 'assistant';
    const isi = String(r.isi || '').trim();
    if (!isi) continue;
    const last = msgs[msgs.length - 1];
    if (last && last.role === role) last.content += `\n${isi}`;
    else msgs.push({ role, content: isi });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  return msgs;
}

module.exports = { cariAtauBuatCustomer, cariAtauBuatPercakapan, updateState, simpanPesan, tandaiPesanTerakhir, riwayatAI };
