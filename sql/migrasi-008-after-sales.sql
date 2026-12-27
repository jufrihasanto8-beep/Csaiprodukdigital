-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 008: mode after-sales
--  - products.sop_after_sales: panduan bot setelah customer beli (poin penting ebook, cara pakai,
--    pertanyaan yang sering muncul). Dipakai di prompt AI begitu chat sudah closing.
--  Hanya menambah kolom, tidak menghapus data. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
alter table public.products add column if not exists sop_after_sales text;
