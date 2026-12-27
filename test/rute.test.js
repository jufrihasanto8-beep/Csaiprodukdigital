// Tes satu nomor WA untuk banyak produk: produk dipilih dari iklan CTWA, percakapan/order, atau obrolan
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1, WS_ADSY } = require('./_palsu');

const akun = require('../api/akun');
const products = require('../api/products');
const dashboard = require('../api/dashboard');
const webhook = require('../api/webhook');
const { tahapFU } = require('../api/followup');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });
const P2 = 'aaaaaaaa-0000-4000-8000-000000000012';
const HP = '6285711112222';
let nMsg = 0;
const chat = (message, extra = {}) => post(webhook, { secret: 's', session_id: 'sess1', wa_number: HP, message, msg_id: 'r' + (++nMsg), ...extra });

function duaProduk() {
  const palsu = dbPalsu();
  palsu.db.wa_nomor.push({ id: 'cccccccc-0000-4000-8000-000000000001', workspace_id: WS_ADSY, session_id: 'sess1', label: 'CS', nomor: '628111' });
  palsu.db.products[0].wa_nomor_id = palsu.db.wa_nomor[0].id;
  palsu.db.products.push({ id: P2, workspace_id: WS_ADSY, nama: 'Resep Kue Kering', aktif: true, wa_session_id: 'sess1', wa_nomor_id: palsu.db.wa_nomor[0].id,
    kode_orderadsy: 'RKK', link_order: 'https://orderadsy.vercel.app/rkk', product_knowledge: 'Ebook 50 resep kue kering lebaran',
    ctwa_ad_ids: ['120200000000000002'], paket: [{ kode: 'K', nama: 'Paket Kue', harga: 59000, link: 'https://drive.google.com/k' }] });
  return palsu;
}

test('chat dari iklan CTWA yang dipasang di produk → langsung pakai knowledge produk itu', async () => {
  const { db, aiPrompt } = duaProduk();
  const r = await chat('halo kak', { referral: { ad_id: '120200000000000002', headline: 'Kue lebaran' } });
  assert.notStrictEqual(r.ok, false, JSON.stringify(r));
  const conv = db.conversations.at(-1);
  assert.strictEqual(conv.product_id, P2);
  assert.notStrictEqual(conv.state.produk_pasti, false);
  assert.strictEqual(conv.sumber, 'ctwa');
  assert.match(aiPrompt.at(-1), /produk digital "Resep Kue Kering"/);
});

test('belum ketahuan → AI pegang katalog semua produk, tanya dulu; [PRODUK:n] menempelkan produk', async () => {
  const { db, aiPrompt, kirim, setAI } = duaProduk();
  setAI('Halo kak, mau resep jualan atau kue kering? [KIRIM_LINK_ORDER]', 'Siap kak, ini link order kue keringnya [PRODUK:2] [KIRIM_LINK_ORDER]');
  await chat('halo, info ebook dong');
  const conv = db.conversations.at(-1);
  assert.strictEqual(conv.state.produk_pasti, false);
  assert.match(aiPrompt.at(-1), /NOMOR INI MELAYANI PRODUK BERIKUT/);
  assert.match(aiPrompt.at(-1), /1\. Resep Jualan/);
  assert.match(aiPrompt.at(-1), /2\. Resep Kue Kering/);
  assert.ok(!kirim.some(k => /orderadsy/.test(k.message || '')), 'tanpa produk pasti, link order tidak dikirim');
  assert.ok(!kirim.some(k => /\[/.test(k.message || '')), 'penanda tidak ikut terkirim');
  // belum pasti → tidak di-follow up
  assert.strictEqual(tahapFU(conv.state, conv), null);

  await chat('yang kue kering kak, mau beli');
  assert.strictEqual(db.conversations.length, 1, 'percakapan yang sama dipakai');
  assert.strictEqual(conv.product_id, P2);
  assert.strictEqual(conv.state.produk_pasti, true);
  assert.ok(kirim.some(k => (k.message || '').includes('https://orderadsy.vercel.app/rkk')), 'link order produk yang dipilih');
  assert.ok(!kirim.some(k => (k.message || '').includes('/rsj')));

  // chat berikutnya langsung pakai produk itu
  await chat('makasih kak');
  assert.match(aiPrompt.at(-1), /produk digital "Resep Kue Kering"/);
});

test('[PRODUK:n] di luar daftar diabaikan, tetap belum pasti', async () => {
  const { db, setAI } = duaProduk();
  setAI('Mau yang mana kak? [PRODUK:9]');
  await chat('halo');
  assert.strictEqual(db.conversations.at(-1).state.produk_pasti, false);
});

test('customer yang sudah pernah order lewat form → produk dari percakapan / order-nya', async () => {
  const { db, aiPrompt } = duaProduk();
  db.customers.push({ id: 'dddddddd-0000-4000-8000-000000000001', workspace_id: WS_ADSY, wa_number: HP, nama: 'Bu Ani' });
  db.orders.push({ id: 'eeeeeeee-0000-4000-8000-000000000001', workspace_id: WS_ADSY, customer_id: db.customers[0].id, product_id: P2, created_at: new Date().toISOString() });
  await chat('kak link ebooknya belum masuk');
  assert.strictEqual(db.conversations.at(-1).product_id, P2);
  assert.notStrictEqual(db.conversations.at(-1).state.produk_pasti, false);
  assert.match(aiPrompt.at(-1), /Resep Kue Kering/);
});

test('satu produk di nomor itu → tidak ada tebak-tebakan', async () => {
  const { db, aiPrompt } = dbPalsu();
  await chat('halo');
  assert.strictEqual(db.conversations.at(-1).product_id, P1);
  assert.notStrictEqual(db.conversations.at(-1).state.produk_pasti, false);
  assert.match(aiPrompt.at(-1), /produk digital "Resep Jualan"/);
});

test('produk workspace lain dengan session sama tidak ikut jadi kandidat', async () => {
  const { db, aiPrompt } = duaProduk();
  db.workspaces.push({ id: 'ffffffff-0000-4000-8000-000000000001', nama: 'Lain', status: 'aktif' });
  db.products.push({ id: 'ffffffff-0000-4000-8000-000000000002', workspace_id: 'ffffffff-0000-4000-8000-000000000001', nama: 'Rahasia Lain', aktif: true, wa_session_id: 'sess1', paket: [] });
  await chat('halo');
  assert.ok(!/Rahasia Lain/.test(aiPrompt.at(-1)));
  assert.strictEqual(db.conversations.at(-1).workspace_id, WS_ADSY);
});

test('CS bisa memilih / mengganti produk percakapan, hanya ke produk di nomor yang sama', async () => {
  const { db } = duaProduk();
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  await post(akun, { action: 'tim-tambah', nama: 'Sari', email: 'sari@adsy.test', password: 'password-sari' }, adsy);
  const cs = (await post(akun, { action: 'login', email: 'sari@adsy.test', password: 'password-sari' })).cookie;
  await chat('halo');
  const conv = db.conversations.at(-1);

  const inbox = await get(dashboard, { aksi: 'inbox' }, cs);
  assert.strictEqual(inbox.items[0].produk_pasti, false);
  const c = await get(dashboard, { aksi: 'chat', id: conv.id }, cs);
  assert.deepStrictEqual(c.pilihan_produk.map(p => p.nama), ['Resep Jualan', 'Resep Kue Kering']);
  assert.strictEqual(c.conv.state.produk_pasti, false);

  const r = await post(dashboard, { action: 'ganti-produk', conv_id: conv.id, product_id: P2 }, cs);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(conv.product_id, P2);
  assert.strictEqual(conv.state.produk_pasti, true);

  // produk lain nomor → ditolak
  db.products.push({ id: 'aaaaaaaa-0000-4000-8000-000000000013', workspace_id: WS_ADSY, nama: 'Nomor Lain', aktif: true, wa_session_id: 'sess2', paket: [] });
  assert.strictEqual((await post(dashboard, { action: 'ganti-produk', conv_id: conv.id, product_id: 'aaaaaaaa-0000-4000-8000-000000000013' }, cs)).code, 400);
  // order sedang dicek → tidak bisa diganti
  conv.state.awaiting_qc = true;
  assert.strictEqual((await post(dashboard, { action: 'ganti-produk', conv_id: conv.id, product_id: P1 }, cs)).code, 409);
});

test('ID iklan CTWA dibersihkan dan tidak boleh dobel antar produk satu workspace', async () => {
  const { db } = duaProduk();
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  const ok = await post(products, { action: 'simpan', product: { id: P1, ctwa_ad_ids: ' 111, 222\n111 ' } }, adsy);
  assert.strictEqual(ok.ok, true, JSON.stringify(ok));
  assert.deepStrictEqual(db.products[0].ctwa_ad_ids, ['111', '222']);
  const dobel = await post(products, { action: 'simpan', product: { id: P1, ctwa_ad_ids: '120200000000000002' } }, adsy);
  assert.strictEqual(dobel.code, 400);
  assert.match(dobel.error, /Resep Kue Kering/);
  assert.strictEqual((await post(products, { action: 'simpan', product: { id: P1, ctwa_ad_ids: 'ada spasi<x>' } }, adsy)).code, 400);

  // pilih nomor lewat form produk → session ikut terisi
  const p = await post(products, { action: 'simpan', product: { id: P1, wa_nomor_id: null } }, adsy);
  assert.strictEqual(p.product.wa_session_id, null);
  await post(products, { action: 'simpan', product: { id: P1, wa_nomor_id: db.wa_nomor[0].id } }, adsy);
  assert.strictEqual(db.products[0].wa_session_id, 'sess1');
});
