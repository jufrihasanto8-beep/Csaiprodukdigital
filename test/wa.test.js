// Tes nomor WA: sesi dibuat server, scan sekali dipakai banyak produk, workspace lain & CS tidak bisa ubah
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1, WS_ADSY } = require('./_palsu');

const akun = require('../api/akun');
const superadmin = require('../api/superadmin');
const products = require('../api/products');
const wa = require('../api/wa');
const webhook = require('../api/webhook');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });
const P2 = 'aaaaaaaa-0000-4000-8000-000000000012';

async function setupAdsy() {
  const r = await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return r.cookie;
}

test('owner: tambah nomor → QR → tersambung → pasang ke 2 produk tanpa scan → putus; secret tidak ke browser', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  db.products[0].wa_session_id = null;
  db.products.push({ id: P2, workspace_id: WS_ADSY, nama: 'Resep Kue', aktif: true, paket: [] });
  const asliSecret = process.env.WEBHOOK_SECRET;
  process.env.WEBHOOK_SECRET = 'secret-gateway-unik-xyz';
  try {
    const awal = await get(wa, { aksi: 'status' }, adsy);
    assert.strictEqual(awal.gateway_siap, true);
    assert.strictEqual(awal.bisa_ubah, true);
    assert.deepStrictEqual(awal.nomor, []);
    assert.strictEqual(awal.produk.length, 2);

    const t = await post(wa, { action: 'tambah', label: 'CS Ebook' }, adsy);
    assert.strictEqual(t.ok, true, JSON.stringify(t));
    const n = db.wa_nomor[0];
    assert.strictEqual(n.workspace_id, WS_ADSY);
    assert.match(n.session_id, /^pd_[0-9a-f]{18}$/, 'session id dibuat server');
    assert.ok(n.qr_mulai, 'jam mulai QR dicatat');
    const start = gateway.log.find(l => l.path === '/session/start');
    assert.strictEqual(start.body.session_id, n.session_id);

    const q = await get(wa, { aksi: 'qr', nomor_id: n.id }, adsy);
    assert.strictEqual(q.status, 'qr_ready');
    assert.match(q.qr, /^data:image\/png;base64,/);
    assert.ok(gateway.log.filter(l => l.method === 'GET').every(l => !l.query.includes('secret')), 'secret GET lewat header, bukan URL');

    // HP scan → tersambung, nomor dicatat, tanda QR dilepas
    gateway.sesi[n.session_id] = { status: 'connected', waNumber: '6281234567890' };
    const st = await get(wa, { aksi: 'status' }, adsy);
    assert.deepStrictEqual([st.nomor[0].status, st.nomor[0].nomor], ['connected', '6281234567890']);
    assert.strictEqual(n.nomor, '6281234567890');
    assert.strictEqual(n.qr_mulai, null);
    assert.strictEqual((await post(wa, { action: 'mulai', nomor_id: n.id }, adsy)).code, 409);
    for (const r of [awal, t, q, st]) {
      assert.ok(!JSON.stringify(r).includes('secret-gateway-unik-xyz'));
      assert.ok(!JSON.stringify(r).includes(n.session_id), 'session id tidak dikirim ke browser');
    }

    // Satu nomor untuk dua produk, tanpa scan lagi
    assert.strictEqual((await post(wa, { action: 'pasang', product_id: P1, nomor_id: n.id }, adsy)).ok, true);
    assert.strictEqual((await post(wa, { action: 'pasang', product_id: P2, nomor_id: n.id }, adsy)).ok, true);
    assert.deepStrictEqual(db.products.map(p => p.wa_session_id), [n.session_id, n.session_id]);
    assert.strictEqual(gateway.log.filter(l => l.path === '/session/start').length, 1, 'cuma sekali scan');
    const st2 = await get(wa, { aksi: 'status' }, adsy);
    assert.deepStrictEqual(st2.nomor[0].produk.map(p => p.nama), ['Resep Jualan', 'Resep Kue']);
    assert.deepStrictEqual(st2.produk.map(p => p.nomor_id), [n.id, n.id]);

    // Putus: sesi berhenti di gateway, nomor & produk tetap tercatat (bisa scan ulang)
    const p = await post(wa, { action: 'putus', nomor_id: n.id }, adsy);
    assert.strictEqual(p.ok, true);
    assert.strictEqual(gateway.sesi[n.session_id], undefined);
    assert.strictEqual(gateway.log.find(l => l.path === '/session/stop').body.remove, true);
    assert.strictEqual(db.products[0].wa_nomor_id, n.id);
    assert.strictEqual((await post(wa, { action: 'mulai', nomor_id: n.id }, adsy)).ok, true, 'scan ulang nomor yang sama');

    // Hapus: produk ikut lepas
    assert.strictEqual((await post(wa, { action: 'hapus', nomor_id: n.id }, adsy)).ok, true);
    assert.strictEqual(db.wa_nomor.length, 0);
    assert.deepStrictEqual(db.products.map(p => [p.wa_session_id, p.wa_nomor_id]), [[null, null], [null, null]]);
  } finally { process.env.WEBHOOK_SECRET = asliSecret; }
});

test('batal QR: nomor baru tanpa produk dihapus, nomor yang dipakai produk tetap', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  const t = await post(wa, { action: 'tambah', label: 'Baru' }, adsy);
  await post(wa, { action: 'batal', nomor_id: t.nomor_id }, adsy);
  assert.strictEqual(db.wa_nomor.length, 0);
  assert.deepStrictEqual(gateway.sesi, {});

  const t2 = await post(wa, { action: 'tambah', label: 'Dipakai' }, adsy);
  await post(wa, { action: 'pasang', product_id: P1, nomor_id: t2.nomor_id }, adsy);
  await post(wa, { action: 'batal', nomor_id: t2.nomor_id }, adsy);
  assert.strictEqual(db.wa_nomor.length, 1);
  assert.strictEqual(db.wa_nomor[0].qr_mulai, null);
  assert.strictEqual(db.products[0].wa_nomor_id, t2.nomor_id);
});

test('putus gagal di gateway → error, nomor tetap', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  const t = await post(wa, { action: 'tambah' }, adsy);
  gateway.sesi[db.wa_nomor[0].session_id] = { status: 'connected', waNumber: '628111' };
  gateway.mati = true;
  assert.strictEqual((await post(wa, { action: 'hapus', nomor_id: t.nomor_id }, adsy)).code, 502);
  assert.strictEqual(db.wa_nomor.length, 1);
});

test('workspace lain dan CS tidak bisa menyentuh nomor WA ADSY', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  const t = await post(wa, { action: 'tambah', label: 'ADSY' }, adsy);
  const n = db.wa_nomor[0];
  gateway.sesi[n.session_id] = { status: 'connected', waNumber: '628111' };

  const b = await post(akun, { action: 'daftar', nama_bisnis: 'Dapur Bunda', nama: 'Bunda', email: 'bunda@resep.test', password: 'password-bunda' });
  await post(superadmin, { action: 'status', workspace_id: b.workspace.id, status: 'aktif' }, adsy);
  const lain = await get(wa, { aksi: 'status' }, b.cookie);
  assert.strictEqual(lain.nomor.length, 0, 'nomor ADSY tidak terlihat');
  for (const action of ['putus', 'mulai', 'hapus', 'batal']) assert.strictEqual((await post(wa, { action, nomor_id: t.nomor_id }, b.cookie)).code, 404, action);
  assert.strictEqual((await get(wa, { aksi: 'qr', nomor_id: t.nomor_id }, b.cookie)).code, 404);
  assert.strictEqual((await post(wa, { action: 'pasang', product_id: P1, nomor_id: t.nomor_id }, b.cookie)).code, 404);
  // produk workspace lain tidak bisa memakai nomor ADSY, lewat wa atau products
  const pb = await post(products, { action: 'simpan', product: { nama: 'Resep B', wa_session_id: n.session_id } }, b.cookie);
  assert.strictEqual(pb.product.wa_session_id ?? null, null);
  assert.strictEqual((await post(wa, { action: 'pasang', product_id: pb.product.id, nomor_id: t.nomor_id }, b.cookie)).code, 404);
  const pc = await post(products, { action: 'simpan', product: { id: pb.product.id, wa_nomor_id: t.nomor_id } }, b.cookie);
  assert.strictEqual(pc.code, 400);
  assert.ok(gateway.sesi[n.session_id], 'sesi ADSY tetap jalan');

  await post(akun, { action: 'tim-tambah', nama: 'Sari', email: 'sari@adsy.test', password: 'password-sari' }, adsy);
  const cs = (await post(akun, { action: 'login', email: 'sari@adsy.test', password: 'password-sari' })).cookie;
  const lihat = await get(wa, { aksi: 'status' }, cs);
  assert.strictEqual(lihat.bisa_ubah, false);
  assert.strictEqual(lihat.nomor[0].status, 'connected');
  for (const action of ['putus', 'tambah', 'hapus']) assert.strictEqual((await post(wa, { action, nomor_id: t.nomor_id }, cs)).code, 403, action);
  assert.strictEqual((await post(wa, { action: 'pasang', product_id: P1, nomor_id: null }, cs)).code, 403);
  assert.strictEqual((await get(wa, { aksi: 'qr', nomor_id: t.nomor_id }, cs)).code, 403);

  // workspace pending dikunci (PR #4)
  const c = await post(akun, { action: 'daftar', nama_bisnis: 'Pending', nama: 'P', email: 'p@p.test', password: 'password-ppp' });
  assert.strictEqual((await get(wa, { aksi: 'status' }, c.cookie)).code, 403);
});

test('BAILEYS_URL kosong → status tetap tampil, tambah nomor ditolak dengan pesan jelas', async () => {
  const { db } = dbPalsu();
  const adsy = await setupAdsy();
  const asli = process.env.BAILEYS_URL;
  delete process.env.BAILEYS_URL;
  try {
    const st = await get(wa, { aksi: 'status' }, adsy);
    assert.strictEqual(st.gateway_siap, false);
    const m = await post(wa, { action: 'tambah' }, adsy);
    assert.strictEqual(m.code, 502);
    assert.match(m.error, /BAILEYS_URL/);
    assert.strictEqual(db.wa_nomor.length, 0, 'nomor gagal tidak disimpan');
  } finally { process.env.BAILEYS_URL = asli; }
});

test('QR yang ditinggal dimatikan cron; yang tersambung / masih baru / sedang menyambung tidak disentuh', async () => {
  const { db, gateway } = dbPalsu();
  const adsy = await setupAdsy();
  const followup = require('../api/followup');

  await post(wa, { action: 'tambah', label: 'Ditinggal' }, adsy);
  const n = db.wa_nomor[0];
  await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.ok(gateway.sesi[n.session_id], 'masih baru (< 10 menit) dibiarkan');

  const lama = new Date(Date.now() - 11 * 60000).toISOString();
  const tambah = (id, sesi, status) => {
    db.wa_nomor.push({ id, workspace_id: WS_ADSY, session_id: sesi, qr_mulai: lama, nomor: null });
    gateway.sesi[sesi] = { status, waNumber: status === 'connected' ? '628999' : null };
  };
  tambah('bbbbbbbb-0000-4000-8000-0000000000a1', 'pd_tersambung', 'connected');
  tambah('bbbbbbbb-0000-4000-8000-0000000000a2', 'pd_menyambung', 'reconnecting');
  n.qr_mulai = lama;

  const r = await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(gateway.sesi[n.session_id], undefined, 'QR basi dimatikan di gateway');
  assert.ok(!db.wa_nomor.find(x => x.id === n.id), 'nomor baru tanpa produk dihapus');
  const a1 = db.wa_nomor.find(x => x.session_id === 'pd_tersambung');
  const a2 = db.wa_nomor.find(x => x.session_id === 'pd_menyambung');
  assert.ok(gateway.sesi.pd_tersambung);
  assert.strictEqual(a1.qr_mulai, null, 'yang sudah tersambung cuma dilepas tandanya');
  assert.strictEqual(a1.nomor, '628999');
  assert.ok(gateway.sesi.pd_menyambung, 'yang sedang menyambung ulang tidak dimatikan');
  assert.strictEqual(a2.qr_mulai, lama);
});

test('produk lama dengan session langsung (sebelum tabel nomor) tetap jalan di webhook', async () => {
  const { db } = dbPalsu();
  const w = await post(webhook, { secret: 's', session_id: 'sess1', wa_number: '6285711112222', message: 'halo', msg_id: 'm1' });
  assert.notStrictEqual(w.ok, false, JSON.stringify(w));
  assert.strictEqual(db.conversations.at(-1).product_id, P1);
});
