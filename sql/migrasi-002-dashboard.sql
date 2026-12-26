-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 002: dashboard gaya Botwa
--  (Percakapan / inbox, ambil alih CS, AI ON/OFF per chat, catatan pelanggan,
--   follow up per produk)
--
--  Jalankan SETELAH migrasi-001. Hanya MENAMBAH kolom/index, tidak menghapus apa pun.
--  Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════

-- ── Percakapan ────────────────────────────────────────────────────
-- status sekarang: baru | aktif | eskalasi (CS ambil alih) | selesai
alter table public.conversations add column if not exists ai_aktif       boolean not null default true;  -- false = bot diam, CS yang balas
alter table public.conversations add column if not exists last_preview   text;                            -- potongan pesan terakhir (untuk inbox)
alter table public.conversations add column if not exists last_role      text;                            -- customer | ai | cs | sistem
alter table public.conversations add column if not exists dibaca_at      timestamptz;                     -- terakhir dibuka di dashboard
alter table public.conversations add column if not exists eskalasi_at    timestamptz;
alter table public.conversations add column if not exists ditangani_oleh uuid references public.users(id) on delete set null;

-- Isi preview untuk percakapan lama dari pesan terakhirnya
update public.conversations c
set last_preview = left(m.isi, 200), last_role = m.role
from (
  select distinct on (conversation_id) conversation_id, isi, role
  from public.conv_messages
  order by conversation_id, created_at desc
) m
where m.conversation_id = c.id and c.last_preview is null;

create index if not exists conversations_ws_status on public.conversations (workspace_id, status);
create index if not exists conversations_ws_created on public.conversations (workspace_id, created_at desc);

-- ── Pesan: siapa CS yang mengirim (balasan manual) ────────────────
alter table public.conv_messages add column if not exists user_id uuid references public.users(id) on delete set null;

-- ── Pelanggan: catatan CS (ikut dibaca AI) ────────────────────────
alter table public.customers add column if not exists catatan text;
create index if not exists customers_ws_created on public.customers (workspace_id, created_at desc);

-- ── Produk: follow up otomatis bisa dimatikan per produk ─────────
alter table public.products add column if not exists followup_aktif boolean not null default true;

-- ── Hak akses: project Supabase baru tidak otomatis memberi grant ke service_role ──
grant select, insert, update, delete on all tables in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
