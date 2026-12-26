// Tes alur lengkap dengan database, VPS dan AI palsu (fetch diganti)
const test = require('node:test');
const assert = require('node:assert');

Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_KEY: 'k', BAILEYS_URL: 'https://vps.test',
  WEBHOOK_SECRET: 's', ANTHROPIC_KEY: 'ak', ORDERADSY_SECRET: 'rahasia-order', ADMIN_PASSWORD: 'admin', CRON_SECRET: 'cron' });

const DEFAULT = {
  conversations: { sumber: 'inbound', status: 'baru', state: {} },
  orders: { jenis: 'berbayar', qc_status: 'pending', status_kirim: 'belum', kirim_coba: 0, total: 0 },
  customers: { total_order: 0 },
};
const UNIK = { orders: ['orderadsy_id'], customers: ['wa_number'], followup_log: [] };

function dbPalsu() {
  const db = {
    products: [{ id: 'p1', nama: 'Resep Jualan', aktif: true, wa_session_id: 'sess1', kode_orderadsy: 'RSJ',
      link_order: 'https://orderadsy.vercel.app/rsj', gratis_otomatis_ctwa: true,
      ebook_gratis: { judul: 'Sambal', link: 'https://drive.google.com/gratis' }, pesan_gratis: 'Gratis {judul}\n{link}',
      pesan_pengantar: 'Halo {nama}, ini {paket}: {link}',
      paket: [{ kode: 'A', nama: 'Paket 5', harga: 99000, link: 'https://drive.google.com/a', prioritas: true },
              { kode: 'B', nama: 'Paket 10', harga: 179000, link: 'https://drive.google.com/b' }] }],
    customers: [], conversations: [], conv_messages: [], orders: [], followup_log: [],
  };
  let n = 0, aiJawab = [], vpsMati = false;
  const kirim = [], aiPrompt = [];
  const ambil = (row, k) => k.includes('->>') ? row[k.split('->>')[0]]?.[k.split('->>')[1]] : row[k];
  const cocok = (row, qs) => qs.every(([k, v]) => {
    if (['select', 'order', 'limit'].includes(k)) return true;
    const i = v.indexOf('.'); const op = v.slice(0, i), val = decodeURIComponent(v.slice(i + 1)); const x = ambil(row, k);
    if (op === 'eq') return String(x) === val;
    if (op === 'in') return val.replace(/[()]/g, '').split(',').includes(String(x));
    if (op === 'lt') return String(x) < val;
    if (op === 'gte') return String(x) >= val;
    return true;
  });
  global.fetch = async (url, opt = {}) => {
    const u = new URL(url);
    const ok = (b, status = 200) => ({ ok: status < 300, status, json: async () => b, text: async () => (typeof b === 'string' ? b : JSON.stringify(b)) });
    if (u.host === 'api.anthropic.com') { const b = JSON.parse(opt.body); aiPrompt.push(b.system); return ok({ content: [{ type: 'text', text: aiJawab.shift() || 'Halo kak' }] }); }
    if (u.host === 'vps.test') { if (vpsMati) return ok('Session tidak aktif', 500); kirim.push(JSON.parse(opt.body)); return ok({ ok: true }); }
    const tabel = u.pathname.split('/').pop();
    const qs = [...u.searchParams.entries()];
    const rows = db[tabel];
    if (opt.method === 'POST') {
      const b = JSON.parse(opt.body);
      for (const k of UNIK[tabel] || []) if (b[k] && rows.some(r => r[k] === b[k])) return ok(`duplicate key value violates unique constraint (${k})`, 409);
      const r = { id: `00000000-0000-0000-0000-${String(++n).padStart(12, '0')}`, created_at: new Date(Date.now() + n).toISOString(), ...(DEFAULT[tabel] ? JSON.parse(JSON.stringify(DEFAULT[tabel])) : {}), ...b };
      rows.push(r); return ok([r]);
    }
    if (opt.method === 'PATCH') { const b = JSON.parse(opt.body); const m = rows.filter(r => cocok(r, qs)); m.forEach(r => Object.assign(r, b)); return ok(m); }
    let m = rows.filter(r => cocok(r, qs));
    if ((qs.find(q => q[0] === 'order') || [])[1]?.includes('desc')) m = [...m].reverse();
    const lim = qs.find(q => q[0] === 'limit'); if (lim) m = m.slice(0, +lim[1]);
    return ok(m);
  };
  return { db, kirim, aiPrompt, setAI: (...j) => { aiJawab = j; }, setVPS: mati => { vpsMati = mati; } };
}

function panggil(handler, { body, headers = {}, method = 'POST', query = {} }) {
  return new Promise(resolve => {
    let code = 200;
    const res = { status(c) { code = c; return this; }, json(d) { resolve({ code, ...d }); } };
    handler({ method, body, headers, query }, res);
  });
}

const webhook = require('../api/webhook');
const orderMasuk = require('../api/order-masuk');
const qc = require('../api/qc');
const orders = require('../api/orders');
const followup = require('../api/followup');
const WA = { secret: 's', session_id: 'sess1', wa_number: '0811222333', push_name: 'Rina' };
const ADM = { 'x-admin-key': 'admin' };
const OA = { 'x-orderadsy-secret': 'rahasia-order' };

test('jalur CTWA: sapa + link ebook gratis, lalu link order', async () => {
  const { db, kirim, setAI } = dbPalsu();
  setAI('Halo kak Rina, hadiahnya aku kirim ya 🎁');
  let r = await panggil(webhook, { body: { ...WA, msg_id: 'm1', message: 'Halo', referral: { ad_id: 'ad1' } } });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(db.conversations[0].sumber, 'ctwa');
  assert.ok(kirim.some(k => k.message.includes('https://drive.google.com/gratis')), 'link gratis terkirim');
  assert.strictEqual(db.orders[0].jenis, 'gratis');

  r = await panggil(webhook, { body: { ...WA, msg_id: 'm1', message: 'Halo' } });
  assert.strictEqual(r.skipped, 'duplicate');

  setAI('Boleh kak, aku kirim link order-nya ya https://ngarang.com [KIRIM_LINK_ORDER]');
  const sblm = kirim.length;
  await panggil(webhook, { body: { ...WA, msg_id: 'm2', message: 'mau beli paket 5 gimana' } });
  const baru = kirim.slice(sblm).map(k => k.message);
  assert.ok(baru.some(t => t.includes('https://orderadsy.vercel.app/rsj')), 'link order dari data produk');
  assert.ok(!baru.some(t => t.includes('ngarang.com') || t.includes('[KIRIM')), 'link karangan & penanda tidak bocor');
});

test('order dari order ADSY → QC → ACC kirim link paket', async () => {
  const { db, kirim, aiPrompt, setAI } = dbPalsu();
  const body = { order_id: 'OA-1001', kode_produk: 'RSJ', paket: 'B', nama: 'Budi Santoso', wa: '0813 1111 2222', total: 179000, bukti_url: 'https://orderadsy.vercel.app/bukti/1.jpg' };

  assert.strictEqual((await panggil(orderMasuk, { body, headers: { 'x-orderadsy-secret': 'salah' } })).code, 401);
  assert.strictEqual((await panggil(orderMasuk, { body: { ...body, paket: 'Z' }, headers: OA })).code, 404);
  assert.strictEqual((await panggil(orderMasuk, { body: { ...body, wa: '123' }, headers: OA })).code, 400);

  let r = await panggil(orderMasuk, { body, headers: OA });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(db.orders[0].qc_status, 'pending');
  assert.strictEqual(db.conversations[0].sumber, 'form');
  assert.strictEqual(db.conversations[0].state.awaiting_qc, true);
  assert.strictEqual(kirim.length, 0, 'default: tidak kirim WA duluan');

  r = await panggil(orderMasuk, { body, headers: OA });
  assert.strictEqual(r.duplikat, true);
  assert.strictEqual(db.orders.length, 1);

  // customer chat: foto → jawaban tetap tanpa AI; teks → AI tahu sedang dicek, link order tidak dikirim
  const waBudi = { ...WA, wa_number: '6281311112222', push_name: 'Budi' };
  r = await panggil(webhook, { body: { ...waBudi, msg_id: 'b1', message: '', message_type: 'image', media_url: 'data:image/jpeg;base64,AA' } });
  assert.strictEqual(r.action, 'gambar_saat_qc');
  assert.strictEqual(aiPrompt.length, 0);
  setAI('Pembayarannya sedang dicek ya kak [KIRIM_LINK_ORDER]');
  await panggil(webhook, { body: { ...waBudi, msg_id: 'b2', message: 'kak sudah transfer ya' } });
  assert.match(aiPrompt[0], /SEDANG DICEK/);
  assert.ok(!kirim.some(k => k.message.includes('orderadsy.vercel.app/rsj')), 'tidak kirim link order saat QC');

  const id = db.orders[0].id;
  r = await panggil(qc, { body: { action: 'approve', id }, headers: ADM });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.kirim.status, 'terkirim');
  const pesanLink = kirim[kirim.length - 1];
  assert.ok(pesanLink.message.includes('https://drive.google.com/b') && pesanLink.message.includes('Paket 10'));
  assert.strictEqual(pesanLink.is_outbound, false, 'customer sudah chat → bukan outbound');
  assert.strictEqual(db.conversations[0].state.awaiting_qc, false);
  assert.strictEqual(db.customers[0].total_order, 1);

  r = await panggil(qc, { body: { action: 'approve', id }, headers: ADM });
  assert.strictEqual(r.code, 409);
  assert.strictEqual((await panggil(qc, { body: { action: 'approve', id }, headers: { 'x-admin-key': 'x' } })).code, 401);
});

test('customer form belum pernah chat → link ACC dihitung outbound; VPS mati → dikirim ulang cron', async () => {
  const { db, kirim, setVPS } = dbPalsu();
  await panggil(orderMasuk, { body: { order_id: 'OA-2', kode_produk: 'RSJ', paket: 'a', nama: 'Sri', wa: '081277778888', total: 90000 }, headers: OA });
  assert.match(db.orders[0].catatan, /beda dengan harga paket/);
  assert.match(db.orders[0].catatan, /Tanpa foto/);

  setVPS(true);
  let r = await panggil(qc, { body: { action: 'approve', id: db.orders[0].id }, headers: ADM });
  assert.strictEqual(r.kirim.status, 'belum');
  assert.match(db.orders[0].kirim_error, /Session tidak aktif/);

  setVPS(false);
  db.orders[0].qc_at = new Date(Date.now() - 5 * 60000).toISOString();
  r = await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(r.kirim_ulang[0].status, 'terkirim', JSON.stringify(r));
  assert.strictEqual(kirim[0].is_outbound, true);
  assert.ok(kirim[0].message.includes('https://drive.google.com/a'));
});

test('tolak → customer diberi tahu, order tidak dikirim link', async () => {
  const { db, kirim } = dbPalsu();
  await panggil(orderMasuk, { body: { order_id: 'OA-3', kode_produk: 'RSJ', paket: 'A', nama: 'Tono', wa: '081200001111', total: 99000, bukti_url: 'https://x.test/b.jpg' }, headers: OA });
  const r = await panggil(qc, { body: { action: 'reject', id: db.orders[0].id, note: 'nominal kurang' }, headers: ADM });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(db.orders[0].qc_status, 'rejected');
  assert.ok(kirim[0].message.includes('belum masuk') && kirim[0].message.includes('nominal kurang'));
  assert.ok(!kirim.some(k => k.message.includes('drive.google.com')));
  assert.strictEqual(db.conversations[0].state.awaiting_qc, false);
  assert.ok(db.conversations[0].state.ditolak_at);
  const d = await panggil(orders, { method: 'GET', query: {}, headers: ADM });
  assert.strictEqual(d.ringkasan.berbayar, 0);
});
