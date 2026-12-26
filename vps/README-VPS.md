# Yang perlu dikerjakan di VPS

Botwa Digital memakai gateway Baileys yang sama dengan Botwa. Ebook dikirim sebagai **link** (teks biasa), jadi endpoint `/send` di VPS **tidak perlu diubah**. Yang perlu: nomor WA baru + tujuan webhook + cron.

## 1. Nomor WA khusus produk digital
1. Buat session/worker baru untuk nomor WA produk digital (cara sama seperti nomor CS Botwa).
2. Arahkan webhook pesan masuk session itu ke Vercel proyek baru:
   `https://<domain-botwa-digital>/api/webhook`
   - Salinan baileys-server di repo Botwa membaca `session-webhooks.json` (`{ "nama_session": "https://..." }`). Kalau worker di VPS memakai cara yang sama, cukup tambah 1 baris di file itu. Kalau tidak, set env webhook di worker nomor baru.
3. `WEBHOOK_SECRET` di Vercel proyek baru harus sama dengan secret yang dipakai worker VPS.
4. Isi nama session itu di dashboard Produk → **WA session id**.
5. Restart **hanya** worker nomor baru, bukan semua proses VPS.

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
