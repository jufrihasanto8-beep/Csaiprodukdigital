-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 007: bukti transfer lewat chat WA
--  - orders.bukti_path: lokasi foto bukti TF di Storage (bucket privat "bukti-tf").
--    Halaman QC menampilkan lewat link bertanda tangan 1 jam, foto tidak publik.
--  - Bucket "bukti-tf" privat, maks 5 MB, hanya jpeg / png / webp.
--  Hanya menambah, tidak menghapus data. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
alter table public.orders add column if not exists bukti_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bukti-tf', 'bukti-tf', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
