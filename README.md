# Botwa Digital — CS AI WhatsApp untuk ebook resep

Proyek terpisah dari Botwa, disusun dari file repo Botwa (helper Supabase, panggilan AI + cadangan, format webhook Baileys, alur QC). Semua bagian produk fisik dibuang: alamat, wilayah, ongkir, kurir, COD, resi, cek dobel alamat. Ebook dikirim sebagai **link** (mis. Google Drive), jadi VPS tidak perlu diubah untuk kirim file.

## Dua jalur

**1. Gratis lewat CTWA**
Iklan Click-to-WhatsApp → customer chat ke nomor produk → bot menyapa dan langsung kirim link ebook gratis → bot menawarkan paket → kalau mau beli, sistem kirim link form order ADSY.

**2. Berbayar lewat order ADSY**
Customer isi form di order ADSY, transfer, upload bukti di sana → server order ADSY mengirim order ke `POST /api/order-masuk` → order masuk halaman QC (dengan foto bukti) → customer chat WA, bot bilang pembayaran sedang dicek → CS klik ACC → bot kirim **link sesuai paket** (paket A link A, paket B link B). Tolak → customer diberi tahu transfer belum masuk.

Order tersambung ke chat lewat **nomor WA** yang diisi di order ADSY.

## Akun & workspace (bisa dijual ke bisnis lain)

Setiap pembeli daftar sendiri di `/daftar.html` dan dapat **workspace** sendiri. Semua data (produk, customer, chat, order, QC, follow up) dipisah per workspace, jadi bisnis A tidak bisa melihat data bisnis B.

| Peran | Bisa apa |
|---|---|
| **Superadmin** (pemilik platform) | Lihat semua workspace di `superadmin.html`, aktifkan / suspend, pasang nomor WA (session VPS) ke produk, password sementara untuk owner yang lupa |
| **Owner** (yang daftar) | Atur produk, bikin secret order, tambah / hapus CS, QC, pesanan |
| **CS** (ditambah owner) | Lihat produk, QC transfer, pesanan |

- Workspace baru berstatus **pending** dan **terkunci**: setelah daftar / login, owner hanya melihat halaman "Menunggu persetujuan admin" (plus logout). Semua API workspace menjawab 403, bot tidak membalas chat, dan order masuk ditolak sampai superadmin mengaktifkan.
- **Suspend** menghentikan bot, order masuk, ACC dan follow up workspace itu, dan dashboard-nya terkunci dengan halaman "Workspace dinonaktifkan".
- **Nomor WA** (WA session id) hanya bisa dipasang superadmin, karena session dibuat di VPS milik platform. Kalau owner bisa mengisi sendiri, dia bisa "mengambil" nomor orang lain.
- Data lama ADSY masuk ke workspace bawaan **ADSY** (status aktif) lewat migrasi, jadi alur ADSY tetap jalan.
- Login pakai email + password (di-hash scrypt). Sesi disimpan di cookie HttpOnly 30 hari. Salah password 5x berturut-turut = akun dikunci 15 menit.
- `ADMIN_PASSWORD` sekarang hanya dipakai **sekali** di `/setup.html` untuk membuat akun superadmin pertama. Setelah itu boleh dihapus dari Vercel.

## Dashboard (gaya Botwa / Adsy CS AI)

Sidebar sama urutannya dengan Botwa, plus **pemilih produk** ("Semua Produk" / 1 produk) yang memfilter semua halaman:

| Menu | Isi |
|---|---|
| **Ringkasan** (`ringkasan.html`) | Lead, closing, closing rate, omset, eskalasi; grafik lead vs closing per hari; funnel lead → ebook gratis → order → ACC; sumber lead; per produk; paket terlaris |
| **Percakapan** (`percakapan.html`) | Inbox 3 kolom seperti Botwa: tab Semua / Eskalasi / Live / Closing / Bermasalah, chat, CS balas manual lewat nomor WA produk, ambil alih (AI mati), AI ON/OFF per chat, Saran AI, Greeting, tandai selesai; panel kanan: ebook gratis & order berbayar, SLA 24 jam, customer memory + catatan (ikut dibaca AI) |
| **Cases** | Eskalasi, transfer menunggu QC, link belum terkirim setelah ACC, transfer ditolak 7 hari |
| **Pelanggan** | Semua kontak, pembeli vs lead, repeat order, catatan per pelanggan |
| **Closing** | Order berbayar yang sudah ACC, omset, pembeli unik |
| **Pesanan**, **QC Transfer** | Halaman lama, sekarang ikut pemilih produk |
| **Follow-up** | Antrian & riwayat FU 7 hari, nyala/mati FU per produk |
| **Katalog & SOP** (`produk.html`) | Editor produk, paket, ebook gratis, persona AI |
| **Pengaturan** (`workspace.html`) | Workspace, secret order, tim, ganti password |

"Bermasalah" untuk produk digital = transfer ditolak, atau order sudah ACC tapi link paket belum terkirim lebih dari 10 menit.
Chat yang diambil alih CS / AI OFF tidak dibalas bot dan tidak di-follow up otomatis.

## Yang perlu ditambah di order ADSY

Setelah customer upload bukti transfer untuk produk digital, **server** order ADSY (API route / serverless function, bukan kode di browser) mengirim:

```
POST https://<domain-botwa-digital>/api/order-masuk
Content-Type: application/json
x-orderadsy-secret: <secret>
```

Secret menentukan order masuk ke workspace mana:
- `ORDERADSY_SECRET` (env Vercel) → workspace **ADSY**. Order ADSY yang sudah jalan tidak perlu diubah.
- Secret workspace (owner bikin di halaman **Workspace & Tim**, tampil sekali, awalan `bdo_`) → workspace itu. Kode produk dan `order_id` cukup unik di dalam workspace sendiri.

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
| `sql/migrasi-001-akun-workspace.sql` | Akun, workspace, tim, sesi login + `workspace_id` di semua data. Data lama masuk workspace ADSY |
| `sql/migrasi-002-dashboard.sql` | Kolom tambahan untuk dashboard: AI ON/OFF & eskalasi per chat, preview pesan terakhir, catatan pelanggan, FU per produk |
| `api/dashboard.js`, `api/_lib/dash.js` | Data Ringkasan, Percakapan, Cases, Pelanggan, Closing, Follow-up + aksi chat (balas manual, ambil alih, AI ON/OFF, saran AI) |
| `api/akun.js` | Daftar, login, logout, setup superadmin, ganti password, secret order, tim |
| `api/superadmin.js` | Daftar semua workspace, aktifkan / suspend, pasang WA session id ke produk |
| `api/webhook.js` | Pesan masuk dari VPS: AI balas, link ebook gratis, link order, jawab "sedang dicek" |
| `api/order-masuk.js` | Order berbayar dari server order ADSY |
| `api/qc.js` | QC: ACC → kirim link paket; Tolak → beri tahu customer |
| `api/orders.js` | Daftar order + kirim ulang link |
| `api/products.js` | Simpan produk |
| `api/followup.js` | Cron: kirim ulang link yang gagal + follow up lead (maks 1x/hari, 3 hari) |
| `api/_lib/*` | Helper: Supabase, AI, kirim WA, paket & template, prompt, penanda AI |
| `produk.html`, `qc.html`, `pesanan.html` | Dashboard (login per akun), tampilan sama dengan Botwa |
| `login.html`, `daftar.html`, `setup.html` | Masuk, daftar workspace baru, bikin superadmin pertama |
| `workspace.html`, `superadmin.html` | Workspace & tim (owner) / ganti password (CS); semua workspace (superadmin) |
| `css/style.css`, `css/botwa-ui.css`, `js/theme.js`, `img/logo-adsy.png` | Gaya, tema terang/gelap dan logo yang disalin dari repo Botwa |
| `css/botwa-digital.css`, `js/admin.js` | Tambahan kecil: login, sidebar Botwa Digital, toast, tabel paket |
| `vps/README-VPS.md` | Nomor WA baru, tujuan webhook, cron |
| `test/*.test.js` | Tes otomatis dengan database/VPS/AI palsu |

## Langkah setup

1. **Repo GitHub baru** (sebaiknya private). Upload semua isi folder ini.
2. **Supabase project baru** (region Singapore). SQL Editor → jalankan `sql/schema.sql`, lalu `sql/migrasi-001-akun-workspace.sql`, lalu `sql/migrasi-002-dashboard.sql`. Kalau database sudah jalan, jalankan migrasi yang belum.
3. **Vercel**: import repo baru, isi Environment Variables sesuai `.env.example`, Deploy.
4. **VPS**: ikuti `vps/README-VPS.md` (nomor WA baru, webhook ke `/api/webhook`, crontab).
5. **Superadmin pertama**: buka `https://<domain>/setup.html`, isi `ADMIN_PASSWORD` + email & password login kamu. Sekali saja.
6. **Dashboard** `https://<domain>/produk.html` (login):
   - nama, **kode produk di order ADSY**, WA session id, link form order ADSY
   - paket: kode, nama, harga, **link ebook** per paket
   - ebook gratis: judul + link
7. **Order ADSY**: tambah kiriman ke `/api/order-masuk` (bagian di atas), pakai `ORDERADSY_SECRET` yang sama.
8. **Pembeli baru**: mereka daftar di `/daftar.html` → kamu aktifkan di **Semua Workspace** → pasang WA session id ke produknya → owner bikin secret order untuk server form order mereka.
9. **Tes ujung ke ujung** dengan nomor sendiri: chat dari iklan/nomor produk → dapat link gratis → order di order ADSY → order muncul di `qc.html` → ACC → link paket masuk WA.

## Pilihan bawaan (bisa diubah)

- Ebook gratis dikirim sebagai link, otomatis di balasan pertama lead CTWA (centang per produk).
- Order masuk tidak mengirim WA duluan; bot menunggu customer chat. `ORDER_MASUK_KIRIM_WA=1` untuk kirim "pesanan diterima" langsung.
- Saat order sedang dicek, bot tidak menawarkan apa-apa dan foto yang dikirim customer dijawab "sedang dicek".
- Link yang dikirim saat ACC diambil dari data paket **saat itu** (kalau link paket diganti, yang terbaru yang dikirim).
- Foto bukti tidak disalin ke Supabase; yang disimpan link dari order ADSY.
- AI tidak boleh menulis link sendiri: semua link dalam balasan AI dihapus, link hanya ditempel sistem dari data produk.
- Follow up: sudah dapat gratis tapi belum beli, atau belum dapat apa-apa (jeda 2 jam). Maks 1x/hari, 3 hari. Yang sedang dicek / sudah beli / batal tidak di-FU.
- Dashboard pakai akun per orang (owner / CS), bukan satu password bersama.
- Workspace tanpa API key AI sendiri memakai `ANTHROPIC_KEY` platform. Karena pendaftar harus diaktifkan superadmin dulu, kamu yang memutuskan siapa boleh memakai kuota AI dan gateway WA kamu.
- Grup notif dari env (`QC_GROUP_JID`, `RECAP_GROUP_JID`) hanya cadangan untuk workspace ADSY. Workspace lain mengisi grupnya di produk.

## Sudah dites

`npm test` (Node 18+): 24 tes lulus (termasuk 7 tes dashboard: inbox & tab, ambil alih / balas manual / AI ON-OFF, saran AI, pemisahan data workspace, catatan ke AI, ringkasan/cases/closing/pelanggan, follow-up per produk), pakai database, VPS dan AI palsu: jalur CTWA (link gratis, link order, link karangan AI dibuang), order masuk (secret salah, paket tidak ada, nomor salah, kiriman dobel), chat saat QC, ACC kirim link paket yang benar, ACC dua kali, VPS mati lalu dikirim ulang cron, tolak; daftar / login / kunci akun / logout, setup superadmin sekali, data terpisah antar workspace, workspace pending & suspend tidak membalas / tidak kirim, secret order per workspace, aktivasi & pasang nomor oleh superadmin, hak CS vs owner, ganti password.

`sql/migrasi-001-akun-workspace.sql` dites di PostgreSQL 16 lokal: dijalankan di atas `schema.sql` berisi data, data lama pindah ke workspace ADSY, aman dijalankan 2x, kode produk boleh sama di workspace berbeda.

## Belum dites

- Belum pernah jalan ke Supabase, Vercel, VPS, AI dan order ADSY yang asli.
- Jawaban AI sungguhan: seberapa rapi menulis `[KIRIM_GRATIS]` dan `[KIRIM_LINK_ORDER]`. Coba beberapa percakapan, lalu setel `api/_lib/prompt.js`.
- Customer yang chat dari nomor lain dari yang diisi di order ADSY tidak tersambung otomatis (order tetap bisa di-ACC, link dikirim ke nomor di form).
- Foto bukti tampil di QC hanya kalau link-nya bisa dibuka publik.

## Belum ada untuk versi jual (SaaS)

- Pembayaran langganan otomatis (sekarang aktivasi manual oleh superadmin).
- Pairing / scan QR nomor WA dari dashboard (sekarang session dibuat di VPS lalu dipasang superadmin).
- Lupa password lewat email. Sekarang: superadmin bisa bikin password sementara untuk owner (tombol di Semua Workspace); CS yang lupa dihapus lalu ditambah ulang oleh owner.
- Prompt AI dan pesan follow up masih bernada ebook resep / kuliner (`api/_lib/prompt.js`, `api/followup.js`); untuk niche lain sebaiknya dibuat bisa diatur per produk.
- Batas pemakaian AI / WA per workspace.

## Yang belum ada (dibanding Botwa)

- AI Insights dan Skema Promo.
- Upload / kirim gambar dan file dari Percakapan, edit / hapus pesan WA yang sudah terkirim.
- Jeda gabung pesan beruntun (debounce) dan transkrip voice note.
- Rekap harian ke grup (yang ada: notif per order masuk dan per ACC).
