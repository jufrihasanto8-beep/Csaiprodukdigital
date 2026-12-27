# Yang perlu dikerjakan di VPS

Botwa Digital memakai salinan gateway Baileys Botwa yang berjalan terpisah. Ebook dikirim sebagai **link** (teks biasa) lewat endpoint `/send`. Yang perlu: env gateway di Vercel + cron.

## 1. Nomor WA: hubungkan sekali, pakai untuk banyak produk
Gateway produk digital sudah terpisah dari Botwa (pm2 `prodig-gateway` di VPS, port 3300, daemon pm2 sendiri `pm2-prodig`).
Owner workspace menambah nomor di **Pengaturan → Connect WhatsApp** (scan QR sekali), lalu memilih nomor itu di tiap produk. Tidak perlu ubah file di VPS per nomor. Butuh `sql/migrasi-005-satu-nomor-banyak-produk.sql` (tabel `wa_nomor`, kolom `products.wa_nomor_id` dan `products.ctwa_ad_ids`; sesi produk lama dipindah otomatis ke daftar nomor).

Env Vercel yang wajib:
- `BAILEYS_URL` = alamat gateway produk digital (mis. `http://<ip-vps>:3300`, tanpa garis miring di akhir).
- `WEBHOOK_SECRET` = sama persis dengan `PRODIG_GATEWAY_SECRET` di VPS. Dipakai untuk semua panggilan ke gateway dan untuk cek webhook masuk.
- `WA_WEBHOOK_URL` (opsional) = tujuan webhook per sesi. Kosong = default gateway (`https://csprodig.com/api/webhook`).

Alur: dashboard → `/api/wa` (login, owner) → gateway `/session/start` (session id dibuat server, `pd_xxx`, disimpan di `wa_nomor`) → QR diambil server lewat `/qr-data/:id` → status `/session/status/:id`. Produk yang memilih nomor itu mendapat salinan session id di `products.wa_session_id` (dipakai untuk kirim). Putuskan → `/session/stop` dengan `remove: true`, nomor & produk tetap tercatat dan bisa scan ulang. Hapus nomor → sesi berhenti dan nomor dilepas dari semua produk. Secret tidak pernah dikirim ke browser.

Chat masuk ke nomor yang dipakai beberapa produk dipasangkan ke produk lewat (`api/_lib/rute.js`):
1. ID iklan CTWA (`referral.ad_id`) yang diisi di produk,
2. percakapan customer yang sudah jelas produknya (termasuk dari form order ADSY),
3. order terakhir customer,
4. kalau belum ketahuan: AI pegang katalog semua produk nomor itu, menebak atau bertanya, lalu menulis `[PRODUK:n]`. Selama belum pasti tidak ada link order, ebook gratis atau follow-up. CS bisa memilih produk di Percakapan.

Satu session hanya boleh dipakai satu workspace (dicek di `/api/products` dan `/api/superadmin`).

QR yang belum di-scan dibatalkan otomatis: di dashboard setelah 5 menit atau waktu tab ditutup, dan oleh cron `/api/followup` kalau masih menunggu scan lebih dari 10 menit. Nomor baru yang belum pernah tersambung dan belum dipakai produk ikut dihapus.

Superadmin masih bisa mengisi WA session id manual di halaman Semua Workspace kalau perlu.

## 1a. Order ADSY → csprodig (Form Token per produk)
Sama seperti Botwa: tiap produk punya **Form Token** (Katalog & SOP → edit produk → tab Info, hanya pemilik). Di order ADSY, token ditempel di kolom `botwa_form_token` produknya, dan alamat kirimnya diarahkan ke `https://csprodig.com/api/form-lead` (alamat `/api/gmail` juga diterima, format sama persis dengan Botwa).

Body yang diterima: `{ form_token, nama, hp, alamat, produk, keluhan, order_id }`, opsional `paket`, `total`, `bukti_url` (https). Token boleh juga lewat header `x-form-token`. Token menentukan produk + workspace, jadi satu nomor WA untuk banyak produk tidak perlu menebak. Order masuk QC sebagai pending; kalau paket tidak dikirim dan produk punya lebih dari 1 paket, CS memilih paket (dan total) waktu ACC. `order_id` yang sama tidak bikin order dobel; tanpa `order_id`, kiriman ulang 10 menit untuk nomor & produk sama dianggap dobel.

Opsional per produk: "Sapa customer di WA" → cron `/api/followup` mengirim pesan sapa ±2 menit (paling lambat 1 putaran cron) setelah order masuk, hanya kalau customer belum chat duluan dan order masih pending. Butuh `sql/migrasi-006-form-token.sql`.

`/api/order-masuk` (Secret Order per workspace + `kode_produk`) tetap jalan seperti sebelumnya.

## 1a2. Bukti transfer lewat chat WA (cadangan tanpa order ADSY)
Kalau customer bilang sudah transfer, AI minta foto bukti dan menulis `[MINTA_BUKTI]`. Foto berikutnya (atau foto yang dibaca AI sebagai bukti transfer) disimpan di Supabase Storage bucket privat `bukti-tf` dan jadi order pending di QC. Nominal dibaca AI; kalau sama persis dengan harga satu paket, paket itu dipilih, kalau tidak CS memilih paket waktu ACC. Satu percakapan hanya punya satu order pending, foto berikutnya ditempel ke order itu. Butuh `sql/migrasi-007-bukti-tf-chat.sql`.

Gateway harus meneruskan foto di webhook sebagai `media_url` berisi `data:image/...;base64,...` (sama dengan worker Botwa). Kalau `media_url` kosong, order tetap dibuat (kalau bot sudah minta bukti) dengan catatan "Foto tidak terbaca dari WA".

## 1b. Kirim PDF
Paket (maks 10) dan ebook gratis (maks 3) bisa punya beberapa **File PDF** (Katalog & SOP). Waktu ACC / kirim ebook gratis, dashboard memanggil gateway `/send` dengan `document_url`, `file_name`, `mimetype: application/pdf`, `caption`, satu PDF per panggilan, berurutan. Gateway mengunduh file (maks 15 MB, link harus publik) lalu mengirimnya sebagai dokumen WA. Link (teks) dikirim dulu kalau diisi.

PDF yang sudah sampai dicatat di `orders.pdf_terkirim` (butuh `sql/migrasi-004-pdf-terkirim.sql`), jadi kirim ulang hanya mengirim yang belum. PDF baru tidak dimulai setelah 60 detik dalam satu panggilan (fungsi Vercel maks 180 detik, 1 PDF bisa sampai ~80 detik); sisanya dilanjut oleh tombol kirim ulang atau cron `/api/followup`. Ebook gratis tidak dilanjut: PDF yang tidak sempat dikirim dicatat di percakapan.

## 2. Batas pesan harian
- Di salinan repo, batas 50 pesan/hari (`MAX_OUTBOUND_PER_DAY`) hanya dihitung untuk pesan `is_outbound: true` (pesan pertama ke orang yang belum chat). Balasan ke customer yang sudah chat tidak memakai `is_outbound`.
- Satu order = 1 pesan berisi link. Ebook gratis = 1 pesan.
- Pesan yang memakai jatah outbound: notif "pesanan diterima" kalau `ORDER_MASUK_KIRIM_WA=1`, dan link ACC ke customer yang belum pernah chat (order dari form, customer belum buka WA). Cek apakah worker di VPS menghitung dengan cara yang sama.

## 3. Cron follow up + kirim ulang link
Tambahkan di crontab VPS (tiap 10 menit, 08.00–21.00 WIB; VPS memakai jam CET, sesuaikan):
```
*/10 * * * * curl -s "https://<domain-botwa-digital>/api/followup?secret=<CRON_SECRET>" > /dev/null
```
Cron ini juga mengirim ulang link order ACC yang gagal terkirim (mis. worker sempat mati).
