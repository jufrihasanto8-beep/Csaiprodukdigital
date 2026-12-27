// Tes tombol Kirim Produk Digital manual (Percakapan / Pesanan)
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1, WS_ADSY } = require('./_palsu');

const akun = require('../api/akun');
const superadmin = require('../api/superadmin');
const dashboard = require('../api/dashboard');
const webhook = require('../api/webhook');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });
const PDF_B = 'https://contoh.test/paket-b-1.pdf';

async function siap() {
  const palsu = dbPalsu();
  palsu.db.products[0].paket[1].pdfs = [{ url: PDF_B, nama: 'Resep B 1' }, { url: 'https://contoh.test/paket-b-2.pdf', nama: '' }];
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6285711112222', message: 'halo', msg_id: 'm1' });
  return { ...palsu, adsy, conv: palsu.db.conversations[0] };
}

test('katalog: semua paket & ebook gratis dengan link / PDF, tanpa url ke browser', async () => {
  const { adsy } = await siap();
  const k = await get(dashboard, { aksi: 'katalog-kirim' }, adsy);
  const p = k.produk[0];
  assert.strictEqual(p.id, P1);
  assert.deepStrictEqual(p.grup.map(g => g.judul), ['Paket 5', 'Paket 10', '🎁 Sambal']);
  assert.deepStrictEqual(p.grup[1].isi.map(i => i.kunci), [`${P1}|paket|B|link`, `${P1}|paket|B|pdf|0`, `${P1}|paket|B|pdf|1`]);
  assert.ok(!JSON.stringify(k).includes('drive.google.com'), 'url tidak dikirim ke browser');
});

test('kirim manual: link jadi teks, PDF jadi dokumen, berurutan, tercatat di percakapan', async () => {
  const { db, kirim, adsy, conv } = await siap();
  const sebelum = kirim.length;
  const r = await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [`${P1}|paket|A|link`, `${P1}|paket|B|pdf|0`, `${P1}|gratis||link`] }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.terkirim.length, 3);
  const baru = kirim.slice(sebelum);
  assert.match(baru[0].message, /Paket 5[\s\S]*https:\/\/drive\.google\.com\/a/);
  assert.deepStrictEqual([baru[1].document_url, baru[1].file_name, baru[1].caption], [PDF_B, 'Resep B 1.pdf', '📘 Paket 10 (1/2)']);
  assert.match(baru[2].message, /Sambal[\s\S]*drive\.google\.com\/gratis/);
  assert.ok(baru.every(k => k.session_id === 'sess1' && k.wa_number === '6285711112222'));
  assert.ok(baru.every(k => !k.is_outbound), 'customer sudah chat → bukan outbound');
  const log = db.conv_messages.filter(m => m.conversation_id === conv.id && m.role === 'cs');
  assert.strictEqual(log.length, 3);
  assert.ok(db.conv_messages.some(m => m.role === 'sistem' && /Kirim manual oleh Alam: 3 terkirim/.test(m.isi)));
  assert.strictEqual(db.orders.length, 0, 'kirim manual tidak membuat order / closing');
});

test('customer belum pernah chat: cuma pesan pertama yang outbound', async () => {
  const { db, kirim, adsy } = await siap();
  db.customers.push({ id: 'dddddddd-0000-4000-8000-000000000001', workspace_id: WS_ADSY, wa_number: '6281299998888', nama: 'Rina' });
  db.conversations.push({ id: 'eeeeeeee-0000-4000-8000-000000000001', workspace_id: WS_ADSY, customer_id: 'dddddddd-0000-4000-8000-000000000001', product_id: P1, sumber: 'form', status: 'baru', state: {} });
  const sebelum = kirim.length;
  await post(dashboard, { action: 'kirim-produk', conv_id: 'eeeeeeee-0000-4000-8000-000000000001', pilih: [`${P1}|paket|B|link`, `${P1}|paket|B|pdf|0`] }, adsy);
  assert.deepStrictEqual(kirim.slice(sebelum).map(k => k.is_outbound), [true, false]);
});

test('pilihan salah / kosong ditolak; gateway mati → 502 dan tetap bisa dicoba lagi', async () => {
  const { kirim, adsy, conv, setVPS } = await siap();
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [] }, adsy)).code, 400);
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [`${P1}|paket|Z|link`] }, adsy)).code, 400);
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: ['ngarang'] }, adsy)).code, 400);
  const sebelum = kirim.length;
  setVPS(true);
  const r = await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [`${P1}|paket|A|link`] }, adsy);
  assert.strictEqual(r.code, 502);
  assert.strictEqual(r.gagal[0].kunci, `${P1}|paket|A|link`);
  assert.strictEqual(kirim.length, sebelum);
  setVPS(false);
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [`${P1}|paket|A|link`] }, adsy)).ok, true);
});

test('CS boleh kirim; workspace lain tidak bisa pakai percakapan atau produk ADSY', async () => {
  const { db, adsy, conv } = await siap();
  await post(akun, { action: 'tim-tambah', nama: 'Sari', email: 'sari@adsy.test', password: 'password-sari' }, adsy);
  const cs = (await post(akun, { action: 'login', email: 'sari@adsy.test', password: 'password-sari' })).cookie;
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [`${P1}|paket|A|link`] }, cs)).ok, true);

  const b = await post(akun, { action: 'daftar', nama_bisnis: 'Dapur Bunda', nama: 'Bunda', email: 'bunda@resep.test', password: 'password-bunda' });
  await post(superadmin, { action: 'status', workspace_id: b.workspace.id, status: 'aktif' }, adsy);
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: conv.id, pilih: [`${P1}|paket|A|link`] }, b.cookie)).code, 404);
  const k = await get(dashboard, { aksi: 'katalog-kirim' }, b.cookie);
  assert.strictEqual(k.produk.length, 0);
  // percakapan workspace lain tidak bisa mengirim produk ADSY
  db.customers.push({ id: 'dddddddd-0000-4000-8000-000000000002', workspace_id: b.workspace.id, wa_number: '6281200000000', nama: 'X' });
  db.products.push({ id: 'ffffffff-0000-4000-8000-000000000001', workspace_id: b.workspace.id, nama: 'B', aktif: true, wa_session_id: 'sess-b', paket: [] });
  db.conversations.push({ id: 'eeeeeeee-0000-4000-8000-000000000002', workspace_id: b.workspace.id, customer_id: 'dddddddd-0000-4000-8000-000000000002', product_id: 'ffffffff-0000-4000-8000-000000000001', state: {} });
  assert.strictEqual((await post(dashboard, { action: 'kirim-produk', conv_id: 'eeeeeeee-0000-4000-8000-000000000002', pilih: [`${P1}|paket|A|link`] }, b.cookie)).code, 400);
});
