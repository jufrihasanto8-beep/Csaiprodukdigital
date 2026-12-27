// Tes lead manual: CS tempel nama + nomor, bot menyapa duluan, lanjut chat normal
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1 } = require('./_palsu');

const akun = require('../api/akun');
const dashboard = require('../api/dashboard');
const webhook = require('../api/webhook');
const { isiPesan } = require('../api/_lib/lead-manual');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });

async function siap() {
  const palsu = dbPalsu();
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  return { ...palsu, adsy };
}

test('produk-lead: hanya produk yang punya nomor WA, dengan paket', async () => {
  const { db, adsy } = await siap();
  db.products.push({ id: 'cccccccc-0000-4000-8000-000000000009', workspace_id: db.products[0].workspace_id, nama: 'Tanpa nomor', aktif: true, paket: [] });
  const r = await get(dashboard, { aksi: 'produk-lead' }, adsy);
  assert.deepStrictEqual(r.produk.map(p => p.nama), ['Resep Jualan']);
  assert.deepStrictEqual(r.produk[0].paket.map(k => k.kode), ['A', 'B']);
});

test('lead baru: bot menyapa duluan (outbound), percakapan sumber manual, balasan customer lanjut ke AI', async () => {
  const { db, kirim, adsy, aiPrompt } = await siap();
  const r = await post(dashboard, { action: 'lead-manual', product_id: P1, paket: 'B', nama: 'Rina Wati', nomor: '0812-9999-8888' }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const sapa = kirim.at(-1);
  assert.deepStrictEqual([sapa.session_id, sapa.wa_number, sapa.is_outbound], ['sess1', '6281299998888', true]);
  assert.match(sapa.message, /^Halo kak Rina 👋 Aku Sari dari Resep Jualan/);
  const conv = db.conversations.find(c => c.id === r.conv_id);
  assert.deepStrictEqual([conv.sumber, conv.status, conv.product_id], ['manual', 'aktif', P1]);
  assert.strictEqual(conv.state.paket_minat, 'Paket 10');
  assert.strictEqual(db.customers.find(c => c.wa_number === '6281299998888').nama, 'Rina Wati');
  assert.ok(db.conv_messages.some(m => m.conversation_id === conv.id && m.role === 'ai' && /Halo kak Rina/.test(m.isi)));
  assert.ok(db.conv_messages.some(m => m.conversation_id === conv.id && m.role === 'sistem' && /Lead manual ditambahkan oleh Alam · minat Paket 10/.test(m.isi)));

  await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6281299998888', message: 'iya kak mau tanya', msg_id: 'lm1' });
  assert.strictEqual(db.conversations.filter(c => c.customer_id === conv.customer_id).length, 1, 'balasan masuk ke percakapan yang sama');
  assert.match(aiPrompt.at(-1), /ditambahkan manual oleh tim[\s\S]*tertarik Paket 10[\s\S]*Sapaan pertama yang sudah kita kirim: "Halo kak Rina/);
});

test('sapaan ditulis AI pakai nama + produk + paket; AI ngaco → template cadangan', async () => {
  const { kirim, adsy, setAI, aiPrompt } = await siap();
  setAI('Halo kak Dewi 😊 Aku Sari dari Resep Jualan, kemarin kakak lihat Paket 10 ya? Mau aku bantu pilihin resep yang pas?');
  const r = await post(dashboard, { action: 'lead-manual', product_id: P1, paket: 'B', nama: 'Dewi Lestari', nomor: '081277776666', pesan: 'Tanyain mau buat jualan atau di rumah' }, adsy);
  assert.strictEqual(r.pakai_ai, true);
  assert.match(kirim.at(-1).message, /^Halo kak Dewi 😊 Aku Sari/);
  assert.match(aiPrompt.at(-1), /Tulis SATU pesan WhatsApp pembuka[\s\S]*Arahan[\s\S]*jualan atau di rumah/);
  setAI('https://link-palsu.test');
  const r2 = await post(dashboard, { action: 'lead-manual', product_id: P1, nama: 'Eko', nomor: '081255554444' }, adsy);
  assert.strictEqual(r2.pakai_ai, false);
  assert.match(kirim.at(-1).message, /^Halo kak Eko 👋 Aku Sari dari Resep Jualan/);
  assert.ok(!/link-palsu/.test(kirim.at(-1).message));
});

test('nomor yang sudah punya percakapan / order dilewati, tidak disapa', async () => {
  const { kirim, adsy } = await siap();
  await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6285711112222', message: 'halo', msg_id: 'lm2' });
  const sebelum = kirim.length;
  const r = await post(dashboard, { action: 'lead-manual', product_id: P1, nama: 'Budi', nomor: '085711112222' }, adsy);
  assert.deepStrictEqual([r.ok, r.lewati, r.alasan], [false, true, 'sudah punya percakapan']);
  assert.strictEqual(kirim.length, sebelum);
});

test('validasi + gateway mati: tidak ada customer yang dibuat, bisa dicoba lagi', async () => {
  const { db, adsy, setVPS } = await siap();
  assert.match((await post(dashboard, { action: 'lead-manual', product_id: P1, nama: 'X', nomor: '123' }, adsy)).error, /Nomor WA tidak valid/);
  assert.match((await post(dashboard, { action: 'lead-manual', product_id: P1, paket: 'Z', nama: 'X', nomor: '081211112222' }, adsy)).error, /Paket tidak ditemukan/);
  assert.match((await post(dashboard, { action: 'lead-manual', nama: 'X', nomor: '081211112222' }, adsy)).error, /Pilih produk/);
  {
    setVPS(true);
    const r = await post(dashboard, { action: 'lead-manual', product_id: P1, nama: 'X', nomor: '081211112222' }, adsy);
    assert.match(r.error, /Gagal kirim WA/);
    assert.ok(!db.customers.some(c => c.wa_number === '6281211112222'));
  }
});

test('isi pesan: nama depan, produk, paket, cs; nama kosong tetap rapi', () => {
  assert.strictEqual(isiPesan('Halo kak {nama}, {produk} {paket} — {cs}', { nama: 'Rina Wati', produk: 'Resep', paket: 'Paket 5', cs: 'Sari' }), 'Halo kak Rina, Resep Paket 5 — Sari');
  assert.strictEqual(isiPesan('Halo kak {nama} 👋 Aku {cs}', { nama: '', cs: 'Sari' }), 'Halo kak 👋 Aku Sari');
});
