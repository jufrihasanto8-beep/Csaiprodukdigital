// Tes alur lengkap dengan database, VPS dan AI palsu (fetch diganti)
const test = require('node:test');
const assert = require('node:assert');

const { dbPalsu, panggil } = require('./_palsu');
const akun = require('../api/akun');

/* Superadmin pertama (owner workspace ADSY) lewat setup → cookie sesi */
async function loginAdsy() {
  const r = await panggil(akun, { body: { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' } });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  return r.cookie;
}

const webhook = require('../api/webhook');
const orderMasuk = require('../api/order-masuk');
const qc = require('../api/qc');
const orders = require('../api/orders');
const followup = require('../api/followup');
const WA = { secret: 's', session_id: 'sess1', wa_number: '0811222333', push_name: 'Rina' };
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
  const ADM = await loginAdsy();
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
  r = await panggil(qc, { body: { action: 'approve', id }, cookie: ADM });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.kirim.status, 'terkirim');
  const pesanLink = kirim[kirim.length - 1];
  assert.ok(pesanLink.message.includes('https://drive.google.com/b') && pesanLink.message.includes('Paket 10'));
  assert.strictEqual(pesanLink.is_outbound, false, 'customer sudah chat → bukan outbound');
  assert.strictEqual(db.conversations[0].state.awaiting_qc, false);
  assert.strictEqual(db.customers[0].total_order, 1);

  r = await panggil(qc, { body: { action: 'approve', id }, cookie: ADM });
  assert.strictEqual(r.code, 409);
  assert.strictEqual((await panggil(qc, { body: { action: 'approve', id }, cookie: 'bd_sesi=ngarang' })).code, 401);
  assert.strictEqual((await panggil(qc, { body: { action: 'approve', id } })).code, 401);
});

test('customer form belum pernah chat → link ACC dihitung outbound; VPS mati → dikirim ulang cron', async () => {
  const { db, kirim, setVPS } = dbPalsu();
  const ADM = await loginAdsy();
  await panggil(orderMasuk, { body: { order_id: 'OA-2', kode_produk: 'RSJ', paket: 'a', nama: 'Sri', wa: '081277778888', total: 90000 }, headers: OA });
  assert.match(db.orders[0].catatan, /beda dengan harga paket/);
  assert.match(db.orders[0].catatan, /Tanpa foto/);

  setVPS(true);
  let r = await panggil(qc, { body: { action: 'approve', id: db.orders[0].id }, cookie: ADM });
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
  const ADM = await loginAdsy();
  await panggil(orderMasuk, { body: { order_id: 'OA-3', kode_produk: 'RSJ', paket: 'A', nama: 'Tono', wa: '081200001111', total: 99000, bukti_url: 'https://x.test/b.jpg' }, headers: OA });
  const r = await panggil(qc, { body: { action: 'reject', id: db.orders[0].id, note: 'nominal kurang' }, cookie: ADM });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(db.orders[0].qc_status, 'rejected');
  assert.ok(kirim[0].message.includes('belum masuk') && kirim[0].message.includes('nominal kurang'));
  assert.ok(!kirim.some(k => k.message.includes('drive.google.com')));
  assert.strictEqual(db.conversations[0].state.awaiting_qc, false);
  assert.ok(db.conversations[0].state.ditolak_at);
  const d = await panggil(orders, { method: 'GET', query: {}, cookie: ADM });
  assert.strictEqual(d.ringkasan.berbayar, 0);
});

test('PDF: ACC kirim link lalu file PDF; PDF gagal → kirim ulang hanya PDF (link tidak dobel)', async () => {
  const { db, kirim, setDok } = dbPalsu();
  const ADM = await loginAdsy();
  db.products[0].paket[1].pdf = 'https://abc.supabase.co/storage/v1/object/public/ebook/paket10.pdf';
  await panggil(webhook, { body: { ...WA, wa_number: '6281311112222', msg_id: 'p1', message: 'halo' } });
  await panggil(orderMasuk, { body: { order_id: 'OA-P1', kode_produk: 'RSJ', paket: 'B', nama: 'Budi', wa: '081311112222', total: 179000 }, headers: OA });
  const o = db.orders.find(x => x.orderadsy_id === 'OA-P1');
  const awal = kirim.length;

  setDok(true);
  let r = await panggil(qc, { body: { action: 'approve', id: o.id }, cookie: ADM });
  assert.strictEqual(r.kirim.status, 'belum', JSON.stringify(r));
  assert.strictEqual(kirim.length - awal, 1, 'link sudah terkirim');
  assert.strictEqual(o.link, 'https://drive.google.com/b');

  setDok(false);
  r = await panggil(orders, { body: { action: 'kirim-ulang', id: o.id }, cookie: ADM });
  assert.strictEqual(r.status, 'terkirim', JSON.stringify(r));
  const baru = kirim.slice(awal);
  assert.strictEqual(baru.length, 2, 'kirim ulang hanya PDF');
  assert.ok(baru[0].message.includes('https://drive.google.com/b'));
  assert.strictEqual(baru[1].document_url, 'https://abc.supabase.co/storage/v1/object/public/ebook/paket10.pdf');
  assert.strictEqual(baru[1].file_name, 'Paket 10.pdf');
  assert.strictEqual(baru[1].mimetype, 'application/pdf');
  assert.strictEqual(baru[1].is_outbound, false);
});

test('PDF saja (tanpa link): ACC kirim PDF dengan keterangan; customer belum chat → outbound', async () => {
  const { db, kirim } = dbPalsu();
  const ADM = await loginAdsy();
  Object.assign(db.products[0].paket[0], { link: '', pdf: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn_op-Q/view' });
  await panggil(orderMasuk, { body: { order_id: 'OA-P2', kode_produk: 'RSJ', paket: 'A', nama: 'Sri Wahyuni', wa: '081277778888', total: 99000 }, headers: OA });
  const r = await panggil(qc, { body: { action: 'approve', id: db.orders[0].id }, cookie: ADM });
  assert.strictEqual(r.kirim.status, 'terkirim', JSON.stringify(r));
  assert.strictEqual(kirim.length, 1);
  assert.strictEqual(kirim[0].document_url, 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMn_op-Q');
  assert.match(kirim[0].caption, /Halo kak Sri/);
  assert.match(kirim[0].caption, /Paket 5/);
  assert.strictEqual(kirim[0].is_outbound, true);
  assert.ok(!('message' in kirim[0]) || !kirim[0].message);
});

test('ebook gratis PDF saja: lead CTWA dapat file PDF', async () => {
  const { db, kirim, setAI } = dbPalsu();
  db.products[0].ebook_gratis = { judul: 'Sambal', pdf: 'https://abc.supabase.co/storage/v1/object/public/ebook/sambal.pdf' };
  setAI('Halo kak, hadiahnya aku kirim ya 🎁');
  await panggil(webhook, { body: { ...WA, msg_id: 'g1', message: 'Halo', referral: { ad_id: 'ad1' } } });
  const dok = kirim.find(k => k.document_url);
  assert.ok(dok, 'PDF gratis terkirim');
  assert.strictEqual(dok.file_name, 'Sambal.pdf');
  assert.match(dok.caption, /Sambal/);
  assert.strictEqual(db.orders[0].jenis, 'gratis');
  assert.ok(db.conversations[0].state.gratis_terkirim_at);
});

test('banyak PDF: ACC kirim link lalu tiap PDF berurutan; nama file & keterangan; data lama (pdf tunggal) tetap jalan', async () => {
  const { db, kirim } = dbPalsu();
  const ADM = await loginAdsy();
  db.products[0].paket[1].pdfs = [
    { url: 'https://abc.supabase.co/storage/v1/object/public/ebook/1.pdf', nama: 'Sambal Bawang' },
    { url: 'https://abc.supabase.co/storage/v1/object/public/ebook/2.pdf', nama: '' },
    { url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn_op-Q/view', nama: 'Ayam Geprek.pdf' },
  ];
  await panggil(orderMasuk, { body: { order_id: 'OA-M1', kode_produk: 'RSJ', paket: 'B', nama: 'Budi', wa: '081311112222', total: 179000 }, headers: OA });
  const r = await panggil(qc, { body: { action: 'approve', id: db.orders[0].id }, cookie: ADM });
  assert.strictEqual(r.kirim.status, 'terkirim', JSON.stringify(r));
  assert.strictEqual(kirim.length, 4);
  assert.ok(kirim[0].message.includes('https://drive.google.com/b'));
  assert.deepStrictEqual(kirim.slice(1).map(k => k.file_name), ['Sambal Bawang.pdf', 'Paket 10 (2).pdf', 'Ayam Geprek.pdf']);
  assert.strictEqual(kirim[3].document_url, 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMn_op-Q');
  assert.deepStrictEqual(kirim.slice(1).map(k => k.caption), ['📘 Paket 10 (1/3)', '📘 Paket 10 (2/3)', '📘 Paket 10 (3/3)']);
  assert.strictEqual(kirim[0].is_outbound, true, 'pesan pertama ke customer form = outbound');
  assert.ok(kirim.slice(1).every(k => k.is_outbound === false));
  assert.strictEqual(db.orders[0].pdf_terkirim.length, 3);
});

test('banyak PDF: PDF ke-2 gagal → kirim ulang cuma PDF ke-2 dan ke-3 (link & PDF ke-1 tidak dobel)', async () => {
  const { db, kirim, setDok } = dbPalsu();
  const ADM = await loginAdsy();
  const U = n => `https://abc.supabase.co/storage/v1/object/public/ebook/${n}.pdf`;
  db.products[0].paket[1].pdfs = [{ url: U(1) }, { url: U(2) }, { url: U(3) }];
  await panggil(orderMasuk, { body: { order_id: 'OA-M2', kode_produk: 'RSJ', paket: 'B', nama: 'Budi', wa: '081311112222', total: 179000 }, headers: OA });
  setDok(U(2));
  let r = await panggil(qc, { body: { action: 'approve', id: db.orders[0].id }, cookie: ADM });
  assert.strictEqual(r.kirim.status, 'belum');
  assert.deepStrictEqual(kirim.map(k => k.document_url || 'teks'), ['teks', U(1)]);
  assert.strictEqual(db.orders[0].kirim_coba, 1);

  setDok(false);
  r = await panggil(orders, { body: { action: 'kirim-ulang', id: db.orders[0].id }, cookie: ADM });
  assert.strictEqual(r.status, 'terkirim', JSON.stringify(r));
  assert.deepStrictEqual(kirim.map(k => k.document_url || 'teks'), ['teks', U(1), U(2), U(3)]);
});

test('banyak PDF: waktu habis → sebagian terkirim tanpa dihitung gagal, sisanya dilanjut percobaan berikutnya', async () => {
  const { db, kirim } = dbPalsu();
  await loginAdsy();
  const { kirimOrder } = require('../api/_lib/kirim-link');
  Object.assign(db.products[0].paket[0], { link: '', pdfs: [{ url: 'https://x.co/1.pdf' }, { url: 'https://x.co/2.pdf' }] });
  await panggil(orderMasuk, { body: { order_id: 'OA-M3', kode_produk: 'RSJ', paket: 'A', nama: 'Sri', wa: '081277778888', total: 99000 }, headers: OA });
  const o = db.orders[0];
  Object.assign(o, { qc_status: 'approved', qc_at: new Date(Date.now() - 5 * 60000).toISOString() });

  // batas -1: tidak ada PDF yang sempat dimulai
  let r = await kirimOrder(o.id, { batasMulaiMs: -1 });
  assert.deepStrictEqual([r.status, r.sebagian, kirim.length, o.kirim_coba], ['belum', true, 0, 0]);
  assert.match(o.kirim_error, /0\/2 PDF/);

  // cron melanjutkan: PDF pertama membawa pengantar sebagai keterangan
  r = await panggil(followup, { method: 'GET', query: { secret: 'cron' } });
  assert.strictEqual(r.kirim_ulang[0].status, 'terkirim', JSON.stringify(r));
  assert.deepStrictEqual(kirim.map(k => k.document_url), ['https://x.co/1.pdf', 'https://x.co/2.pdf']);
  assert.match(kirim[0].caption, /Halo kak Sri[\s\S]*File \(1\/2\)/);
  assert.strictEqual(kirim[0].is_outbound, true);
  assert.strictEqual(kirim[1].caption, '📘 Paket 5 (2/2)');
  assert.strictEqual(o.kirim_error, null);
});

test('ebook gratis banyak PDF: dikirim berurutan setelah link', async () => {
  const { db, kirim, setAI } = dbPalsu();
  db.products[0].ebook_gratis = { judul: 'Sambal', link: 'https://drive.google.com/gratis', pdfs: [{ url: 'https://x.co/s1.pdf' }, { url: 'https://x.co/s2.pdf', nama: 'Bonus' }] };
  setAI('Halo kak, hadiahnya aku kirim ya 🎁');
  await panggil(webhook, { body: { ...WA, msg_id: 'g2', message: 'Halo', referral: { ad_id: 'ad1' } } });
  const dok = kirim.filter(k => k.document_url);
  assert.deepStrictEqual(dok.map(k => k.file_name), ['Sambal (1).pdf', 'Bonus.pdf']);
  assert.deepStrictEqual(dok.map(k => k.caption), ['📘 Sambal (1/2)', '📘 Sambal (2/2)']);
  assert.ok(db.conversations[0].state.gratis_terkirim_at);
});
