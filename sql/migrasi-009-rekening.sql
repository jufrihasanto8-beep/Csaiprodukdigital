-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 009: rekening pembayaran per workspace
--  - workspaces.rekening: daftar rekening [{bank, nomor, nama}], diisi owner di Pengaturan.
--    Bot mengirim daftar ini (dari sistem, bukan ditulis AI) waktu customer mau bayar.
--  Hanya menambah kolom, tidak menghapus data. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
alter table public.workspaces add column if not exists rekening jsonb not null default '[]'::jsonb;
