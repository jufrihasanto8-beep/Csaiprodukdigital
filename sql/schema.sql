-- ══════════════════════════════════════════════════════════════════
--  Botwa Digital (ebook resep) — skema Supabase BARU
--  Jalankan sekali di SQL Editor project Supabase yang baru (bukan BotWa).
--  Semua tabel RLS ON tanpa policy: hanya API (service key) yang bisa baca/tulis.
--  File ebook tidak disimpan di sini: yang dikirim ke customer adalah LINK (mis. Google Drive).
-- ══════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── Produk digital: 1 produk = 1 nomor WA (wa_session_id) ──────────
create table if not exists public.products (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  nama               text not null,
  kode_orderadsy     text unique,               -- kode produk yang sama dengan di order ADSY
  aktif              boolean not null default true,
  wa_session_id      text unique,               -- session Baileys di VPS (1 nomor WA)
  paket              jsonb not null default '[]'::jsonb,
                     -- [{kode:'A', nama:'Paket 5 Resep', harga:99000, link:'https://...', prioritas:true, isi:'...'}]
  link_order         text,                      -- link form order ADSY untuk produk ini (dikirim bot ke lead CTWA)
  ebook_gratis       jsonb,                     -- {judul, link}
  gratis_otomatis_ctwa boolean not null default true,
  pesan_gratis       text not null default 'Ini ebook gratis buat kakak: *{judul}* 🎁
{link}
Semoga bermanfaat ya kak 🙏',
  pesan_pengantar    text not null default 'Halo kak {nama}, pembayarannya sudah kami cek ✅
Ini link *{paket}* kakak:
{link}
Simpan link-nya ya kak. Selamat mencoba 🙏',
  qc_group_jid       text,                      -- grup WA notif order masuk (opsional)
  recap_group_jid    text,                      -- grup WA rekap setelah ACC (opsional)
  product_knowledge  text,
  persona_cs_nama    text default 'Sari',
  persona_cs_gaya    text default 'ramah, semangat, paham usaha kuliner',
  ai_provider        text,                      -- null = Anthropic langsung; 'mwapi' / 'fableai'
  ai_api_key         text
);

create table if not exists public.customers (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  wa_number      text not null unique,          -- 62xxx (atau digit LID)
  reply_jid      text,
  nama           text,
  total_order    integer not null default 0,
  last_order_at  timestamptz
);

-- ── Percakapan: 1 customer x 1 produk ─────────────────────────────
create table if not exists public.conversations (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  product_id   uuid not null references public.products(id) on delete cascade,
  customer_id  uuid references public.customers(id) on delete set null,
  sumber       text not null default 'inbound',   -- ctwa | form | inbound
  status       text not null default 'baru',      -- baru | aktif | selesai
  state        jsonb not null default '{}'::jsonb,
  last_msg_at  timestamptz default now()
);
create index if not exists conversations_cust_prod on public.conversations (customer_id, product_id, created_at desc);

create table if not exists public.conv_messages (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  role             text not null,                 -- customer | ai | cs | sistem
  isi              text,
  wamid            text
);
create index if not exists conv_messages_conv on public.conv_messages (conversation_id, created_at);
create unique index if not exists conv_messages_wamid on public.conv_messages (wamid) where wamid is not null;

-- ── Order: berbayar (dari order ADSY, lewat QC) dan gratis (ebook gratis CTWA) ──
create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  product_id       uuid references public.products(id) on delete set null,
  customer_id      uuid references public.customers(id) on delete set null,
  conversation_id  uuid references public.conversations(id) on delete set null,
  jenis            text not null default 'berbayar',   -- berbayar | gratis
  orderadsy_id     text unique,                        -- order_id dari order ADSY (cegah dobel)
  paket_kode       text,
  paket_nama       text,
  link             text,                               -- link yang dikirim ke customer (diisi saat ACC)
  total            integer not null default 0,
  bukti_url        text,                               -- link foto bukti TF dari order ADSY
  catatan          text,                               -- mis. total beda dengan harga paket
  qc_status        text not null default 'pending',    -- pending | approved | rejected (gratis: approved)
  qc_note          text,
  qc_at            timestamptz,
  status_kirim     text not null default 'belum',      -- belum | terkirim | gagal
  kirim_error      text,
  kirim_coba       integer not null default 0,
  terkirim_at      timestamptz,
  customer_nama    text,
  customer_phone   text,
  product_nama     text
);
create index if not exists orders_qc on public.orders (qc_status, created_at desc);
create index if not exists orders_kirim on public.orders (status_kirim, qc_status);
create index if not exists orders_conv on public.orders (conversation_id);

-- ── Follow up log (1 FU per percakapan per hari) ──────────────────
create table if not exists public.followup_log (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  tahap            text not null,
  hari             date not null
);
create unique index if not exists followup_log_sehari on public.followup_log (conversation_id, hari);

alter table public.products      enable row level security;
alter table public.customers     enable row level security;
alter table public.conversations enable row level security;
alter table public.conv_messages enable row level security;
alter table public.orders        enable row level security;
alter table public.followup_log  enable row level security;
