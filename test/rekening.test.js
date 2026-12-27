// Tes rekening pembayaran: diisi owner di Pengaturan, dikirim sistem (bukan AI) saat customer mau bayar
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, WS_ADSY } = require('./_palsu');

const akun = require('../api/akun');
const webhook = require('../api/webhook');
const { hapusPenanda } = require('../api/_lib/markers');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const get = (h, query, cookie) => panggil(h, { method: 'GET', query, cookie });
const HP = '6285711112222';
let n = 0;
const chat = message => post(webhook, { secret: 's', session_id: 'sess1', wa_number: HP, message, msg_id: 'rk' + (++n) });
const REK = [{ bank: 'BCA', nomor: '1234 567 890', nama: 'Alam Zaymarts' }, { bank: 'DANA', nomor: '081234567890', nama: 'Alam' }];

async function siap() {
  const palsu = dbPalsu();
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  return { ...palsu, adsy };
}

test('owner simpan rekening; validasi nomor / bank / atas nama; maks 5', async () => {
  const { db, adsy } = await siap();
  const r = await post(akun, { action: 'rekening-simpan', rekening: REK }, adsy);
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(db.workspaces.find(w => w.id === WS_ADSY).rekening.length, 2);
  assert.match(r.contoh, /\*BCA\* 1234 567 890\n {4}a\.n\. Alam Zaymarts/);
  const g = await get(akun, { aksi: 'rekening' }, adsy);
  assert.deepStrictEqual(g.rekening.map(x => x.bank), ['BCA', 'DANA']);
  assert.match((await post(akun, { action: 'rekening-simpan', rekening: [{ bank: 'BCA', nomor: 'abc', nama: 'X Y' }] }, adsy)).error, /hanya angka/);
  assert.match((await post(akun, { action: 'rekening-simpan', rekening: [{ bank: '', nomor: '123456', nama: 'X Y' }] }, adsy)).error, /bank/);
  assert.match((await post(akun, { action: 'rekening-simpan', rekening: Array(6).fill(REK[0]) }, adsy)).error, /Maksimal 5/);
  const kosong = await post(akun, { action: 'rekening-simpan', rekening: [{ bank: '', nomor: '', nama: '' }] }, adsy);
  assert.deepStrictEqual(kosong.rekening, []);
});

test('ada rekening: AI diarahkan ke [KIRIM_REKENING], sistem kirim rekening asli, lalu tunggu bukti', async () => {
  const { db, kirim, setAI, aiPrompt, adsy } = await siap();
  await post(akun, { action: 'rekening-simpan', rekening: REK }, adsy);
  setAI('Siap kak, Paket 10 Rp179.000 ya. Rekeningnya aku kirim sekarang 🙏 [KIRIM_REKENING]');
  await chat('mau beli paket 10 kak, transfer ke mana?');
  assert.match(aiPrompt.at(-1), /\[KIRIM_REKENING\][\s\S]*JANGAN PERNAH menulis nama bank, nomor rekening/);
  assert.doesNotMatch(aiPrompt.at(-1), /1234 567 890/, 'nomor asli tidak dikasih ke AI');
  const keCust = kirim.filter(k => k.wa_number === HP);
  assert.match(keCust.at(-2).message, /Rp179\.000/);
  assert.match(keCust.at(-1).message, /\*BCA\* 1234 567 890[\s\S]*\*DANA\* 081234567890[\s\S]*bukti transfer/);
  assert.ok(db.conversations[0].state.minta_bukti_at, 'foto berikutnya dianggap bukti TF');
  assert.ok(!keCust.some(k => /KIRIM_REKENING/.test(k.message)));
});

test('belum ada rekening (dan tidak ada link order): AI diarahkan ke admin + [ESKALASI]', async () => {
  const { db, aiPrompt } = await siap();
  db.products[0].link_order = null;
  await chat('rekeningnya apa kak');
  assert.match(aiPrompt.at(-1), /Nomor rekening belum disiapkan[\s\S]*\[ESKALASI\]/);
});

test('AI tidak bisa menyelipkan nomor rekening / HP sendiri, harga tetap utuh', () => {
  assert.strictEqual(hapusPenanda('Transfer ke BCA 1234567890 ya kak, totalnya Rp1.000.000'), 'Transfer ke BCA ya kak, totalnya Rp1.000.000');
  assert.strictEqual(hapusPenanda('Hubungi 0812-3456-7890 kak'), 'Hubungi kak');
  assert.strictEqual(hapusPenanda('Paket 10 harganya Rp179.000'), 'Paket 10 harganya Rp179.000');
});
