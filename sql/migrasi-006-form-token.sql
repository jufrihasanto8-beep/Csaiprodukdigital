-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 006: Form Token per produk (order ADSY → csprodig)
--  - products.form_token: kode per produk, ditempel di kolom botwa_form_token produk order ADSY.
--    Order ADSY mengirim form ke /api/form-lead (atau /api/gmail) dengan format sama seperti ke Botwa.
--  - products.sapa_form / pesan_form: sapa customer di WA setelah order form masuk (opsional).
--  Hanya menambah kolom, tidak menghapus data. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
alter table public.products add column if not exists form_token text;
create unique index if not exists products_form_token on public.products (form_token) where form_token is not null;
alter table public.products add column if not exists sapa_form boolean not null default false;
alter table public.products add column if not exists pesan_form text;
