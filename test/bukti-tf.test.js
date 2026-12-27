// Tes bukti transfer lewat chat WA → QC (cadangan selama order ADSY belum tersambung)
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1 } = require('./_palsu');

const akun = require('../api/akun');
const qc = require('../api/qc');
const webhook = require('../api/webhook');
const { BALAS_DITERIMA } = require('../api/_lib/bukti-tf');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });
const HP = '6285711112222';
const FOTO = 'data:image/jpeg;base64,' + Buffer.from('foto-bukti-transfer').toString('base64');
let n = 0;
const chat = (message, x = {}) => post(webhook, { secret: 's', session_id: 'sess1', wa_number: HP, push_name: 'Budi', message, msg_id: 'b' + (++n), ...x });
const kirimFoto = (x = {}) => chat('', { message_type: 'image', media_url: FOTO, ...x });

async function siap() {
  const palsu = dbPalsu();
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  return { ...palsu, adsy };
}

test('sudah transfer → bot minta bukti → foto masuk QC (paket dari nominal) → ACC kirim link paket', async () => {
  const { db, kirim, setAI, storage, adsy, aiPrompt } = await siap();
  setAI('Baik kak, boleh kirim foto bukti transfernya di sini ya 🙏 [MINTA_BUKTI]');
  await chat('kak saya sudah transfer');
  const conv = db.conversations[0];
  assert.ok(conv.state.minta_bukti_at, 'permintaan bukti dicatat');
  assert.ok(!kirim.some(k => /MINTA_BUKTI/.test(k.message || '')), 'penanda tidak terkirim');
  assert.match(aiPrompt.at(-1), /\[MINTA_BUKTI\]/);

  setAI('{"bukti": true, "bank": "BCA", "nominal": "179.000"}');
  const r = await kirimFoto();
  assert.strictEqual(r.action, 'bukti_tf_qc', JSON.stringify(r));
  const o = db.orders[0];
  assert.deepStrictEqual([o.qc_status, o.jenis, o.paket_kode, o.paket_nama, o.total, o.conversation_id, o.product_id],
    ['pending', 'berbayar', 'B', 'Paket 10', 179000, conv.id, P1]);
  assert.ok(storage[o.bukti_path], 'foto tersimpan di storage');
  assert.match(o.bukti_path, new RegExp(`^${conv.workspace_id}/${conv.id}/.+\\.jpeg$`));
  assert.match(o.catatan, /dibaca AI: BCA Rp/);
  assert.strictEqual(kirim.at(-1).message, BALAS_DITERIMA);
  assert.strictEqual(conv.state.awaiting_qc, true);
  assert.strictEqual(conv.state.minta_bukti_at, undefined);

  // foto kedua: tidak bikin order baru
  await kirimFoto();
  assert.strictEqual(db.orders.length, 1);
  assert.match(db.orders[0].catatan, /foto bukti tambahan/);

  // QC: link foto bertanda tangan, path tidak bocor
  const list = await get(qc, { status: 'pending' }, adsy);
  assert.match(list[0].bukti_url, /\/storage\/v1\/object\/sign\/bukti-tf\/.+token=/);
  assert.strictEqual(list[0].bukti_dari_chat, true);
  assert.strictEqual('bukti_path' in list[0], false);

  const acc = await post(qc, { action: 'approve', id: o.id }, adsy);
  assert.strictEqual(acc.ok, true, JSON.stringify(acc));
  assert.ok(kirim.some(k => (k.message || '').includes('https://drive.google.com/b')), 'link paket 10 terkirim');
});

test('nominal tidak cocok paket → paket kosong, CS wajib pilih paket waktu ACC', async () => {
  const { db, kirim, setAI, adsy } = await siap();
  setAI('Kirim bukti ya kak [MINTA_BUKTI]');
  await chat('udah tf ya kak');
  setAI('{"bukti": true, "bank": "DANA", "nominal": 150000}');
  await kirimFoto();
  const o = db.orders[0];
  assert.strictEqual(o.paket_nama, null);
  assert.match(o.catatan, /Pilih paket waktu ACC/);
  assert.strictEqual((await post(qc, { action: 'approve', id: o.id }, adsy)).code, 400);
  const acc = await post(qc, { action: 'approve', id: o.id, paket: 'A', total: 150000 }, adsy);
  assert.strictEqual(acc.ok, true, JSON.stringify(acc));
  assert.deepStrictEqual([o.paket_nama, o.total], ['Paket 5', 150000]);
  assert.ok(kirim.some(k => (k.message || '').includes('https://drive.google.com/a')));
});

test('foto biasa (bukan bukti, tidak diminta) → tidak masuk QC, dijawab AI biasa', async () => {
  const { db, setAI } = await siap();
  await chat('halo');
  setAI('{"bukti": false, "bank": null, "nominal": null}', 'Wah fotonya bagus kak, ada yang bisa dibantu?');
  const r = await kirimFoto();
  assert.strictEqual(r.action, 'ai_reply', JSON.stringify(r));
  assert.strictEqual(db.orders.length, 0);
});

test('bukti tanpa diminta tapi AI yakin bukti transfer → tetap masuk QC', async () => {
  const { db, setAI } = await siap();
  await chat('halo');
  setAI('{"bukti": true, "bank": "BRI", "nominal": 99000}');
  await kirimFoto();
  assert.strictEqual(db.orders[0].paket_nama, 'Paket 5');
});

test('diminta tapi AI ragu / gagal baca / storage mati → tetap masuk QC dengan catatan', async () => {
  const { db, setAI, setStorage } = await siap();
  setAI('Kirim bukti ya kak [MINTA_BUKTI]');
  await chat('sudah bayar');
  setStorage(true);
  setAI('bukan json');
  await kirimFoto();
  const o = db.orders[0];
  assert.strictEqual(o.bukti_path, null);
  assert.match(o.catatan, /Foto gagal disimpan/);
  assert.strictEqual(o.total, 0);
});

test('tolak → customer diberi tahu, foto berikutnya bikin order baru lagi', async () => {
  const { db, kirim, setAI, adsy } = await siap();
  setAI('Kirim bukti ya kak [MINTA_BUKTI]');
  await chat('sudah transfer');
  setAI('{"bukti": true, "bank": "BCA", "nominal": 99000}');
  await kirimFoto();
  const sebelum = kirim.length;
  const r = await post(qc, { action: 'reject', id: db.orders[0].id, note: 'dana belum masuk' }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(kirim.length > sebelum, 'customer dikabari');
  assert.strictEqual(db.conversations[0].state.awaiting_qc, false);
  setAI('{"bukti": true, "bank": "BCA", "nominal": 99000}');
  await kirimFoto();
  assert.strictEqual(db.orders.length, 2);
  assert.strictEqual(db.orders[1].qc_status, 'pending');
});
