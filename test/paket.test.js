const test = require('node:test');
const assert = require('node:assert');
const P = require('../api/_lib/paket');
const { bacaPenanda, hapusPenanda } = require('../api/_lib/markers');
const { buildPrompt } = require('../api/_lib/prompt');

const produk = {
  nama: 'Resep Sukses Jualan Makanan', link_order: 'https://orderadsy.vercel.app/resep',
  paket: [
    { kode: 'A', nama: 'Paket 5 Resep', harga: 99000, link: 'https://drive.google.com/a', prioritas: true },
    { kode: 'B', nama: 'Paket 10 Resep', harga: 179000, link: 'https://drive.google.com/b' },
  ],
  ebook_gratis: { judul: '5 Sambal Laris', link: 'https://drive.google.com/g' },
};

test('paket dicari dari kode, lalu nama, tanpa beda huruf besar', () => {
  assert.strictEqual(P.cariPaket(produk, 'b').link, 'https://drive.google.com/b');
  assert.strictEqual(P.cariPaket(produk, ' paket 5  resep ').kode, 'A');
  assert.strictEqual(P.cariPaket(produk, 'C'), null);
  assert.strictEqual(P.cariPaket(produk, ''), null, 'lebih dari 1 paket → paket wajib');
  assert.strictEqual(P.cariPaket({ paket: [produk.paket[0]] }, '').kode, 'A', '1 paket → boleh kosong');
});

test('template link terisi', () => {
  const t = P.isiTemplate('Halo kak {nama}\n{paket}: {link}\nTotal {total}', { nama: 'Rina Sari', paket: 'Paket 5 Resep', link: 'https://x', total: 99000 });
  assert.strictEqual(t, 'Halo kak Rina\nPaket 5 Resep: https://x\nTotal Rp 99.000');
});

test('hanya link https yang dipakai', () => {
  assert.strictEqual(P.linkAman('http://x.com'), null);
  assert.strictEqual(P.linkAman('javascript:alert(1)'), null);
  assert.ok(P.linkAman('https://drive.google.com/file/d/1'));
});

test('penanda dibaca, lalu penanda dan link karangan AI dihapus', () => {
  const j = 'Siap kak, ini rekeningnya https://palsu.com/bayar [KIRIM_LINK_ORDER]\n[KIRIM_GRATIS]';
  const t = bacaPenanda(j);
  assert.strictEqual(t.linkOrder, true);
  assert.strictEqual(t.kirimGratis, true);
  assert.strictEqual(hapusPenanda(j), 'Siap kak, ini rekeningnya');
});

test('prompt: tidak tanya alamat, ada paket, saat QC tidak menawarkan apa-apa', () => {
  const p = buildPrompt(produk, { nama: 'Rina' }, { sumber: 'ctwa', state: {} });
  assert.match(p, /Paket 5 Resep \(kode A\) = Rp 99\.000/);
  assert.match(p, /Jangan pernah tanya alamat/);
  assert.doesNotMatch(p, /drive\.google\.com/, 'link paket tidak masuk prompt');
  const q = buildPrompt(produk, {}, { sumber: 'form', state: { awaiting_qc: true, paket_nama: 'Paket 5 Resep' } });
  assert.match(q, /SEDANG DICEK/);
  assert.match(q, /JANGAN menawarkan paket lain/);
});

test('link PDF: hanya https, link berbagi Google Drive jadi link unduh, nama file aman', () => {
  assert.strictEqual(P.pdfAman('http://x.com/a.pdf'), null);
  assert.strictEqual(P.pdfAman(''), null);
  assert.strictEqual(P.pdfAman('https://abc.supabase.co/storage/v1/object/public/ebook/a.pdf'), 'https://abc.supabase.co/storage/v1/object/public/ebook/a.pdf');
  assert.strictEqual(P.pdfAman('https://drive.google.com/file/d/1AbCdEfGhIjKlMn_op-Q/view?usp=sharing'), 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMn_op-Q');
  assert.strictEqual(P.pdfAman('https://drive.google.com/open?id=1AbCdEfGhIjKlMn_op-Q'), 'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMn_op-Q');
  assert.strictEqual(P.namaPdf('Paket 5: Resep/Sambal'), 'Paket 5 Resep Sambal.pdf');
  assert.strictEqual(P.namaPdf('buku.PDF'), 'buku.PDF');
  assert.strictEqual(P.namaPdf(''), 'ebook.pdf');
  assert.strictEqual(P.gratisSiap({ ebook_gratis: { judul: 'x', pdf: 'https://a.com/x.pdf' } }), true);
  assert.strictEqual(P.gratisSiap({ ebook_gratis: { judul: 'x' } }), false);
});
