// Tes tombol Closing manual di Percakapan
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1, WS_ADSY } = require('./_palsu');

const akun = require('../api/akun');
const dashboard = require('../api/dashboard');
const webhook = require('../api/webhook');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });

async function siap() {
  const palsu = dbPalsu();
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6285711112222', message: 'halo', msg_id: 'm1' });
  return { ...palsu, adsy, conv: palsu.db.conversations[0] };
}

test('info closing: produk + paket dengan harga, belum ada bukti TF / order lunas', async () => {
  const { adsy, conv } = await siap();
  const r = await get(dashboard, { aksi: 'closing-info', id: conv.id }, adsy);
  assert.strictEqual(r.product_id, P1);
  assert.deepStrictEqual(r.produk[0].paket, [{ kode: 'A', nama: 'Paket 5', harga: 99000 }, { kode: 'B', nama: 'Paket 10', harga: 179000 }]);
  assert.deepStrictEqual([r.pending, r.lunas], [[], []]);
});

test('closing + kirim: order langsung lunas, customer & chat ditandai beli, link paket terkirim', async () => {
  const { db, kirim, adsy, conv } = await siap();
  const sebelum = kirim.length;
  const r = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'B', total: '', catatan: 'TF BCA', kirim: true }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(db.orders.length, 1);
  const o = db.orders[0];
  assert.deepStrictEqual([o.qc_status, o.paket_kode, o.paket_nama, o.total, o.conversation_id], ['approved', 'B', 'Paket 10', 179000, conv.id]);
  assert.match(o.qc_note, /Closing manual dari Percakapan oleh Alam · TF BCA/);
  assert.strictEqual(o.status_kirim, 'terkirim');
  assert.strictEqual(db.customers[0].total_order, 1);
  const st = db.conversations[0].state;
  assert.ok(st.order_terakhir_at, 'follow-up berhenti');
  assert.strictEqual(st.awaiting_qc, false);
  assert.ok(kirim.slice(sebelum).some(k => /drive\.google\.com\/b/.test(k.message || '')));
  assert.ok(db.conv_messages.some(m => m.role === 'sistem' && /Closing manual oleh Alam\] Resep Jualan · Paket 10/.test(m.isi)));
});

test('closing tanpa kirim: status "manual", tidak ada WA ke customer, nominal bisa diubah', async () => {
  const { db, kirim, adsy, conv } = await siap();
  const sebelum = kirim.filter(k => k.wa_number === '6285711112222').length;
  const r = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'A', total: 75000, kirim: false }, adsy);
  assert.strictEqual(r.kirim.status, 'tanpa_kirim');
  assert.deepStrictEqual([db.orders[0].status_kirim, db.orders[0].total], ['manual', 75000]);
  assert.strictEqual(kirim.filter(k => k.wa_number === '6285711112222').length, sebelum);
});

test('penjaga dobel: paket sama dalam 3 hari ditolak sampai "tetap closing"', async () => {
  const { db, adsy, conv } = await siap();
  await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'A', kirim: false }, adsy);
  const dobel = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'A', kirim: false }, adsy);
  assert.ok(dobel.dobel && /sudah closing Paket 5/.test(dobel.error), JSON.stringify(dobel));
  assert.strictEqual(db.orders.length, 1);
  const beda = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'B', kirim: false }, adsy);
  assert.strictEqual(beda.ok, true, 'paket lain boleh');
  const paksa = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'A', kirim: false, paksa: true }, adsy);
  assert.strictEqual(paksa.ok, true);
  assert.strictEqual(db.orders.length, 3);
  assert.strictEqual(db.customers[0].total_order, 3);
});

test('bukti TF pending: diingatkan, dan bisa langsung pakai order itu (tidak bikin order baru)', async () => {
  const { db, adsy, conv } = await siap();
  db.orders.push({ id: 'ffffffff-0000-4000-8000-000000000001', workspace_id: WS_ADSY, product_id: P1, customer_id: conv.customer_id, conversation_id: conv.id,
    jenis: 'berbayar', qc_status: 'pending', status_kirim: 'belum', kirim_coba: 0, total: 180000, paket_kode: null, paket_nama: null,
    bukti_path: 'x/y.jpg', product_nama: 'Resep Jualan', customer_phone: '6285711112222', created_at: new Date().toISOString() });
  const info = await get(dashboard, { aksi: 'closing-info', id: conv.id }, adsy);
  assert.strictEqual(info.pending.length, 1);
  assert.strictEqual(info.pending[0].ada_bukti, true);
  assert.ok(!('bukti_path' in info.pending[0]));
  const tolak = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'B', kirim: false }, adsy);
  assert.strictEqual(tolak.pending, true);
  const r = await post(dashboard, { action: 'closing', conv_id: conv.id, pakai_order: 'ffffffff-0000-4000-8000-000000000001', paket: 'B', total: '', kirim: false }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(db.orders.length, 1);
  assert.deepStrictEqual([db.orders[0].qc_status, db.orders[0].paket_nama, db.orders[0].total], ['approved', 'Paket 10', 180000]);
  const lagi = await post(dashboard, { action: 'closing', conv_id: conv.id, pakai_order: 'ffffffff-0000-4000-8000-000000000001', paket: 'B', kirim: false }, adsy);
  assert.match(lagi.error, /sudah diproses/);
});

test('validasi: paket kosong, produk nomor WA lain, nominal minus ditolak', async () => {
  const { db, adsy, conv } = await siap();
  db.products.push({ id: 'cccccccc-0000-4000-8000-000000000009', workspace_id: WS_ADSY, nama: 'Lain', aktif: true, wa_session_id: 'sess9', paket: [{ kode: 'X', nama: 'X', harga: 1 }] });
  assert.match((await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'Z' }, adsy)).error, /Pilih paket/);
  assert.match((await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: 'cccccccc-0000-4000-8000-000000000009', paket: 'X' }, adsy)).error, /nomor WA lain/);
  assert.match((await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'A', total: -5 }, adsy)).error, /Nominal/);
  const info = await get(dashboard, { aksi: 'closing-info', id: conv.id }, adsy);
  assert.deepStrictEqual(info.produk.map(p => p.nama), ['Resep Jualan'], 'produk nomor lain tidak ditawarkan');
  assert.strictEqual(db.orders.length, 0);
});
