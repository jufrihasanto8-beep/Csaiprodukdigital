// Tes Form Token per produk: order ADSY kirim format Botwa → order QC di produk yang benar
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1, WS_ADSY } = require('./_palsu');

const akun = require('../api/akun');
const products = require('../api/products');
const formLead = require('../api/form-lead');
const qc = require('../api/qc');
const webhook = require('../api/webhook');
const followup = require('../api/followup');

const post = (h, body, cookie, headers) => panggil(h, { body, cookie, headers });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });
const TOKEN = 'pf_' + 'a'.repeat(40);
const P2 = 'aaaaaaaa-0000-4000-8000-000000000012';

async function siap({ dua = false } = {}) {
  const palsu = dbPalsu();
  palsu.db.products[0].form_token = TOKEN;
  if (dua) palsu.db.products.push({ id: P2, workspace_id: WS_ADSY, nama: 'Resep Kue', aktif: true, wa_session_id: 'sess1', form_token: 'pf_' + 'b'.repeat(40),
    paket: [{ kode: 'K', nama: 'Paket Kue', harga: 59000, link: 'https://drive.google.com/k' }] });
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  return { ...palsu, adsy };
}

// Format persis kiriman order ADSY ke Botwa
const kiriman = (x = {}) => ({ form_token: TOKEN, nama: 'Budi Santoso', hp: '081234567890', alamat: 'Jl. Mawar 1', produk: 'Resep Jualan', keluhan: '', order_id: 'OA-1', ...x });

test('format Botwa → order pending QC di produk token itu; kiriman ulang tidak dobel', async () => {
  const { db } = await siap();
  const r = await post(formLead, kiriman({ paket: 'B', total: 179000, bukti_url: 'https://contoh.test/bukti.jpg' }));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const o = db.orders[0];
  assert.deepStrictEqual([o.product_id, o.workspace_id, o.qc_status, o.paket_nama, o.total, o.customer_phone, o.orderadsy_id],
    [P1, WS_ADSY, 'pending', 'Paket 10', 179000, '6281234567890', 'OA-1']);
  const c = db.conversations[0];
  assert.strictEqual(c.sumber, 'form');
  assert.strictEqual(c.state.awaiting_qc, true);
  assert.strictEqual(o.conversation_id, c.id);

  const ulang = await post(formLead, kiriman({ paket: 'B', total: 179000 }));
  assert.strictEqual(ulang.duplikat, true);
  assert.strictEqual(db.orders.length, 1);

  // token juga lewat header
  const h = await post(formLead, { ...kiriman({ order_id: 'OA-2' }), form_token: undefined }, null, { 'x-form-token': TOKEN });
  assert.strictEqual(h.ok, true, JSON.stringify(h));
});

test('token salah / produk nonaktif / workspace belum aktif / hp kosong ditolak', async () => {
  const { db } = await siap();
  assert.strictEqual((await post(formLead, kiriman({ form_token: 'pf_' + 'z'.repeat(40) }))).code, 401);
  assert.strictEqual((await post(formLead, kiriman({ form_token: 'pendek' }))).code, 401);
  assert.strictEqual((await post(formLead, kiriman({ hp: '' }))).code, 400);
  assert.strictEqual((await post(formLead, kiriman({ bukti_url: 'http://x.test/a.jpg' }))).code, 400);
  db.products[0].aktif = false;
  assert.strictEqual((await post(formLead, kiriman())).code, 403);
  db.products[0].aktif = true;
  db.workspaces[0].status = 'pending';
  assert.strictEqual((await post(formLead, kiriman())).code, 403);
  assert.strictEqual(db.orders.length, 0);
});

test('tanpa paket & total: masuk QC, CS wajib pilih paket waktu ACC, lalu link paket itu dikirim', async () => {
  const { db, kirim, adsy } = await siap();
  const r = await post(formLead, kiriman());
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const o = db.orders[0];
  assert.strictEqual(o.paket_nama, null);
  assert.strictEqual(o.total, 0);
  assert.match(o.catatan, /pilih paket waktu ACC/);

  const tanpa = await post(qc, { action: 'approve', id: o.id }, adsy);
  assert.strictEqual(tanpa.code, 400);
  assert.strictEqual(o.qc_status, 'pending');

  const acc = await post(qc, { action: 'approve', id: o.id, paket: 'B', total: '' }, adsy);
  assert.strictEqual(acc.ok, true, JSON.stringify(acc));
  assert.deepStrictEqual([o.qc_status, o.paket_nama, o.paket_kode, o.total], ['approved', 'Paket 10', 'B', 179000]);
  assert.ok(kirim.some(k => (k.message || '').includes('https://drive.google.com/b')), 'link paket yang dipilih terkirim');
});

test('produk 1 paket: paket & total otomatis dari harga paket', async () => {
  const { db } = await siap();
  db.products[0].paket = [db.products[0].paket[0]];
  await post(formLead, kiriman());
  assert.deepStrictEqual([db.orders[0].paket_nama, db.orders[0].total], ['Paket 5', 99000]);
});

test('tanpa order_id: kiriman ulang 10 menit untuk nomor & produk sama dianggap dobel', async () => {
  const { db } = await siap();
  await post(formLead, kiriman({ order_id: '' }));
  const r = await post(formLead, kiriman({ order_id: '' }));
  assert.strictEqual(r.duplikat, true);
  assert.strictEqual(db.orders.length, 1);
});

test('satu nomor banyak produk: chat "produk belum pasti" ikut dipastikan ke produk token', async () => {
  const { db, setAI } = await siap({ dua: true });
  setAI('Halo kak, mau resep jualan atau kue?');
  await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6281234567890', message: 'halo', msg_id: 'm1' });
  const c = db.conversations[0];
  assert.strictEqual(c.state.produk_pasti, false);

  await post(formLead, kiriman({ form_token: 'pf_' + 'b'.repeat(40) }));
  assert.strictEqual(db.conversations.length, 1, 'percakapan yang sama dipakai');
  assert.strictEqual(c.product_id, P2);
  assert.strictEqual(c.state.produk_pasti, true);
  assert.strictEqual(db.orders[0].product_id, P2);
  assert.strictEqual(db.orders[0].paket_nama, 'Paket Kue');
});

test('sapa form: dikirim cron setelah 2 menit kalau customer belum chat; tidak kalau sudah chat duluan', async () => {
  const { db, kirim } = await siap();
  db.products[0].sapa_form = true;
  db.products[0].pesan_form = 'Halo {nama}, pesanan {paket} diterima';
  await post(formLead, kiriman({ paket: 'A' }));
  const c = db.conversations[0];
  assert.ok(c.state.sapa_form_jadwal);

  // belum waktunya
  await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.ok(!kirim.some(k => /pesanan Paket 5 diterima/.test(k.message || '')));

  c.state.sapa_form_jadwal = new Date(Date.now() - 1000).toISOString();
  const r = await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const sapa = kirim.find(k => /pesanan Paket 5 diterima/.test(k.message || ''));
  assert.ok(sapa, JSON.stringify(r.sapa));
  assert.strictEqual(sapa.message, 'Halo Budi, pesanan Paket 5 diterima');
  assert.strictEqual(sapa.is_outbound, true, 'customer belum pernah chat → outbound');
  assert.strictEqual(c.state.sapa_form_jadwal, undefined);
  await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(kirim.filter(k => /diterima/.test(k.message || '')).length, 1, 'tidak dobel');

  // order kedua: customer chat duluan → tidak disapa
  await post(formLead, kiriman({ paket: 'A', order_id: 'OA-9' }));
  await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6281234567890', message: 'kak sudah transfer', msg_id: 'm9' });
  c.state.sapa_form_jadwal = new Date(Date.now() - 1000).toISOString();
  const r2 = await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(r2.sapa[0]?.lewati, 'customer_sudah_chat', JSON.stringify(r2.sapa));
});

test('Form Token: owner buat & lihat, CS cuma lihat disamarkan, token lama mati', async () => {
  const { db, adsy } = await siap();
  const t = await post(products, { action: 'form-token', id: P1 }, adsy);
  assert.match(t.form_token, /^pf_[0-9a-f]{40}$/);
  assert.strictEqual((await post(formLead, kiriman())).code, 401, 'token lama mati');
  assert.strictEqual((await post(formLead, kiriman({ form_token: t.form_token }))).ok, true);

  const list = await get(products, {}, adsy);
  assert.strictEqual(list[0].form_token, t.form_token);
  await post(akun, { action: 'tim-tambah', nama: 'Sari', email: 'sari@adsy.test', password: 'password-sari' }, adsy);
  const cs = (await post(akun, { action: 'login', email: 'sari@adsy.test', password: 'password-sari' })).cookie;
  const lihat = await get(products, {}, cs);
  assert.strictEqual(lihat[0].form_token, '••••');
  assert.strictEqual((await post(products, { action: 'form-token', id: P1 }, cs)).code, 403);
  // token tidak bisa diisi manual lewat simpan
  await post(products, { action: 'simpan', product: { id: P1, form_token: 'pf_' + 'c'.repeat(40) } }, adsy);
  assert.strictEqual(db.products[0].form_token, t.form_token);
});
