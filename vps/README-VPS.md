# Yang perlu dikerjakan di VPS

Botwa Digital memakai salinan gateway Baileys Botwa yang berjalan terpisah. Ebook dikirim sebagai **link** (teks biasa) lewat endpoint `/send`. Yang perlu: env gateway di Vercel + cron.

## 1. Nomor WA: Hubungkan WA dari dashboard
Gateway produk digital sudah terpisah dari Botwa (pm2 `prodig-gateway` di VPS, port 3300, daemon pm2 sendiri `pm2-prodig`).
Nomor WA dipasang owner workspace sendiri di **Pengaturan → Hubungkan WA** (scan QR). Tidak perlu ubah file di VPS per nomor.

Env Vercel yang wajib:
- `BAILEYS_URL` = alamat gateway produk digital (mis. `http://<ip-vps>:3300`, tanpa garis miring di akhir).
- `WEBHOOK_SECRET` = sama persis dengan `PRODIG_GATEWAY_SECRET` di VPS. Dipakai untuk semua panggilan ke gateway dan untuk cek webhook masuk.
- `WA_WEBHOOK_URL` (opsional) = tujuan webhook per sesi. Kosong = default gateway (`https://csprodig.com/api/webhook`).

Alur: dashboard → `/api/wa` (login, owner) → gateway `/session/start` (session id dibuat server, `pd_xxx`, disimpan di produk) → QR diambil server lewat `/qr-data/:id` → status `/session/status/:id`. Putuskan → `/session/stop` dengan `remove: true`, lalu session id dilepas dari produk. Secret tidak pernah dikirim ke browser.

Sesi QR yang belum di-scan dibatalkan otomatis: di dashboard setelah 5 menit atau waktu tab ditutup, dan oleh cron `/api/followup` kalau masih menunggu scan lebih dari 10 menit (butuh `sql/migrasi-003-wa-qr.sql`).

Superadmin masih bisa mengisi WA session id manual di halaman Semua Workspace kalau perlu.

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
