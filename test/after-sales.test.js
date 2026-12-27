// Tes mode after-sales: setelah closing bot jadi pendamping; komplain / ebook hilang → Eskalasi
const test = require('node:test');
const assert = require('node:assert');
const { dbPalsu, panggil, P1 } = require('./_palsu');

const akun = require('../api/akun');
const dashboard = require('../api/dashboard');
const webhook = require('../api/webhook');

const post = (h, body, cookie) => panggil(h, { body, cookie });
const HP = '6285711112222';
let n = 0;
const chat = message => post(webhook, { secret: 's', session_id: 'sess1', wa_number: HP, push_name: 'Budi', message, msg_id: 'as' + (++n) });

async function siap({ beli = true } = {}) {
  const palsu = dbPalsu();
  palsu.db.products[0].sop_after_sales = 'Mulai dari bab sambal dasar dulu.';
  palsu.db.products[0].qc_group_jid = 'grup-cs@g.us';
  const adsy = (await post(akun, { action: 'setup', admin_password: 'admin-bootstrap', nama: 'Alam', email: 'alam@adsy.test', password: 'rahasia-123' })).cookie;
  await chat('halo');
  const conv = palsu.db.conversations[0];
  if (beli) {
    const r = await post(dashboard, { action: 'closing', conv_id: conv.id, product_id: P1, paket: 'B', kirim: false }, adsy);
    assert.strictEqual(r.ok, true, JSON.stringify(r));
  }
  return { ...palsu, adsy, conv };
}

test('belum beli: prompt jualan biasa, sudah ada aturan eskalasi', async () => {
  const { aiPrompt } = await siap({ beli: false });
  const p = aiPrompt.at(-1);
  assert.match(p, /CARA BELI/);
  assert.match(p, /\[ESKALASI\]/);
  assert.doesNotMatch(p, /SUDAH BELI/);
});

test('sudah closing: prompt jadi pendamping, pakai SOP setelah beli, tidak bahas transfer', async () => {
  const { aiPrompt } = await siap();
  await chat('kak ebooknya udah masuk');
  const p = aiPrompt.at(-1);
  assert.match(p, /STATUS CUSTOMER: SUDAH BELI/);
  assert.match(p, /Paket 10/);
  assert.match(p, /SOP SETELAH BELI[\s\S]*bab sambal dasar/);
  assert.match(p, /JANGAN bahas transfer/);
  assert.doesNotMatch(p, /CARA BELI/);
});

test('ebook hilang: bot tidak kirim file sendiri, minta admin bantu → Eskalasi', async () => {
  const { db, kirim, setAI, aiPrompt } = await siap();
  await chat('kak pdf nya kehapus');
  assert.match(aiPrompt.at(-1), /EBOOK HILANG[\s\S]*tim admin akan segera kirim ulang[\s\S]*\[ESKALASI\]/);
  assert.doesNotMatch(aiPrompt.at(-1), /KIRIM_ULANG/);
  const sebelum = kirim.filter(k => k.wa_number === HP).length;
  setAI('Maaf ya kak, tim admin segera kirim ulang di chat ini 🙏 [ESKALASI]');
  const r = await chat('pdfnya hilang semua');
  assert.strictEqual(r.action, 'eskalasi');
  const keCustomer = kirim.filter(k => k.wa_number === HP).slice(sebelum);
  assert.strictEqual(keCustomer.length, 1, 'cuma balasan teks, tanpa file');
  assert.ok(!keCustomer[0].document_url && !/drive\.google\.com/.test(keCustomer[0].message));
  assert.strictEqual(db.conversations[0].status, 'eskalasi');
  assert.ok(kirim.some(k => k.wa_number === 'grup-cs@g.us' && /pdfnya hilang/.test(k.message)));
});

test('komplain / refund → [ESKALASI]: chat ke Eskalasi, AI mati, grup diberi tahu, bot diam setelahnya', async () => {
  const { db, kirim, setAI } = await siap();
  setAI('Mohon maaf banget kak, tim admin akan bantu langsung ya 🙏 [ESKALASI]');
  const r = await chat('saya mau refund, ebooknya ga sesuai');
  assert.strictEqual(r.action, 'eskalasi');
  const c = db.conversations[0];
  assert.deepStrictEqual([c.status, c.ai_aktif], ['eskalasi', false]);
  assert.ok(c.eskalasi_at);
  const notif = kirim.find(k => k.wa_number === 'grup-cs@g.us');
  assert.ok(notif && /Perlu CS/.test(notif.message) && /refund/.test(notif.message), JSON.stringify(notif));
  assert.ok(kirim.some(k => k.wa_number === HP && /Mohon maaf banget/.test(k.message)), 'permintaan maaf tetap terkirim');
  const lagi = await chat('halo??');
  assert.strictEqual(lagi.action, 'cs_manual');
});
