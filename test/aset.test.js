// Semua halaman: viewport HP ada, dan CSS / JS lokal pakai ?v=versi yang sama
// (naikkan versinya di SEMUA halaman setiap kali CSS / JS diubah, supaya browser HP tidak memakai file lama)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const halaman = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));

test('tiap halaman punya meta viewport untuk HP', () => {
  for (const f of halaman) {
    const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.match(h, /<meta name="viewport" content="width=device-width, initial-scale=1(\.0)?"/, f);
  }
});

test('CSS / JS lokal pakai ?v= dengan versi yang sama di semua halaman', () => {
  const versi = new Set();
  for (const f of halaman) {
    const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of h.matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g)) {
      const v = m[1].match(/\?v=([\w.-]+)$/);
      assert.ok(v, `${f}: ${m[1]} belum pakai ?v=`);
      versi.add(v[1]);
      assert.ok(fs.existsSync(path.join(ROOT, m[1].split('?')[0])), `${f}: ${m[1]} tidak ada`);
    }
  }
  assert.strictEqual(versi.size, 1, `versi beda-beda: ${[...versi].join(', ')}`);
});
