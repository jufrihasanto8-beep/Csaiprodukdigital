-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 003: jam mulai QR Hubungkan WA
--  Dipakai cron /api/followup untuk mematikan sesi QR yang ditinggal
--  (belum di-scan lebih dari 10 menit). Hanya menambah 1 kolom. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
alter table public.products add column if not exists wa_qr_mulai timestamptz;  -- null = tidak sedang menunggu scan
create index if not exists products_wa_qr_mulai on public.products (wa_qr_mulai) where wa_qr_mulai is not null;
