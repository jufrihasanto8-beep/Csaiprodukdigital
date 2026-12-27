-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 005: satu nomor WA untuk banyak produk
--  - wa_nomor: daftar nomor WA (sesi gateway) per workspace. Scan QR sekali per nomor.
--  - products.wa_nomor_id: produk memilih nomor dari daftar. products.wa_session_id tetap
--    dipakai untuk kirim (disalin dari nomor), tapi TIDAK unik lagi (banyak produk 1 nomor).
--  - products.ctwa_ad_ids: ID iklan CTWA yang mengarah ke produk ini.
--  - Nomor yang sudah tersambung per produk dipindah ke wa_nomor (tidak perlu scan ulang).
--  Hanya menambah / melonggarkan, tidak menghapus data. Aman dijalankan ulang.
-- ══════════════════════════════════════════════════════════════════
create table if not exists public.wa_nomor (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  session_id   text not null unique,          -- sesi Baileys di gateway produk digital
  label        text,                          -- nama bebas, mis. "CS Resep 1"
  nomor        text,                          -- nomor terakhir yang tersambung (62xxx), untuk tampilan
  qr_mulai     timestamptz                    -- sedang menunggu scan QR sejak (null = tidak)
);
create index if not exists wa_nomor_ws on public.wa_nomor (workspace_id);
alter table public.wa_nomor enable row level security;
grant select, insert, update, delete on public.wa_nomor to service_role;

alter table public.products add column if not exists wa_nomor_id uuid references public.wa_nomor(id) on delete set null;
alter table public.products add column if not exists ctwa_ad_ids text[] not null default '{}';
alter table public.products drop constraint if exists products_wa_session_id_key;
create index if not exists products_wa_session on public.products (wa_session_id) where wa_session_id is not null;

-- Pindahkan sesi lama (1 produk = 1 nomor) ke daftar nomor
insert into public.wa_nomor (workspace_id, session_id, label, qr_mulai)
  select distinct on (wa_session_id) workspace_id, wa_session_id, nama, wa_qr_mulai
  from public.products where wa_session_id is not null
  order by wa_session_id, created_at
on conflict (session_id) do nothing;
update public.products p set wa_nomor_id = n.id
  from public.wa_nomor n
  where p.wa_session_id = n.session_id and p.workspace_id = n.workspace_id and p.wa_nomor_id is null;
