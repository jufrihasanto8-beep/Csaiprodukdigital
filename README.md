# Botwa Digital — CS AI WhatsApp untuk ebook resep

Proyek terpisah dari Botwa, disusun dari file repo Botwa (helper Supabase, panggilan AI + cadangan, format webhook Baileys, alur QC). Semua bagian produk fisik dibuang: alamat, wilayah, ongkir, kurir, COD, resi, cek dobel alamat. Ebook dikirim sebagai **link** (mis. Google Drive), jadi VPS tidak perlu diubah untuk kirim file.

## Dua jalur

**1. Gratis lewat CTWA**
Iklan Click-to-WhatsApp → customer chat ke nomor produk → bot menyapa dan langsung kirim link ebook gratis → bot menawarkan paket → kalau mau beli, sistem kirim link form order ADSY.

**2. Berbayar lewat order ADSY**
Customer isi form di order ADSY, transfer, upload bukti di sana → server order ADSY mengirim order ke `POST /api/order-masuk` → order masuk halaman QC (dengan foto bukti) → customer chat WA, bot bilang pembayaran sedang dicek → CS klik ACC → bot kirim **link sesuai paket** (paket A link A, paket B link B). Tolak → customer diberi tahu transfer belum masuk.

Order tersambung ke chat lewat **nomor WA** yang diisi di order ADSY.

## Yang perlu ditambah di order ADSY

Setelah customer upload bukti transfer untuk produk digital, **server** order ADSY (API route / serverless function, bukan kode di browser) mengirim:

```
POST https://<domain-botwa-digital>/api/order-masuk
Content-Type: application/json
x-orderadsy-secret: <ORDERADSY_SECRET>
```

```json
{
  "order_id": "OA-20261226-0012",
  "kode_produk": "RSJ",
  "paket": "A",
  "nama": "Rina Sari",
  "wa": "081234567890",
  "total": 99000,
  "bukti_url": "https://link-foto-bukti-transfer.jpg"
}
```

| Field | Wajib | Keterangan |
|---|---|---|
| `order_id` | ya | ID order di order ADSY. Harus unik. Kiriman ulang dengan ID sama tidak bikin order dobel. |
| `kode_produk` | ya | Sama persis dengan **Kode produk di order ADSY** di halaman Produk Botwa Digital. |
| `paket` | ya, kalau produk punya lebih dari 1 paket | Kode paket (mis. `A`) atau nama paket. Huruf besar/kecil tidak masalah. |
| `nama` | ya | Nama customer. |
| `wa` | ya | Nomor WA customer (08… atau 62…). Dipakai untuk menyambungkan chat. |
| `total` | ya | Nominal yang harus ditransfer (angka). Kalau beda dengan harga paket, order tetap masuk dengan tanda ⚠️ di QC. |
| `bukti_url` | disarankan | Link https foto bukti transfer. Harus bisa dibuka tanpa login supaya tampil di halaman QC. |

Contoh jawaban:

```jsonc
// 200 — order baru
{ "ok": true, "id": "uuid-order", "qc_status": "pending" }
// 200 — order_id ini sudah pernah dikirim (aman dikirim ulang)
{ "ok": true, "duplikat": true, "id": "uuid-order", "qc_status": "pending" }
// 400 — data kurang / salah
{ "ok": false, "error": "Field tidak valid: wa, total" }
// 401 — secret salah
{ "ok": false, "error": "Secret salah" }
// 404 — kode produk / paket tidak ada
{ "ok": false, "error": "Paket \"Z\" tidak ada di produk RSJ" }
// 500 — gagal simpan, kirim ulang nanti
{ "ok": false, "error": "Gagal menyimpan order, coba kirim ulang" }
```

Catatan:
- Kirim dari **server**, karena secret tidak boleh ada di kode browser.
- Kalau dapat 500 atau timeout, kirim ulang dengan `order_id` yang sama.
- Contoh di server (Node):
  ```js
  await fetch(process.env.BOTWA_DIGITAL_URL + '/api/order-masuk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-orderadsy-secret': process.env.ORDERADSY_SECRET },
    body: JSON.stringify({ order_id, kode_produk, paket, nama, wa, total, bukti_url }),
  });
  ```

## Isi folder

| File | Fungsi |
|---|---|
| `sql/schema.sql` | Tabel untuk project Supabase baru (produk, customer, percakapan, pesan, order, log follow up) |
| `api/webhook.js` | Pesan masuk dari VPS: AI balas, link ebook gratis, link order, jawab "sedang dicek" |
| `api/order-masuk.js` | Order berbayar dari server order ADSY |
| `api/qc.js` | QC: ACC → kirim link paket; Tolak → beri tahu customer |
| `api/orders.js` | Daftar order + kirim ulang link |
| `api/products.js` | Simpan produk |
| `api/followup.js` | Cron: kirim ulang link yang gagal + follow up lead (maks 1x/hari, 3 hari) |
| `api/_lib/*` | Helper: Supabase, AI, kirim WA, paket & template, prompt, penanda AI |
| `produk.html`, `qc.html`, `pesanan.html` | Dashboard (pakai password), tampilan sama dengan Botwa |
| `css/style.css`, `css/botwa-ui.css`, `js/theme.js`, `img/logo-adsy.png` | Gaya, tema terang/gelap dan logo yang disalin dari repo Botwa |
| `css/botwa-digital.css`, `js/admin.js` | Tambahan kecil: login, sidebar Botwa Digital, toast, tabel paket |
| `vps/README-VPS.md` | Nomor WA baru, tujuan webhook, cron |
| `test/*.test.js` | Tes otomatis dengan database/VPS/AI palsu |

## Langkah setup

1. **Repo GitHub baru** (sebaiknya private). Upload semua isi folder ini.
2. **Supabase project baru** (region Singapore). SQL Editor → jalankan `sql/schema.sql` sekali.
3. **Vercel**: import repo baru, isi Environment Variables sesuai `.env.example`, Deploy.
4. **VPS**: ikuti `vps/README-VPS.md` (nomor WA baru, webhook ke `/api/webhook`, crontab).
5. **Dashboard** `https://<domain>/produk.html`, masuk pakai `ADMIN_PASSWORD`:
   - nama, **kode produk di order ADSY**, WA session id, link form order ADSY
   - paket: kode, nama, harga, **link ebook** per paket
   - ebook gratis: judul + link
6. **Order ADSY**: tambah kiriman ke `/api/order-masuk` (bagian di atas), pakai `ORDERADSY_SECRET` yang sama.
7. **Tes ujung ke ujung** dengan nomor sendiri: chat dari iklan/nomor produk → dapat link gratis → order di order ADSY → order muncul di `qc.html` → ACC → link paket masuk WA.

## Pilihan bawaan (bisa diubah)

- Ebook gratis dikirim sebagai link, otomatis di balasan pertama lead CTWA (centang per produk).
- Order masuk tidak mengirim WA duluan; bot menunggu customer chat. `ORDER_MASUK_KIRIM_WA=1` untuk kirim "pesanan diterima" langsung.
- Saat order sedang dicek, bot tidak menawarkan apa-apa dan foto yang dikirim customer dijawab "sedang dicek".
- Link yang dikirim saat ACC diambil dari data paket **saat itu** (kalau link paket diganti, yang terbaru yang dikirim).
- Foto bukti tidak disalin ke Supabase; yang disimpan link dari order ADSY.
- AI tidak boleh menulis link sendiri: semua link dalam balasan AI dihapus, link hanya ditempel sistem dari data produk.
- Follow up: sudah dapat gratis tapi belum beli, atau belum dapat apa-apa (jeda 2 jam). Maks 1x/hari, 3 hari. Yang sedang dicek / sudah beli / batal tidak di-FU.
- Dashboard pakai satu password (`ADMIN_PASSWORD`).

## Sudah dites

`npm test` (Node 18+): 9 tes lulus, pakai database, VPS dan AI palsu: jalur CTWA (link gratis, link order, link karangan AI dibuang), order masuk (secret salah, paket tidak ada, nomor salah, kiriman dobel), chat saat QC, ACC kirim link paket yang benar, ACC dua kali, VPS mati lalu dikirim ulang cron, tolak.

## Belum dites

- Belum pernah jalan ke Supabase, Vercel, VPS, AI dan order ADSY yang asli.
- Jawaban AI sungguhan: seberapa rapi menulis `[KIRIM_GRATIS]` dan `[KIRIM_LINK_ORDER]`. Coba beberapa percakapan, lalu setel `api/_lib/prompt.js`.
- Customer yang chat dari nomor lain dari yang diisi di order ADSY tidak tersambung otomatis (order tetap bisa di-ACC, link dikirim ke nomor di form).
- Foto bukti tampil di QC hanya kalau link-nya bisa dibuka publik.

## Yang belum ada (dibanding Botwa)

- Halaman percakapan/inbox untuk CS ambil alih chat.
- Jeda gabung pesan beruntun (debounce) dan transkrip voice note.
- Rekap harian ke grup (yang ada: notif per order masuk dan per ACC).
