// Tes dashboard gaya Botwa: inbox, chat, balas manual CS, ambil alih / AI OFF, saran AI, pelanggan, cases, closing, follow-up
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, WS_ADSY, P1 } = require('./_palsu');

const akun = require('../api/akun');
const dashboard = require('../api/dashboard');
const webhook = require('../api/webhook');
const orderMasuk = require('../api/order-masuk');
const qc = require('../api/qc');
const followup = require('../api/followup');

const post = (body, cookie) => panggil(dashboard, { body, cookie });
const get = (query, cookie) => panggil(dashboard, { method: 'GET', query, cookie });
const OA = { 'x-orderadsy-secret': 'rahasia-order' };
const WA = { secret: 's', session_id: 'sess1', wa_number: '0811222333', push_name: 'Rina' };

async function siap() {
  const p = dbPalsu();
  const r = await panggil(akun, { body: { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' } });
  return { ...p, adm: r.cookie };
}

test('inbox: tab, preview pesan terakhir, belum dibaca, dan buka chat menandai dibaca', async () => {
  const { db, adm, setAI } = await siap();
  setAI('Halo kak Rina 😊');
  await panggil(webhook, { body: { ...WA, msg_id: 'a1', message: 'halo kak', referral: { ad_id: 'x' } } });
  await panggil(orderMasuk, { body: { order_id: 'OA-1', kode_produk: 'RSJ', paket: 'A', nama: 'Budi', wa: '081300001111', total: 99000 }, headers: OA });

  let r = await get({ aksi: 'inbox' }, adm);
  assert.strictEqual(r.counts.semua, 2, JSON.stringify(r.counts));
  const rina = r.items.find(i => i.customer.nama === 'Rina');
  assert.ok(rina.last_preview, 'preview terisi');
  assert.ok(rina.gratis, 'ebook gratis terkirim tercatat');
  const budi = r.items.find(i => i.customer.nama === 'Budi');
  assert.strictEqual(budi.menunggu_qc, true);

  // pesan terakhir Rina dari AI → bukan belum dibaca; Rina kirim lagi → belum dibaca
  setAI('Siap kak');
  db.conversations.find(c => c.id === rina.id).status = 'eskalasi';
  await panggil(webhook, { body: { ...WA, msg_id: 'a2', message: 'kak?' } });
  r = await get({ aksi: 'inbox' }, adm);
  assert.strictEqual(r.items.find(i => i.id === rina.id).belum_dibaca, true);
  assert.strictEqual((await get({ aksi: 'badge' }, adm)).percakapan, 1);
  assert.strictEqual((await get({ aksi: 'inbox', tab: 'eskalasi' }, adm)).items.length, 1);

  const c = await get({ aksi: 'chat', id: rina.id }, adm);
  assert.ok(c.messages.length >= 2);
  assert.strictEqual(c.customer.nama, 'Rina');
  assert.strictEqual((await get({ aksi: 'badge' }, adm)).percakapan, 0, 'sudah dibaca setelah dibuka');
  assert.strictEqual((await get({ aksi: 'inbox', cari: 'budi' }, adm)).items.length, 1);
});

test('ambil alih: bot diam, CS balas manual lewat nomor produk, AI ON lagi → bot jalan', async () => {
  const { db, adm, kirim, aiPrompt, setAI } = await siap();
  setAI('Halo kak');
  await panggil(webhook, { body: { ...WA, msg_id: 'b1', message: 'halo' } });
  const conv = db.conversations[0];

  let r = await post({ action: 'ambil-alih', conv_id: conv.id }, adm);
  assert.strictEqual(r.status, 'eskalasi');
  assert.strictEqual(conv.ai_aktif, false);

  const nAI = aiPrompt.length, nKirim = kirim.length;
  r = await panggil(webhook, { body: { ...WA, msg_id: 'b2', message: 'mau tanya kak' } });
  assert.strictEqual(r.action, 'cs_manual');
  assert.strictEqual(aiPrompt.length, nAI, 'AI tidak dipanggil');
  assert.strictEqual(kirim.length, nKirim, 'bot tidak kirim apa-apa');
  assert.strictEqual(conv.last_preview, 'mau tanya kak');

  r = await post({ action: 'kirim', conv_id: conv.id, teks: 'Halo kak, saya Sari dari tim 😊' }, adm);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const k = kirim[kirim.length - 1];
  assert.strictEqual(k.session_id, 'sess1');
  assert.strictEqual(k.message, 'Halo kak, saya Sari dari tim 😊');
  assert.strictEqual(k.is_outbound, false, 'customer sudah chat');
  const m = db.conv_messages[db.conv_messages.length - 1];
  assert.strictEqual(m.role, 'cs');
  assert.strictEqual(m.user_id, db.users[0].id);
  assert.strictEqual((await post({ action: 'kirim', conv_id: conv.id, teks: '   ' }, adm)).code, 400);

  r = await post({ action: 'ai', conv_id: conv.id, aktif: true }, adm);
  assert.strictEqual(r.ai_aktif, true);
  assert.strictEqual(r.status, 'aktif');
  setAI('Boleh kak');
  r = await panggil(webhook, { body: { ...WA, msg_id: 'b3', message: 'harganya?' } });
  assert.strictEqual(r.action, 'ai_reply');

  assert.strictEqual((await post({ action: 'selesai', conv_id: conv.id }, adm)).status, 'selesai');
  assert.strictEqual((await post({ action: 'buka', conv_id: conv.id }, adm)).status, 'aktif');
});

test('saran AI tidak dikirim ke customer dan tidak bocor penanda / link', async () => {
  const { db, adm, kirim, setAI } = await siap();
  setAI('Halo kak');
  await panggil(webhook, { body: { ...WA, msg_id: 'c1', message: 'ada paket apa aja?' } });
  const n = kirim.length;
  setAI('Ada paket 5 dan 10 kak https://ngarang.com [KIRIM_LINK_ORDER]');
  const r = await post({ action: 'saran-ai', conv_id: db.conversations[0].id }, adm);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(r.saran.includes('Ada paket 5'));
  assert.ok(!/ngarang|\[KIRIM/.test(r.saran));
  assert.strictEqual(kirim.length, n, 'saran tidak dikirim');
});

test('data dashboard terpisah per workspace; CS bisa pakai, tapi tidak bisa ubah follow-up produk', async () => {
  const { db, adm, setAI } = await siap();
  setAI('Halo');
  await panggil(webhook, { body: { ...WA, msg_id: 'd1', message: 'halo' } });
  const conv = db.conversations[0];
  const lain = await panggil(akun, { body: { action: 'daftar', nama_bisnis: 'Lain', nama: 'X', email: 'x@lain.test', password: 'password-x' } });
  const L = lain.cookie;
  assert.strictEqual((await get({ aksi: 'inbox' }, L)).code, 403, 'pending terkunci');
  db.workspaces.find(w => w.id === lain.workspace.id).status = 'aktif';
  assert.strictEqual((await get({ aksi: 'inbox' }, L)).items.length, 0);
  assert.strictEqual((await get({ aksi: 'chat', id: conv.id }, L)).code, 404);
  assert.strictEqual((await post({ action: 'kirim', conv_id: conv.id, teks: 'hai' }, L)).code, 404);
  assert.strictEqual((await post({ action: 'ambil-alih', conv_id: conv.id }, L)).code, 404);
  assert.strictEqual((await post({ action: 'pelanggan-simpan', customer_id: db.customers[0].id, catatan: 'bajak' }, L)).code, 404);
  assert.strictEqual((await post({ action: 'followup-produk', product_id: P1, aktif: false }, L)).code, 404, 'produk workspace lain tidak ketemu');
  assert.strictEqual(db.products[0].followup_aktif, true);
  assert.strictEqual((await get({ aksi: 'pelanggan' }, L)).items.length, 0);
  assert.strictEqual((await get({ aksi: 'stats' }, L)).lead, 0);
  assert.strictEqual(conv.status !== 'eskalasi', true);

  await panggil(akun, { body: { action: 'tim-tambah', nama: 'Sari', email: 'sari@adsy.test', password: 'password-sari' }, cookie: adm });
  const cs = (await panggil(akun, { body: { action: 'login', email: 'sari@adsy.test', password: 'password-sari' } })).cookie;
  assert.strictEqual((await get({ aksi: 'inbox' }, cs)).items.length, 1);
  assert.strictEqual((await post({ action: 'pelanggan-simpan', customer_id: db.customers[0].id, catatan: 'suka pedas' }, cs)).ok, true);
  assert.strictEqual(db.customers[0].catatan, 'suka pedas');
  assert.strictEqual((await post({ action: 'followup-produk', product_id: P1, aktif: false }, cs)).code, 403);
  assert.strictEqual((await get({ aksi: 'inbox' })).code, 401, 'tanpa login ditolak');
});

test('catatan pelanggan ikut dibaca AI', async () => {
  const { db, adm, aiPrompt, setAI } = await siap();
  setAI('Halo');
  await panggil(webhook, { body: { ...WA, msg_id: 'e1', message: 'halo' } });
  await post({ action: 'pelanggan-simpan', customer_id: db.customers[0].id, catatan: 'jualan di kantin sekolah' }, adm);
  await panggil(webhook, { body: { ...WA, msg_id: 'e2', message: 'mau tanya' } });
  assert.match(aiPrompt[aiPrompt.length - 1], /kantin sekolah/);
});

test('ringkasan, cases, closing dan pelanggan menghitung dari order & percakapan', async () => {
  const { db, adm, setVPS } = await siap();
  await panggil(orderMasuk, { body: { order_id: 'OA-1', kode_produk: 'RSJ', paket: 'A', nama: 'Budi', wa: '081300001111', total: 99000 }, headers: OA });
  await panggil(orderMasuk, { body: { order_id: 'OA-2', kode_produk: 'RSJ', paket: 'B', nama: 'Sri', wa: '081300002222', total: 179000 }, headers: OA });
  await panggil(orderMasuk, { body: { order_id: 'OA-3', kode_produk: 'RSJ', paket: 'A', nama: 'Tono', wa: '081300003333', total: 99000 }, headers: OA });
  const [o1, o2, o3] = db.orders;
  await panggil(qc, { body: { action: 'approve', id: o1.id }, cookie: adm });
  setVPS(true);
  await panggil(qc, { body: { action: 'approve', id: o2.id }, cookie: adm });
  setVPS(false);
  o2.qc_at = new Date(Date.now() - 20 * 60000).toISOString();

  const s = await get({ aksi: 'stats' }, adm);
  assert.strictEqual(s.lead, 3);
  assert.strictEqual(s.closing, 2);
  assert.strictEqual(s.closing_rate, 67);
  assert.strictEqual(s.omset, 278000);
  assert.strictEqual(s.menunggu_qc, 1);
  assert.strictEqual(s.per_produk[0].closing, 2);
  assert.ok(s.per_hari.length >= 30);

  const c = await get({ aksi: 'cases' }, adm);
  assert.strictEqual(c.ringkasan.qc, 1);
  assert.strictEqual(c.ringkasan.gagal_kirim, 1);
  assert.strictEqual(c.items.find(i => i.jenis === 'qc').order_id, o3.id);

  const cl = await get({ aksi: 'closing' }, adm);
  assert.strictEqual(cl.ringkasan.closing, 2);
  assert.strictEqual(cl.ringkasan.terkirim, 1);

  const inb = await get({ aksi: 'inbox', tab: 'bermasalah' }, adm);
  assert.strictEqual(inb.items.length, 1, 'link gagal terkirim = bermasalah');
  assert.strictEqual((await get({ aksi: 'inbox', tab: 'closing' }, adm)).items.length, 2);

  const pl = await get({ aksi: 'pelanggan' }, adm);
  assert.strictEqual(pl.ringkasan.total, 3);
  assert.strictEqual(pl.ringkasan.pembeli, 2);
  assert.strictEqual((await get({ aksi: 'pelanggan', status: 'lead' }, adm)).items.length, 1);
});

test('follow-up: antrian terlihat di dashboard, produk dimatikan → cron tidak kirim; chat eskalasi tidak di-FU', async () => {
  const { db, adm, kirim, setAI } = await siap();
  setAI('Halo kak 😊');
  await panggil(webhook, { body: { ...WA, msg_id: 'f1', message: 'halo' } });
  await panggil(webhook, { body: { ...WA, wa_number: '0811999000', push_name: 'Dewi', msg_id: 'f2', message: 'halo' } });
  // pesan terakhir dari bot, sudah lewat 3 jam
  const lama = new Date(Date.now() - 3 * 3600000).toISOString();
  db.conv_messages.forEach(m => { m.created_at = lama; });
  db.conversations.forEach(c => { c.last_msg_at = lama; c.last_role = 'ai'; });

  let f = await get({ aksi: 'followup' }, adm);
  assert.strictEqual(f.ringkasan.antrian, 2, JSON.stringify(f.ringkasan));
  assert.strictEqual(f.ringkasan.siap, 2);

  await post({ action: 'ambil-alih', conv_id: db.conversations[0].id }, adm);
  db.conversations[0].last_msg_at = lama;
  f = await get({ aksi: 'followup' }, adm);
  assert.strictEqual(f.ringkasan.antrian, 1, 'chat eskalasi keluar dari antrian');

  assert.strictEqual((await post({ action: 'followup-produk', product_id: P1, aktif: false }, adm)).followup_aktif, false);
  const n = kirim.length;
  await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(kirim.length, n, 'produk FU mati → tidak ada kiriman');

  await post({ action: 'followup-produk', product_id: P1, aktif: true }, adm);
  await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(kirim.length, n + 1, 'hanya chat yang tidak diambil alih yang di-FU');
  assert.strictEqual(kirim[kirim.length - 1].wa_number, '62811999000');
  f = await get({ aksi: 'followup' }, adm);
  assert.strictEqual(f.ringkasan.terkirim_7hari, 1);
});
