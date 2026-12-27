// Tes Hubungkan WA: sesi dibuat server, QR lewat server, workspace lain tidak bisa sentuh, CS tidak bisa ubah
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1 } = require('./_palsu');

const akun = require('../api/akun');
const superadmin = require('../api/superadmin');
const products = require('../api/products');
const wa = require('../api/wa');
const webhook = require('../api/webhook');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });

async function setupAdsy() {
  const r = await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return r.cookie;
}

test('owner: hubungkan → QR → tersambung → putus; secret tidak pernah ke browser', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  db.products[0].wa_session_id = null;
  const asliSecret = process.env.WEBHOOK_SECRET;
  process.env.WEBHOOK_SECRET = 'secret-gateway-unik-xyz';
  try {

  const awal = await get(wa, { aksi: 'status' }, adsy);
  assert.strictEqual(awal.gateway_siap, true);
  assert.strictEqual(awal.bisa_ubah, true);
  assert.strictEqual(awal.produk[0].status, 'belum');

  const m = await post(wa, { action: 'mulai', product_id: P1 }, adsy);
  assert.strictEqual(m.ok, true, JSON.stringify(m));
  const sid = db.products[0].wa_session_id;
  assert.match(sid, /^pd_[0-9a-f]{18}$/, 'session id dibuat server');
  const start = gateway.log.find(l => l.path === '/session/start');
  assert.strictEqual(start.body.session_id, sid);
  assert.strictEqual(start.body.secret, process.env.WEBHOOK_SECRET);

  const q = await get(wa, { aksi: 'qr', product_id: P1 }, adsy);
  assert.strictEqual(q.status, 'qr_ready');
  assert.match(q.qr, /^data:image\/png;base64,/);
  assert.ok(gateway.log.filter(l => l.method === 'GET').every(l => !l.query.includes('secret')), 'secret GET lewat header, bukan URL');
  for (const r of [awal, m, q]) assert.ok(!JSON.stringify(r).includes('secret-gateway-unik-xyz'));

  // HP scan → tersambung; mulai lagi ditolak sampai diputus
  gateway.sesi[sid] = { status: 'connected', waNumber: '6281234567890' };
  const st = await get(wa, { aksi: 'status' }, adsy);
  assert.deepStrictEqual([st.produk[0].status, st.produk[0].nomor], ['connected', '6281234567890']);
  assert.strictEqual('wa_session_id' in st.produk[0], false);
  assert.strictEqual((await post(wa, { action: 'mulai', product_id: P1 }, adsy)).code, 409);

  // chat masuk ke sesi baru dirutekan ke produk ini
  const w = await post(webhook, { secret: 'secret-gateway-unik-xyz', session_id: sid, wa_number: '6285711112222', message: 'halo', msg_id: 'm1' });
  assert.notStrictEqual(w.ok, false, JSON.stringify(w));
  assert.strictEqual(db.conversations.at(-1).product_id, P1);

  const p = await post(wa, { action: 'putus', product_id: P1 }, adsy);
  assert.strictEqual(p.ok, true);
  assert.strictEqual(gateway.sesi[sid], undefined, 'sesi dihapus di gateway');
  assert.strictEqual(gateway.log.find(l => l.path === '/session/stop').body.remove, true);
  assert.strictEqual(db.products[0].wa_session_id, null, 'sesi dilepas dari produk');
  } finally { process.env.WEBHOOK_SECRET = asliSecret; }
});

test('putus gagal di gateway → sesi tetap di produk (tidak ada nomor yatim)', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  gateway.sesi.sess1 = { status: 'connected', waNumber: '628111' };
  gateway.mati = true;
  const r = await post(wa, { action: 'putus', product_id: P1 }, adsy);
  assert.strictEqual(r.code, 502);
  assert.strictEqual(db.products[0].wa_session_id, 'sess1');
});

test('workspace lain dan CS tidak bisa menyentuh sesi WA produk ADSY', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  gateway.sesi.sess1 = { status: 'connected', waNumber: '628111' };

  const b = await post(akun, { action: 'daftar', nama_bisnis: 'Dapur Bunda', nama: 'Bunda', email: 'bunda@resep.test', password: 'password-bunda' });
  await post(superadmin, { action: 'status', workspace_id: b.workspace.id, status: 'aktif' }, adsy);
  const lain = await get(wa, { aksi: 'status' }, b.cookie);
  assert.strictEqual(lain.produk.length, 0, 'produk ADSY tidak terlihat');
  assert.strictEqual((await post(wa, { action: 'putus', product_id: P1 }, b.cookie)).code, 404);
  assert.strictEqual((await post(wa, { action: 'mulai', product_id: P1 }, b.cookie)).code, 404);
  assert.strictEqual((await get(wa, { aksi: 'qr', product_id: P1 }, b.cookie)).code, 404);
  assert.ok(gateway.sesi.sess1, 'sesi ADSY tetap jalan');
  // owner biasa tetap tidak bisa mengisi wa_session_id manual
  const pb = await post(products, { action: 'simpan', product: { nama: 'Resep B', wa_session_id: 'sess1' } }, b.cookie);
  assert.strictEqual(pb.product.wa_session_id ?? null, null);

  await post(akun, { action: 'tim-tambah', nama: 'Sari', email: 'sari@adsy.test', password: 'password-sari' }, adsy);
  const cs = (await post(akun, { action: 'login', email: 'sari@adsy.test', password: 'password-sari' })).cookie;
  const lihat = await get(wa, { aksi: 'status' }, cs);
  assert.strictEqual(lihat.bisa_ubah, false);
  assert.strictEqual(lihat.produk[0].status, 'connected');
  assert.strictEqual((await post(wa, { action: 'putus', product_id: P1 }, cs)).code, 403);
  assert.strictEqual((await get(wa, { aksi: 'qr', product_id: P1 }, cs)).code, 403);
  assert.strictEqual(db.products[0].wa_session_id, 'sess1');

  // workspace pending dikunci (PR #4)
  const c = await post(akun, { action: 'daftar', nama_bisnis: 'Pending', nama: 'P', email: 'p@p.test', password: 'password-ppp' });
  assert.strictEqual((await get(wa, { aksi: 'status' }, c.cookie)).code, 403);
});

test('BAILEYS_URL kosong → status tetap tampil, hubungkan ditolak dengan pesan jelas', async () => {
  dbPalsu();
  const adsy = await setupAdsy();
  const asli = process.env.BAILEYS_URL;
  delete process.env.BAILEYS_URL;
  try {
    const st = await get(wa, { aksi: 'status' }, adsy);
    assert.strictEqual(st.gateway_siap, false);
    const m = await post(wa, { action: 'mulai', product_id: P1 }, adsy);
    assert.strictEqual(m.code, 502);
    assert.match(m.error, /BAILEYS_URL/);
  } finally { process.env.BAILEYS_URL = asli; }
});
