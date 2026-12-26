-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital — migrasi 001: akun, workspace, tim, sesi login
--
--  Install baru  : jalankan sql/schema.sql dulu, lalu file ini.
--  Sudah jalan   : jalankan file ini saja (sekali) di SQL Editor Supabase.
--  Aman dijalankan ulang (pakai IF NOT EXISTS / ON CONFLICT).
--
--  Semua data yang sudah ada (produk, customer, chat, order) masuk ke
--  workspace bawaan "ADSY" (status aktif), jadi alur ADSY tetap jalan.
-- ══════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── Workspace: 1 bisnis pembeli = 1 workspace ─────────────────────
create table if not exists public.workspaces (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  nama               text not null,
  status             text not null default 'pending' check (status in ('pending', 'aktif', 'suspend')),
  aktif_at           timestamptz,
  owner_user_id      uuid,
  order_secret_hash  text unique                -- sha256 secret order milik workspace (secret aslinya tidak disimpan)
);

-- ── Akun login ────────────────────────────────────────────────────
create table if not exists public.users (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  email          text not null unique check (email = lower(email)),
  nama           text not null,
  password_hash  text not null,                 -- scrypt$N$r$p$salt$hash
  is_superadmin  boolean not null default false,
  gagal_login    integer not null default 0,
  kunci_sampai   timestamptz
);

do $$ begin
  alter table public.workspaces
    add constraint workspaces_owner_fk foreign key (owner_user_id) references public.users(id) on delete set null;
exception when duplicate_object then null; end $$;

-- ── Anggota workspace: owner / cs. 1 akun = 1 workspace ──────────
create table if not exists public.workspace_members (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  workspace_id  uuid not null references public.workspaces(id) on delete cascade,
  user_id       uuid not null unique references public.users(id) on delete cascade,
  role          text not null default 'cs' check (role in ('owner', 'cs'))
);
create index if not exists workspace_members_ws on public.workspace_members (workspace_id);

-- ── Sesi login (yang disimpan hanya sha256 token cookie) ─────────
create table if not exists public.sessions (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  user_id     uuid not null references public.users(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null
);
create index if not exists sessions_user on public.sessions (user_id);
create index if not exists sessions_exp on public.sessions (expires_at);

-- ── Workspace bawaan ADSY (id tetap, dipakai kode: WS_ADSY) ──────
insert into public.workspaces (id, nama, status, aktif_at)
values ('adadadad-0000-4000-8000-000000000001', 'ADSY', 'aktif', now())
on conflict (id) do nothing;

-- ── workspace_id di semua data bisnis ─────────────────────────────
alter table public.products      add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.customers     add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.conversations add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.orders        add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;

update public.products      set workspace_id = 'adadadad-0000-4000-8000-000000000001' where workspace_id is null;
update public.customers     set workspace_id = 'adadadad-0000-4000-8000-000000000001' where workspace_id is null;
update public.conversations set workspace_id = 'adadadad-0000-4000-8000-000000000001' where workspace_id is null;
update public.orders        set workspace_id = 'adadadad-0000-4000-8000-000000000001' where workspace_id is null;

alter table public.products      alter column workspace_id set not null;
alter table public.customers     alter column workspace_id set not null;
alter table public.conversations alter column workspace_id set not null;
alter table public.orders        alter column workspace_id set not null;

-- ── Unik per workspace (dulu unik global) ─────────────────────────
-- kode produk order: 2 bisnis boleh sama-sama punya kode "RSJ"
alter table public.products drop constraint if exists products_kode_orderadsy_key;
create unique index if not exists products_ws_kode on public.products (workspace_id, kode_orderadsy) where kode_orderadsy is not null;
-- nomor WA customer: nomor yang sama di 2 bisnis = 2 data customer
alter table public.customers drop constraint if exists customers_wa_number_key;
create unique index if not exists customers_ws_wa on public.customers (workspace_id, wa_number);
-- order_id dari sistem order: unik per workspace
alter table public.orders drop constraint if exists orders_orderadsy_id_key;
create unique index if not exists orders_ws_orderadsy on public.orders (workspace_id, orderadsy_id) where orderadsy_id is not null;
-- wa_session_id tetap unik global: 1 nomor WA di VPS hanya milik 1 produk

create index if not exists products_ws      on public.products (workspace_id);
create index if not exists conversations_ws on public.conversations (workspace_id, last_msg_at desc);
create index if not exists orders_ws        on public.orders (workspace_id, created_at desc);

-- ── RLS ON tanpa policy: hanya API (service key) yang bisa baca/tulis ──
alter table public.workspaces        enable row level security;
alter table public.users             enable row level security;
alter table public.workspace_members enable row level security;
alter table public.sessions          enable row level security;
