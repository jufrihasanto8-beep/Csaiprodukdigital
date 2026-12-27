// Tes akun, workspace, pemisahan data, aktivasi superadmin dan tim (database/VPS/AI palsu)
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, WS_ADSY, P1 } = require('./_palsu');

const akun = require('../api/akun');
const superadmin = require('../api/superadmin');
const products = require('../api/products');
const qc = require('../api/qc');
const orders = require('../api/orders');
const webhook = require('../api/webhook');
const orderMasuk = require('../api/order-masuk');
const followup = require('../api/followup');
const A = require('../api/_lib/auth');

const post = (h, body, cookie, extra = {}) => panggil(h, { body, cookie, ...extra });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });

async function setupAdsy() {
  const r = await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return r.cookie;
}

async function daftar(email = 'bunda@resep.test', bisnis = 'Dapur Bunda') {
  const r = await post(akun, { action: 'daftar', nama_bisnis: bisnis, nama: 'Bunda', email, password: 'password-bunda' });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return r;
}

test('password di-hash scrypt dan dicek dengan benar', () => {
  const h = A.hashPassword('rahasia-123');
  assert.match(h, /^scrypt\$/);
  assert.ok(!h.includes('rahasia-123'));
  assert.ok(A.cekPassword('rahasia-123', h));
  assert.ok(!A.cekPassword('rahasia-124', h));
  assert.ok(!A.cekPassword('x', 'rusak'));
});

test('daftar → workspace pending + owner + login; password salah ditolak; akun dikunci setelah 5x salah', async () => {
  const { db } = dbPalsu();
  const r = await daftar();
  assert.strictEqual(r.workspace.status, 'pending');
  assert.strictEqual(r.role, 'owner');
  assert.match(r.cookie, /^bd_sesi=/);
  assert.ok(!JSON.stringify(db.users).includes('password-bunda'), 'password tidak disimpan polos');
  assert.ok(!db.sessions.some(s => r.cookie.includes(s.token_hash)), 'token sesi tidak disimpan polos');

  assert.strictEqual((await post(akun, { action: 'daftar', nama_bisnis: 'X', nama: 'Y', email: 'BUNDA@resep.test', password: 'password-lain' })).code, 409, 'email sama (beda huruf besar) ditolak');
  assert.strictEqual((await post(akun, { action: 'daftar', nama_bisnis: 'X', nama: 'Y', email: 'z@z.test', password: 'pendek' })).code, 400);

  const me = await get(akun, { aksi: 'me' }, r.cookie);
  assert.strictEqual(me.login, true);
  assert.strictEqual(me.workspace.nama, 'Dapur Bunda');
  assert.strictEqual(me.user.password_hash, undefined, 'hash tidak dikirim ke browser');

  assert.strictEqual((await post(akun, { action: 'login', email: 'bunda@resep.test', password: 'salah-salah' })).code, 401);
  assert.strictEqual((await post(akun, { action: 'login', email: 'tidakada@x.test', password: 'salah-salah' })).code, 401);
  const ok = await post(akun, { action: 'login', email: ' Bunda@Resep.test ', password: 'password-bunda' });
  assert.strictEqual(ok.ok, true);

  for (let i = 0; i < 5; i++) await post(akun, { action: 'login', email: 'bunda@resep.test', password: 'salah-salah' });
  assert.strictEqual((await post(akun, { action: 'login', email: 'bunda@resep.test', password: 'password-bunda' })).code, 429, 'terkunci walau password benar');

  await post(akun, { action: 'logout' }, ok.cookie);
  assert.strictEqual((await get(akun, { aksi: 'me' }, ok.cookie)).login, false, 'logout menghapus sesi');
});

test('setup superadmin hanya dengan ADMIN_PASSWORD dan hanya sekali', async () => {
  const { db } = dbPalsu();
  assert.strictEqual((await post(akun, { action: 'setup', admin_password: 'salah', nama: 'A', email: 'a@a.test', password: 'rahasia-123' })).code, 401);
  const c = await setupAdsy();
  assert.strictEqual(db.users[0].is_superadmin, true);
  assert.strictEqual(db.workspace_members[0].workspace_id, WS_ADSY);
  assert.strictEqual((await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'B', email: 'b@b.test', password: 'rahasia-123' })).code, 409);
  const me = await get(akun, { aksi: 'me' }, c);
  assert.strictEqual(me.user.is_superadmin, true);
});

test('data terpisah per workspace: produk, QC dan pesanan workspace lain tidak terlihat dan tidak bisa diubah', async () => {
  const { db } = dbPalsu();
  const adsy = await setupAdsy();
  await post(orderMasuk, { order_id: 'OA-1', kode_produk: 'RSJ', paket: 'A', nama: 'Rina', wa: '081211112222', total: 99000 }, null, { headers: { 'x-orderadsy-secret': 'rahasia-order' } });
  assert.strictEqual(db.orders[0].workspace_id, WS_ADSY);

  const daftarB = await daftar();
  const bunda = daftarB.cookie;
  await post(superadmin, { action: 'status', workspace_id: daftarB.workspace.id, status: 'aktif' }, adsy);
  assert.deepStrictEqual(await get(products, {}, bunda).then(r => Object.keys(r).filter(k => /^\d+$/.test(k)).length), 0, 'produk ADSY tidak terlihat');
  const qcB = await get(qc, { status: 'all' }, bunda);
  assert.strictEqual(Object.keys(qcB).filter(k => /^\d+$/.test(k)).length, 0, 'order ADSY tidak terlihat di QC');
  const psB = await get(orders, {}, bunda);
  assert.strictEqual(psB.orders.length, 0);

  // ubah / hapus produk ADSY dari workspace lain → tidak kena
  const ubah = await post(products, { action: 'simpan', product: { id: P1, nama: 'DIBAJAK' } }, bunda);
  assert.strictEqual(ubah.code, 404);
  await post(products, { action: 'hapus', id: P1 }, bunda);
  assert.strictEqual(db.products.find(p => p.id === P1).nama, 'Resep Jualan');

  // workspace Bunda bikin produk dengan kode yang sama dengan ADSY → boleh (unik per workspace)
  const baru = await post(products, { action: 'simpan', product: { nama: 'Resep Kue', kode_orderadsy: 'RSJ', wa_session_id: 'sess1' } }, bunda);
  assert.strictEqual(baru.ok, true, JSON.stringify(baru));
  const pb = db.products.find(p => p.nama === 'Resep Kue');
  assert.notStrictEqual(pb.workspace_id, WS_ADSY);
  assert.strictEqual(pb.wa_session_id, undefined, 'owner biasa tidak bisa memasang WA session (punya ADSY pula)');

  // ADSY tetap lihat datanya sendiri saja
  const pa = await get(products, {}, adsy);
  const list = Object.keys(pa).filter(k => /^\d+$/.test(k)).map(k => pa[k]);
  assert.deepStrictEqual(list.map(p => p.nama), ['Resep Jualan']);

  // ACC order ADSY dari workspace lain → 409 (order tidak ada di workspace ini)
  assert.strictEqual((await post(qc, { action: 'approve', id: db.orders[0].id }, bunda)).code, 409);
  assert.strictEqual(db.orders[0].qc_status, 'pending');
  assert.strictEqual((await post(orders, { action: 'kirim-ulang', id: db.orders[0].id }, bunda)).code, 404);
});

test('workspace pending dikunci: cuma bisa me / logout / ganti password, semua API workspace 403 sampai di-ACC', async () => {
  dbPalsu();
  const adsy = await setupAdsy();
  const b = await daftar();
  const me = await get(akun, { aksi: 'me' }, b.cookie);
  assert.strictEqual(me.login, true);
  assert.strictEqual(me.workspace.status, 'pending');
  const dashboard = require('../api/dashboard');
  const cek = [
    get(products, {}, b.cookie), post(products, { action: 'simpan', product: { nama: 'X' } }, b.cookie),
    get(qc, { status: 'all' }, b.cookie), get(orders, {}, b.cookie),
    get(dashboard, { aksi: 'inbox' }, b.cookie), get(dashboard, { aksi: 'stats' }, b.cookie),
    get(akun, { aksi: 'tim' }, b.cookie), post(akun, { action: 'secret-order' }, b.cookie),
    post(akun, { action: 'tim-tambah', nama: 'X', email: 'x@x.test', password: 'password-x' }, b.cookie),
  ];
  for (const r of await Promise.all(cek)) {
    assert.strictEqual(r.code, 403, JSON.stringify(r));
    assert.strictEqual(r.kode, 'workspace_tidak_aktif');
    assert.strictEqual(r.status, 'pending');
  }
  assert.strictEqual((await post(akun, { action: 'ganti-password', lama: 'password-bunda', baru: 'password-baru-1' }, b.cookie)).ok, true, 'ganti password tetap boleh');
  // superadmin tidak terkunci; setelah di-ACC owner bisa masuk
  assert.ok(Array.isArray(Object.values(await get(superadmin, {}, adsy))));
  await post(superadmin, { action: 'status', workspace_id: b.workspace.id, status: 'aktif' }, adsy);
  assert.strictEqual((await get(products, {}, b.cookie)).code, 200);
  assert.strictEqual((await post(akun, { action: 'logout' }, b.cookie)).ok, true);
});

test('workspace pending: bot diam; superadmin aktifkan + pasang nomor → bot jalan; suspend → diam lagi', async () => {
  const { db, kirim, aiPrompt } = dbPalsu();
  const adsy = await setupAdsy();
  const bunda = await daftar();
  const wsB = bunda.workspace.id;
  // selama pending owner terkunci; superadmin aktifkan dulu supaya owner bisa isi produk
  assert.strictEqual((await post(superadmin, { action: 'status', workspace_id: wsB, status: 'aktif' }, adsy)).ok, true);

  const simpan = await post(products, { action: 'simpan', product: { nama: 'Resep Kue', kode_orderadsy: 'KUE', link_order: 'https://order.test/kue',
    paket: [{ kode: 'A', nama: 'Paket Kue', harga: 50000, link: 'https://drive.google.com/kue' }] } }, bunda.cookie);
  const pid = simpan.product.id;
  const sec = await post(akun, { action: 'secret-order' }, bunda.cookie);
  assert.match(sec.secret, /^bdo_/);

  // bukan superadmin tidak bisa buka API superadmin
  assert.strictEqual((await get(superadmin, {}, bunda.cookie)).code, 403);
  assert.strictEqual((await post(superadmin, { action: 'status', workspace_id: wsB, status: 'aktif' }, bunda.cookie)).code, 403);

  // superadmin pasang nomor WA
  const s = await post(superadmin, { action: 'set-session', product_id: pid, wa_session_id: 'sess-bunda' }, adsy);
  assert.strictEqual(s.ok, true, JSON.stringify(s));
  assert.strictEqual((await post(superadmin, { action: 'set-session', product_id: pid, wa_session_id: 'sess1' }, adsy)).code, 409, 'session ADSY tidak bisa dipakai 2x');

  // dikembalikan ke pending → bot diam, order masuk ditolak
  await post(superadmin, { action: 'status', workspace_id: wsB, status: 'pending' }, adsy);
  const chat = { secret: 's', session_id: 'sess-bunda', wa_number: '0811999888', push_name: 'Tia', message: 'halo' };
  let r = await panggil(webhook, { body: { ...chat, msg_id: 'w1' } });
  assert.strictEqual(r.reason, 'workspace_tidak_aktif');
  assert.strictEqual(kirim.length, 0);
  assert.strictEqual(aiPrompt.length, 0, 'AI tidak dipanggil');
  const ord = { order_id: 'K-1', kode_produk: 'KUE', paket: 'A', nama: 'Tia', wa: '0811999888', total: 50000 };
  assert.strictEqual((await panggil(orderMasuk, { body: ord, headers: { 'x-orderadsy-secret': sec.secret } })).code, 403);

  const daftarWs = await get(superadmin, {}, adsy);
  const rowB = Object.values(daftarWs).find(w => w && w.id === wsB);
  assert.strictEqual(rowB.status, 'pending');
  assert.strictEqual(rowB.owner.email, 'bunda@resep.test');
  assert.strictEqual((await post(superadmin, { action: 'status', workspace_id: WS_ADSY, status: 'suspend' }, adsy)).code, 400, 'ADSY tidak bisa disuspend');
  assert.strictEqual((await post(superadmin, { action: 'status', workspace_id: wsB, status: 'aktif' }, adsy)).ok, true);

  // owner lupa password → superadmin bikin password sementara, sesi lama owner keluar
  const rst = await post(superadmin, { action: 'reset-password', workspace_id: wsB }, adsy);
  assert.ok(rst.password_sementara, JSON.stringify(rst));
  assert.strictEqual((await get(akun, { aksi: 'me' }, bunda.cookie)).login, false);
  bunda.cookie = (await post(akun, { action: 'login', email: 'bunda@resep.test', password: rst.password_sementara })).cookie;
  assert.ok(bunda.cookie);
  assert.strictEqual((await post(superadmin, { action: 'reset-password', workspace_id: WS_ADSY }, adsy)).code, 400, 'bukan untuk akun sendiri');

  r = await panggil(webhook, { body: { ...chat, msg_id: 'w2' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(kirim[0].session_id, 'sess-bunda');
  assert.strictEqual(db.customers[0].workspace_id, wsB);
  assert.strictEqual(db.conversations[0].workspace_id, wsB);

  // order dengan secret workspace → masuk workspace Bunda, bukan ADSY
  r = await panggil(orderMasuk, { body: ord, headers: { 'x-orderadsy-secret': sec.secret } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const o = db.orders.find(x => x.orderadsy_id === 'K-1');
  assert.strictEqual(o.workspace_id, wsB);
  assert.strictEqual(db.customers.length, 1, 'customer yang sama dipakai lagi di workspace yang sama');
  // order_id sama di ADSY tidak bentrok
  r = await panggil(orderMasuk, { body: { ...ord, kode_produk: 'RSJ', paket: 'A', total: 99000 }, headers: { 'x-orderadsy-secret': 'rahasia-order' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.duplikat, undefined);
  assert.strictEqual(db.customers.filter(c => c.wa_number === '62811999888').length, 2, 'nomor sama di 2 workspace = 2 customer');

  // secret lama mati setelah dibuat ulang
  const sec2 = await post(akun, { action: 'secret-order' }, bunda.cookie);
  assert.strictEqual((await panggil(orderMasuk, { body: { ...ord, order_id: 'K-2' }, headers: { 'x-orderadsy-secret': sec.secret } })).code, 401);
  assert.strictEqual((await panggil(orderMasuk, { body: { ...ord, order_id: 'K-2' }, headers: { 'x-orderadsy-secret': sec2.secret } })).ok, true);

  // suspend → bot diam, ACC ditolak, cron tidak kirim, dashboard terkunci
  await post(superadmin, { action: 'status', workspace_id: wsB, status: 'suspend' }, adsy);
  const sblm = kirim.length;
  r = await panggil(webhook, { body: { ...chat, msg_id: 'w3' } });
  assert.strictEqual(r.reason, 'workspace_tidak_aktif');
  const tolak = await post(qc, { action: 'approve', id: o.id }, bunda.cookie);
  assert.strictEqual(tolak.code, 403);
  assert.strictEqual(tolak.status, 'suspend');
  o.qc_status = 'approved'; o.qc_at = new Date(Date.now() - 600000).toISOString();
  await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(kirim.length, sblm, 'tidak ada WA terkirim dari workspace suspend');
});

test('tim: owner tambah CS; CS bisa QC tapi tidak bisa ubah produk, tim atau secret', async () => {
  const { db, kirim } = dbPalsu();
  const adsy = await setupAdsy();
  const t = await post(akun, { action: 'tim-tambah', nama: 'Sari CS', email: 'sari@adsy.test', password: 'password-sari' }, adsy);
  assert.strictEqual(t.ok, true, JSON.stringify(t));
  const cs = (await post(akun, { action: 'login', email: 'sari@adsy.test', password: 'password-sari' })).cookie;
  const me = await get(akun, { aksi: 'me' }, cs);
  assert.strictEqual(me.role, 'cs');
  assert.strictEqual(me.workspace.id, WS_ADSY);

  assert.strictEqual((await post(products, { action: 'simpan', product: { id: P1, nama: 'X' } }, cs)).code, 403);
  assert.strictEqual((await post(products, { action: 'hapus', id: P1 }, cs)).code, 403);
  assert.strictEqual((await post(akun, { action: 'tim-tambah', nama: 'X', email: 'x@x.test', password: 'password-x' }, cs)).code, 403);
  assert.strictEqual((await post(akun, { action: 'secret-order' }, cs)).code, 403);
  assert.strictEqual((await get(akun, { aksi: 'tim' }, cs)).code, 403);
  assert.strictEqual((await get(superadmin, {}, cs)).code, 403);

  await panggil(orderMasuk, { body: { order_id: 'OA-9', kode_produk: 'RSJ', paket: 'B', nama: 'Dewi', wa: '081300004444', total: 179000 }, headers: { 'x-orderadsy-secret': 'rahasia-order' } });
  const r = await post(qc, { action: 'approve', id: db.orders[0].id }, cs);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(kirim.some(k => k.message.includes('https://drive.google.com/b')));

  const tim = await get(akun, { aksi: 'tim' }, adsy);
  const daftarTim = Object.keys(tim).filter(k => /^\d+$/.test(k)).map(k => tim[k]);
  assert.deepStrictEqual(daftarTim.map(m => m.role).sort(), ['cs', 'owner']);
  assert.ok(!JSON.stringify(daftarTim).includes('password_hash'));

  const owner = daftarTim.find(m => m.role === 'owner');
  assert.strictEqual((await post(akun, { action: 'tim-hapus', user_id: owner.id }, adsy)).code, 400, 'tidak bisa hapus diri sendiri');
  assert.strictEqual((await post(akun, { action: 'tim-hapus', user_id: t.user.id }, adsy)).ok, true);
  assert.strictEqual((await get(akun, { aksi: 'me' }, cs)).login, false, 'sesi CS yang dihapus ikut mati');
});

test('ganti password: password lama wajib benar, sesi lain keluar', async () => {
  dbPalsu();
  const c1 = await setupAdsy();
  const c2 = (await post(akun, { action: 'login', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  assert.strictEqual((await post(akun, { action: 'ganti-password', lama: 'salah', baru: 'baru-12345' }, c1)).code, 400);
  assert.strictEqual((await post(akun, { action: 'ganti-password', lama: 'rahasia-123', baru: 'baru-12345' }, c1)).ok, true);
  assert.strictEqual((await get(akun, { aksi: 'me' }, c1)).login, true, 'sesi yang dipakai tetap');
  assert.strictEqual((await get(akun, { aksi: 'me' }, c2)).login, false, 'sesi lain keluar');
  assert.strictEqual((await post(akun, { action: 'login', email: 'alam@adsy.test', password: 'baru-12345' })).ok, true);
});

test('simpan produk: banyak PDF dirapikan; data lama pdf tunggal jadi pdfs; batas 10 PDF paket & 3 PDF gratis', async () => {
  dbPalsu();
  const adsy = await setupAdsy();
  const pdfs = n => Array.from({ length: n }, (_, i) => ({ url: `https://x.co/${i}.pdf`, nama: i ? '' : ' Bab 1 ' }));
  let r = await post(products, { action: 'simpan', product: { id: P1, paket: [
    { kode: 'A', nama: 'Paket 5', harga: 99000, pdfs: [...pdfs(2), { url: '' }, { url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn_op-Q/view' }] },
    { kode: 'B', nama: 'Paket lama', harga: 1, pdf: 'https://x.co/lama.pdf' },
  ], ebook_gratis: { judul: 'G', link: '', pdf: 'https://x.co/g.pdf' } } }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.deepStrictEqual(r.product.paket[0].pdfs, [{ url: 'https://x.co/0.pdf', nama: 'Bab 1' }, { url: 'https://x.co/1.pdf', nama: '' }, { url: 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMn_op-Q', nama: '' }]);
  assert.deepStrictEqual(r.product.paket[1].pdfs, [{ url: 'https://x.co/lama.pdf', nama: '' }]);
  assert.strictEqual(r.product.paket[1].pdf, undefined);
  assert.deepStrictEqual(r.product.ebook_gratis, { judul: 'G', link: '', pdfs: [{ url: 'https://x.co/g.pdf', nama: '' }] });

  r = await post(products, { action: 'simpan', product: { id: P1, paket: [{ kode: 'A', nama: 'X', harga: 1, pdfs: pdfs(11) }] } }, adsy);
  assert.strictEqual(r.code, 400); assert.match(r.error, /maksimal 10 PDF/);
  r = await post(products, { action: 'simpan', product: { id: P1, ebook_gratis: { judul: 'G', pdfs: pdfs(4) } } }, adsy);
  assert.strictEqual(r.code, 400); assert.match(r.error, /maksimal 3 PDF/);
  r = await post(products, { action: 'simpan', product: { id: P1, paket: [{ kode: 'A', nama: 'X', harga: 1, pdfs: [{ url: 'http://x.co/a.pdf' }] }] } }, adsy);
  assert.strictEqual(r.code, 400); assert.match(r.error, /harus https/);
});
