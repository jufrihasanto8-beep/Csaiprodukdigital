-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 004: banyak PDF per paket
--  orders.pdf_terkirim = daftar link PDF yang sudah sampai ke customer, supaya kirim ulang
--  (tombol / cron) hanya mengirim PDF yang belum sampai. Hanya menambah 1 kolom. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
alter table public.orders add column if not exists pdf_terkirim jsonb not null default '[]'::jsonb;
