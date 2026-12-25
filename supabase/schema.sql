-- =====================================================================
--  ANONTALK - skema database Supabase (v2)
--  Cara pakai: Supabase > SQL Editor > New query > tempel SEMUA isi
--  file ini > Run.
--
--  * Project baru     : langsung jalankan.
--  * Sudah pakai v1   : jalankan saja, otomatis di-upgrade (data siswa
--                       dan pesan tetap aman; semua siswa lama diminta
--                       ganti password saat login berikutnya).
--  * Aman dijalankan berulang kali.
--
--  Prinsip keamanan:
--   * Semua tabel dikunci (RLS aktif, tanpa policy, hak akses dicabut).
--     Browser TIDAK bisa membaca tabel langsung, hanya memanggil fungsi.
--   * Fungsi untuk penerima TIDAK PERNAH mengembalikan identitas pengirim.
--   * Password disimpan sebagai hash bcrypt.
--   * Satu akun hanya punya satu sesi aktif. Kalau sesi masih aktif,
--     login dari perangkat lain ditolak dan diarahkan minta admin
--     reset password (QR) untuk memutus sesi lama.
--   * Supabase Realtime hanya mengirim sinyal ke channel privat milik sesi
--     sendiri (session:<token>); isi pesan tetap diambil lewat RPC.
--   * Reset password: admin membuat token acak sekali pakai (berlaku 3
--     menit untuk di-scan). Yang disimpan di database hanya hash-nya.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
--  ENKRIPSI ISI PESAN (di sisi server)
--  Isi pesan disimpan sebagai 'e1:<base64>' (AES-256, PGP simetris + MDC).
--  Kunci disimpan di Supabase Vault (nama: anontalk_msg_key). Bila Vault tidak ada
--  (mis. Postgres biasa), kunci memakai tabel terkunci public._app_keys.
--  Pesan lama yang masih teks biasa tetap terbaca (dibaca apa adanya) sampai
--  dienkripsi dengan supabase/enkripsi-pesan-lama.sql.
--  JANGAN hilangkan kuncinya: tanpa kunci, pesan terenkripsi tidak bisa dibuka lagi.
-- ---------------------------------------------------------------------
do $$ begin
  begin
    create extension if not exists supabase_vault;
  exception when others then
    null; -- Vault tidak tersedia: pakai tabel _app_keys
  end;
end $$;

create table if not exists public._app_keys (
  name  text primary key,
  value text not null
);

create or replace function public._msg_key()
returns text language plpgsql stable security definer
set search_path = public, extensions as $$
declare k text;
begin
  if to_regclass('vault.decrypted_secrets') is not null then
    execute $q$select decrypted_secret from vault.decrypted_secrets where name = 'anontalk_msg_key'$q$ into k;
  else
    select value into k from public._app_keys where name = 'msg_key';
  end if;
  if k is null then raise exception 'KUNCI_ENKRIPSI_TIDAK_ADA'; end if;
  return k;
end $$;

-- Membuat kunci acak bila belum ada. Aman dijalankan berulang (tidak menimpa kunci lama).
create or replace function public._ensure_msg_key()
returns text language plpgsql security definer
set search_path = public, extensions as $$
declare k text;
begin
  begin
    perform public._msg_key();
    return 'kunci sudah ada';
  exception when others then
    if sqlerrm <> 'KUNCI_ENKRIPSI_TIDAK_ADA' then raise; end if;
  end;
  k := encode(gen_random_bytes(32), 'hex');
  -- Pilih tempat penyimpanan sama seperti _msg_key(): Vault bila ada. (Signature create_secret di Supabase
  -- punya 4 argumen dengan default, jadi dipanggil dengan 3 argumen pertama saja.)
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select vault.create_secret($1, $2, $3)' using k, 'anontalk_msg_key', 'Kunci enkripsi isi pesan AnonTalk';
    return 'kunci dibuat di Vault';
  end if;
  insert into public._app_keys(name, value) values ('msg_key', k) on conflict do nothing;
  return 'kunci dibuat di tabel _app_keys';
end $$;

create or replace function public._enc(p_text text, p_key text)
returns text language sql immutable set search_path = public, extensions as $$
  select 'e1:' || encode(
    pgp_sym_encrypt_bytea(convert_to(p_text, 'UTF8'), p_key, 'cipher-algo=aes256, compress-algo=0, s2k-mode=1'),
    'base64')
$$;

create or replace function public._dec(p_text text, p_key text)
returns text language sql immutable set search_path = public, extensions as $$
  select case when p_text like 'e1:%'
              then convert_from(pgp_sym_decrypt_bytea(decode(substr(p_text, 4), 'base64'), p_key), 'UTF8')
              else p_text end
$$;

-- Sisa fitur avatar emoji (tidak dipakai lagi): bersihkan bila ada.
drop function if exists public._rand_avatar();
drop function if exists public._avatar_pool();

-- ---------------------------------------------------------------------
--  TABEL
-- ---------------------------------------------------------------------
create table if not exists public.students (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  username    text not null unique check (username ~ '^[a-z0-9]{2,20}$'),
  pass_hash   text not null,
  must_change boolean not null default true,
  is_admin    boolean not null default false,
  can_anon_chat boolean not null default false,
  disabled    boolean not null default false,
  created_at  timestamptz not null default now()
);
alter table public.students drop column if exists avatar;
-- Admin bisa menonaktifkan akun sementara (tidak bisa login, sesi diputus).
alter table public.students add column if not exists disabled boolean not null default false;
-- Izin khusus admin untuk ikut memakai halaman Pesan/chat sebagai pengirim anonim.
alter table public.students add column if not exists can_anon_chat boolean not null default false;

-- Upgrade dari v1: pin_hash -> pass_hash, tambah must_change
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'students' and column_name = 'pin_hash') then
    alter table public.students rename column pin_hash to pass_hash;
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'students' and column_name = 'must_change') then
    alter table public.students add column must_change boolean not null default true;
    update public.students set must_change = false where is_admin;
  end if;
end $$;

create table if not exists public.sessions (
  token      uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);
alter table public.sessions add column if not exists last_seen timestamptz not null default now();
create index if not exists sessions_expires_idx on public.sessions(expires_at);
drop index if exists public.sessions_student_idx;

-- Satu akun = satu sesi (satu perangkat). Sesi ganda dari versi lama
-- dibersihkan dengan menyisakan sesi terbaru tiap siswa, lalu dikunci di DB.
delete from public.sessions a
using public.sessions b
where a.student_id = b.student_id
  and (a.created_at < b.created_at
       or (a.created_at = b.created_at and a.token < b.token));
create unique index if not exists sessions_student_uq on public.sessions(student_id);

create table if not exists public.login_attempts (
  id         bigint generated always as identity primary key,
  username   text not null,
  created_at timestamptz not null default now()
);
create index if not exists login_attempts_idx on public.login_attempts(username, created_at);

create table if not exists public.alias_pool (
  name text primary key
);
alter table public.alias_pool drop column if exists emoji;

-- Satu percakapan = satu pasangan (pengirim -> penerima).
-- sender_id TIDAK PERNAH dikirim ke penerima. Penerima hanya lihat julukan.
create table if not exists public.conversations (
  id              uuid primary key default gen_random_uuid(),
  sender_id       uuid not null references public.students(id) on delete cascade,
  recipient_id    uuid not null references public.students(id) on delete cascade,
  alias           text not null,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  sender_fav      boolean not null default false,
  recipient_fav   boolean not null default false,
  unique (sender_id, recipient_id),
  check (sender_id <> recipient_id)
);
create index if not exists conversations_recipient_idx on public.conversations(recipient_id);
create index if not exists conversations_sender_idx on public.conversations(sender_id);
alter table public.conversations drop column if exists emoji;
-- Musik latar yang dipilih admin untuk percakapan itu (tautan file audio).
alter table public.conversations add column if not exists music_url text;
-- Favorit disimpan per peserta percakapan (pengirim & penerima punya status sendiri).
alter table public.conversations add column if not exists sender_fav boolean not null default false;
alter table public.conversations add column if not exists recipient_fav boolean not null default false;
-- Diarsipkan sepihak oleh admin: siswa penerima tidak bisa melihat pesan atau mengirim balasan.
alter table public.conversations add column if not exists archived_at timestamptz;

create table if not exists public.messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  author_id       uuid not null references public.students(id) on delete cascade,
  body            text not null check (char_length(body) between 1 and 8000),  -- isi terenkripsi lebih panjang dari teks asli; batas 1000 karakter dicek di app_post/app_start
  created_at      timestamptz not null default now(),
  read_at         timestamptz
);
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check
  check (char_length(body) between 1 and 8000);
create index if not exists messages_conv_idx on public.messages(conversation_id, id);
create index if not exists messages_author_idx on public.messages(author_id, created_at);
create index if not exists messages_unread_idx on public.messages(conversation_id) where read_at is null;

-- Balasan (reply) ke pesan lain di percakapan yang sama. Dikosongkan otomatis bila pesan asal terhapus.
alter table public.messages add column if not exists reply_to bigint references public.messages(id) on delete set null;
create index if not exists messages_reply_idx on public.messages(reply_to) where reply_to is not null;

-- Reaksi emoji: satu reaksi per siswa per pesan (heart, laugh, wow, like).
-- Identitas siswa TIDAK PERNAH dikirim ke klien; klien hanya tahu "reaksi saya" dan "reaksi lawan bicara".
create table if not exists public.message_reactions (
  message_id bigint not null references public.messages(id) on delete cascade,
  student_id uuid   not null references public.students(id) on delete cascade,
  kind       text   not null check (kind in ('heart','laugh','wow','like')),
  created_at timestamptz not null default now(),
  primary key (message_id, student_id)
);
create index if not exists message_reactions_student_idx on public.message_reactions(student_id, created_at);
alter table public.message_reactions enable row level security;
revoke all on table public.message_reactions from anon, authenticated;

drop table if exists public.reports cascade;

-- Token reset password (dari QR). Hanya hash yang disimpan.
create table if not exists public.reset_tokens (
  id         bigint generated always as identity primary key,
  student_id uuid not null references public.students(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,          -- batas waktu untuk SCAN (3 menit)
  claimed_at timestamptz,                   -- waktu QR di-scan
  claim_hash text,                          -- rahasia milik perangkat yang scan
  used_at    timestamptz,                   -- waktu password berhasil diganti
  created_at timestamptz not null default now()
);
create index if not exists reset_tokens_student_idx on public.reset_tokens(student_id);

-- Langganan Web Push (notifikasi saat browser/tab ditutup).
-- Terikat ke sesi aktif: saat sesi dihapus (logout / reset QR / diganti login baru),
-- langganan ikut terhapus otomatis (ON DELETE CASCADE).
create table if not exists public.push_subscriptions (
  id            bigint generated always as identity primary key,
  session_token uuid not null references public.sessions(token) on delete cascade,
  student_id    uuid not null references public.students(id) on delete cascade,
  endpoint      text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 2048),
  p256dh        text not null check (char_length(p256dh) between 16 and 256),
  auth          text not null check (char_length(auth) between 8 and 128),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists push_subs_student_idx on public.push_subscriptions(student_id);
create index if not exists push_subs_session_idx on public.push_subscriptions(session_token);

-- Konfigurasi internal Web Push (URL Edge Function + secret webhook).
-- Hanya diisi dari SQL Editor lewat public.configure_push(url, secret).
create table if not exists public.push_config (
  id           boolean primary key default true check (id),
  function_url text not null default '',
  secret       text not null default '',
  updated_at   timestamptz not null default now()
);

-- Pengumuman global untuk siswa (satu baris, id = true), diatur admin.
-- mode: daily = popup sekali sehari saat membuka halaman Pesan;
--       always = banner yang selalu tampil di halaman Pesan.
-- ends_at opsional: pengumuman otomatis berhenti tayang setelah waktu ini.
create table if not exists public.announcement (
  id         boolean primary key default true check (id),
  enabled    boolean not null default false,
  title      text not null default '' check (char_length(title) <= 60),
  body       text not null default '' check (char_length(body) <= 300),
  mode       text not null default 'daily' check (mode in ('daily', 'always')),
  ends_at    timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.announcement(id) values (true) on conflict (id) do nothing;

-- Julukan unik per penerima (jaga-jaga kalau ada dua kiriman bersamaan)
do $$
begin
  create unique index if not exists conversations_alias_uq on public.conversations(recipient_id, alias);
exception when others then
  raise notice 'Indeks julukan unik dilewati (ada data lama yang bentrok): %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------
--  KUNCI SEMUA TABEL
-- ---------------------------------------------------------------------
alter table public.students       enable row level security;
alter table public.sessions       enable row level security;
alter table public.login_attempts enable row level security;
alter table public.alias_pool     enable row level security;
alter table public.conversations  enable row level security;
alter table public.messages       enable row level security;
alter table public.reset_tokens       enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_config        enable row level security;
alter table public.announcement       enable row level security;
alter table public._app_keys          enable row level security;

revoke all on table public.students, public.sessions, public.login_attempts,
  public.alias_pool, public.conversations, public.messages,
  public.reset_tokens, public.push_subscriptions, public.push_config,
  public.announcement, public._app_keys
  from anon, authenticated;

-- Edge Function send-push memakai service_role untuk membaca/membersihkan langganan.
grant select, delete on table public.push_subscriptions to service_role;
grant select on table public.conversations, public.students to service_role;

insert into public.alias_pool(name) values
  ('Kucing Misterius'), ('Panda Rahasia'), ('Rubah Senyap'),
  ('Kodok Penyamar'), ('Burung Hantu'), ('Unicorn Gaib'),
  ('Kelinci Diam-diam'), ('Pinguin Anonim'), ('Koala Samar'),
  ('Dino Tersembunyi'), ('Alpaka Rahasia'), ('Lumba-lumba Gelap'),
  ('Hamster Penyelinap'), ('Beruang Bisik'), ('Gurita Samaran'),
  ('Singa Malu-malu'), ('Bebek Detektif'), ('Kura-kura Tenang')
on conflict (name) do nothing;

-- ---------------------------------------------------------------------
--  BERSIHKAN FUNGSI LAMA (v1) YANG TANDA TANGANNYA BERUBAH
-- ---------------------------------------------------------------------
drop function if exists public._me(uuid);
drop function if exists public._gen_pin();
drop function if exists public.app_thread(uuid, uuid);
drop function if exists public.app_set_music(uuid, uuid, text);
drop function if exists public.admin_reset_pin(uuid, uuid);
drop function if exists public.app_login(text, text);      -- parameter p_pin -> p_password
drop function if exists public.bootstrap_admin(text);      -- parameter p_pin -> p_password
drop function if exists public.app_report(uuid, bigint, text);
drop function if exists public.admin_dismiss_report(uuid, bigint);
drop function if exists public.admin_delete_message(uuid, bigint);  -- dihapus: admin tidak boleh menghapus pesan

-- ---------------------------------------------------------------------
--  FUNGSI INTERNAL (tidak bisa dipanggil dari browser)
-- ---------------------------------------------------------------------
create or replace function public._hash_tok(p text)
returns text language sql immutable
set search_path = public, extensions as $$
  select encode(digest(p, 'sha256'), 'hex');
$$;

-- Mengembalikan id siswa dari token sesi.
-- p_pending = true: boleh dipakai walau belum ganti password awal.
create or replace function public._me(p_token uuid, p_pending boolean default false)
returns uuid language plpgsql security definer
set search_path = public, extensions as $$
declare v uuid; mc boolean; dis boolean;
begin
  select s.id, s.must_change, s.disabled into v, mc, dis
    from sessions x join students s on s.id = x.student_id
   where x.token = p_token and x.expires_at > now();
  if v is null then raise exception 'SESI_HABIS'; end if;
  if dis then
    delete from sessions where token = p_token;
    raise exception 'SESI_HABIS';
  end if;

  update sessions set last_seen = now()
   where token = p_token and last_seen < now() - interval '1 minute';

  if mc and not p_pending then raise exception 'WAJIB_GANTI_PASSWORD'; end if;
  return v;
end $$;

create or replace function public._admin(p_token uuid)
returns uuid language plpgsql security definer
set search_path = public, extensions as $$
declare v uuid;
begin
  v := _me(p_token);
  if not exists (select 1 from students where id = v and is_admin) then
    raise exception 'BUKAN_ADMIN';
  end if;
  return v;
end $$;

-- Admin hanya boleh memakai RPC chat bila diberi izin khusus.
create or replace function public._require_chat(p_student uuid)
returns void language plpgsql stable security definer
set search_path = public, extensions as $$
begin
  if exists (select 1 from students
              where id = p_student and is_admin and not can_anon_chat) then
    raise exception 'CHAT_TIDAK_DIIZINKAN';
  end if;
end $$;

-- Password awal acak 8 karakter (tanpa huruf/angka yang mirip: 0 o 1 l i)
create or replace function public._gen_pass()
returns text language plpgsql volatile
set search_path = public, extensions as $$
declare
  chars text := 'abcdefghjkmnpqrstuvwxyz23456789';
  b bytea := gen_random_bytes(8);
  out text := '';
  i int;
begin
  for i in 0..7 loop
    out := out || substr(chars, 1 + (get_byte(b, i) % length(chars)), 1);
  end loop;
  return out;
end $$;

create or replace function public._validate_pass(p_pass text, p_username text)
returns void language plpgsql immutable
set search_path = public, extensions as $$
begin
  if p_pass is null or char_length(p_pass) < 8 then raise exception 'PASSWORD_PENDEK'; end if;
  if octet_length(p_pass) > 72 then raise exception 'PASSWORD_TERLALU_PANJANG'; end if;
  if p_pass !~ '[A-Z]' then raise exception 'PASSWORD_TANPA_KAPITAL'; end if;
  if p_pass !~ '[0-9]' then raise exception 'PASSWORD_TANPA_ANGKA'; end if;
  if p_pass !~ '[^A-Za-z0-9[:space:]]' then raise exception 'PASSWORD_TANPA_UNIK'; end if;
  if lower(p_pass) = lower(coalesce(p_username, '')) then raise exception 'PASSWORD_SAMA_USERNAME'; end if;
end $$;

create or replace function public._check_rate(p_student uuid)
returns void language plpgsql security definer
set search_path = public, extensions as $$
begin
  if (select count(*) from messages
       where author_id = p_student and created_at > now() - interval '1 minute') >= 30 then
    raise exception 'TERLALU_CEPAT';
  end if;
end $$;

-- ---------------------------------------------------------------------
--  LOGIN / SESI / GANTI PASSWORD
-- ---------------------------------------------------------------------
create or replace function public.app_login(p_username text, p_password text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  s students%rowtype;
  v_token uuid;
  v_user text := left(lower(trim(coalesce(p_username, ''))), 40);
begin
  delete from login_attempts where created_at < now() - interval '1 hour';

  if (select count(*) from login_attempts
       where username = v_user and created_at > now() - interval '10 minutes') >= 8 then
    return json_build_object('ok', false, 'error', 'TERLALU_BANYAK_PERCOBAAN');
  end if;

  select * into s from students where username = v_user for update;
  if not found or s.pass_hash <> crypt(coalesce(p_password, ''), s.pass_hash) then
    insert into login_attempts(username) values (v_user);
    return json_build_object('ok', false, 'error', 'LOGIN_GAGAL');
  end if;
  if s.disabled then
    return json_build_object('ok', false, 'error', 'AKUN_NONAKTIF');
  end if;

  delete from login_attempts where username = v_user;
  delete from sessions where expires_at < now();

  -- Masih dipakai di perangkat lain (terlihat dalam 3 menit terakhir): tolak.
  if exists (select 1 from sessions
              where student_id = s.id and last_seen > now() - interval '3 minutes') then
    return json_build_object('ok', false, 'error', 'AKUN_SEDANG_AKTIF');
  end if;

  -- Sesi lama yang sudah diam diganti oleh perangkat yang baru login.
  delete from sessions where student_id = s.id;
  insert into sessions(student_id) values (s.id) returning token into v_token;

  return json_build_object(
    'ok', true,
    'token', v_token,
    'me', json_build_object('id', s.id, 'name', s.name, 'is_admin', s.is_admin, 'can_anon_chat', s.can_anon_chat, 'must_change', s.must_change)
  );
end $$;

create or replace function public.app_me(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare v uuid := _me(p_token, true); s students%rowtype;
begin
  select * into s from students where id = v;
  return json_build_object('id', s.id, 'name', s.name, 'is_admin', s.is_admin, 'can_anon_chat', s.can_anon_chat, 'must_change', s.must_change);
end $$;

create or replace function public.app_logout(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
begin
  delete from sessions where token = p_token;
  return json_build_object('ok', true);
end $$;

-- Ganti password awal (wajib saat pertama kali masuk)
create or replace function public.app_set_password(p_token uuid, p_new text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare v uuid := _me(p_token, true); s students%rowtype;
begin
  select * into s from students where id = v for update;
  if not s.must_change then raise exception 'SUDAH_GANTI'; end if;
  perform _validate_pass(p_new, s.username);
  if s.pass_hash = crypt(p_new, s.pass_hash) then raise exception 'PASSWORD_HARUS_BEDA'; end if;

  update students set pass_hash = crypt(p_new, gen_salt('bf', 8)), must_change = false where id = v;
  delete from sessions where student_id = v and token <> p_token;
  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
--  RESET PASSWORD LEWAT QR (tanpa login)
-- ---------------------------------------------------------------------
-- Dipanggil halaman yang dibuka dari hasil scan QR. Mengklaim token:
-- hanya perangkat pertama yang berhasil scan yang bisa melanjutkan.
create or replace function public.reset_peek(p_token text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare r reset_tokens%rowtype; v_name text; v_claim text;
begin
  select * into r from reset_tokens where token_hash = _hash_tok(coalesce(p_token, '')) for update;
  if not found or r.used_at is not null then raise exception 'QR_TIDAK_VALID'; end if;
  if r.claimed_at is not null then raise exception 'QR_SUDAH_DIGUNAKAN'; end if;
  if r.expires_at <= now() then raise exception 'QR_KEDALUWARSA'; end if;
  if exists (select 1 from students where id = r.student_id and disabled) then
    raise exception 'AKUN_NONAKTIF';
  end if;

  v_claim := encode(gen_random_bytes(16), 'hex');
  update reset_tokens set claimed_at = now(), claim_hash = _hash_tok(v_claim) where id = r.id;
  select name into v_name from students where id = r.student_id;

  return json_build_object('name', v_name, 'claim', v_claim, 'seconds', 300);
end $$;

-- Siswa memasukkan password baru (maks 5 menit setelah scan). Langsung login.
create or replace function public.reset_apply(p_token text, p_claim text, p_new text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare r reset_tokens%rowtype; s students%rowtype; v_token uuid;
begin
  select * into r from reset_tokens where token_hash = _hash_tok(coalesce(p_token, '')) for update;
  if not found or r.used_at is not null or r.claimed_at is null
     or r.claim_hash is distinct from _hash_tok(coalesce(p_claim, '')) then
    raise exception 'QR_TIDAK_VALID';
  end if;
  if r.claimed_at + interval '5 minutes' <= now() then raise exception 'QR_KEDALUWARSA'; end if;

  select * into s from students where id = r.student_id for update;
  if s.disabled then raise exception 'AKUN_NONAKTIF'; end if;
  perform _validate_pass(p_new, s.username);

  update students set pass_hash = crypt(p_new, gen_salt('bf', 8)), must_change = false where id = s.id;
  delete from sessions where student_id = s.id;
  delete from login_attempts where username = s.username;
  update reset_tokens set used_at = now() where id = r.id;

  insert into sessions(student_id) values (s.id) returning token into v_token;
  return json_build_object(
    'ok', true,
    'token', v_token,
    'me', json_build_object('id', s.id, 'name', s.name, 'is_admin', s.is_admin, 'can_anon_chat', s.can_anon_chat, 'must_change', false)
  );
end $$;

-- ---------------------------------------------------------------------
--  REALTIME (Supabase Realtime Broadcast dari database)
-- ---------------------------------------------------------------------
-- Browser tetap tidak bisa membaca tabel. Perubahan dikirim sebagai sinyal
-- kecil ke channel privat "session:<token>" milik tiap sesi, lalu klien
-- mengambil data terbaru lewat RPC yang sudah menyaring identitas pengirim.
create or replace function public._realtime_session_ok()
returns boolean language plpgsql stable security definer
set search_path = public, extensions, realtime as $$
declare
  v_topic text := realtime.topic();
  v_token uuid;
begin
  if v_topic is null or left(v_topic, 8) <> 'session:' then return false; end if;
  begin
    v_token := substring(v_topic from 9)::uuid;
  exception when others then
    return false;
  end;
  return exists (
    select 1 from public.sessions s
     where s.token = v_token and s.expires_at > now()
  );
end $$;

create or replace function public._realtime_notify(p_student uuid, p_event text, p_payload jsonb)
returns void language plpgsql security definer
set search_path = public, extensions, realtime as $$
declare t uuid;
begin
  if to_regclass('realtime.messages') is null then return; end if;
  for t in select x.token from public.sessions x where x.student_id = p_student and x.expires_at > now() loop
    perform realtime.send(p_payload, p_event, 'session:' || t::text, true);
  end loop;
exception when others then
  -- Realtime bermasalah tidak boleh menggagalkan kirim/ubah pesan.
  null;
end $$;

create or replace function public._notify_message_insert()
returns trigger language plpgsql security definer
set search_path = public, extensions as $$
declare c conversations%rowtype;
begin
  select * into c from conversations where id = NEW.conversation_id;
  if found then
    perform _realtime_notify(c.sender_id, 'message', jsonb_build_object('conv', NEW.conversation_id));
    perform _realtime_notify(c.recipient_id, 'message', jsonb_build_object('conv', NEW.conversation_id));
  end if;
  return NEW;
end $$;

create or replace function public._notify_message_read()
returns trigger language plpgsql security definer
set search_path = public, extensions as $$
declare c conversations%rowtype;
begin
  if OLD.read_at is null and NEW.read_at is not null then
    select * into c from conversations where id = NEW.conversation_id;
    if found then
      perform _realtime_notify(c.sender_id, 'read', jsonb_build_object('conv', NEW.conversation_id));
      perform _realtime_notify(c.recipient_id, 'read', jsonb_build_object('conv', NEW.conversation_id));
    end if;
  end if;
  return NEW;
end $$;

create or replace function public._notify_session_end()
returns trigger language plpgsql security definer
set search_path = public, extensions, realtime as $$
begin
  if to_regclass('realtime.messages') is not null then
    perform realtime.send(jsonb_build_object('reason', 'session_end'), 'session', 'session:' || OLD.token::text, true);
  end if;
  return OLD;
exception when others then
  return OLD;
end $$;

do $$
begin
  if to_regclass('realtime.messages') is not null then
    -- RLS di realtime.messages sudah aktif bawaan Supabase; alter table justru
    -- bisa gagal karena tabel itu milik role internal. Cukup pasang policy-nya.
    execute 'drop policy if exists "anontalk sesi sendiri" on realtime.messages';
    execute 'create policy "anontalk sesi sendiri" on realtime.messages for select to anon, authenticated using (public._realtime_session_ok())';
  end if;
end $$;

drop trigger if exists messages_notify_ins on public.messages;
create trigger messages_notify_ins
  after insert on public.messages
  for each row execute function public._notify_message_insert();

drop trigger if exists messages_notify_read on public.messages;
create trigger messages_notify_read
  after update of read_at on public.messages
  for each row execute function public._notify_message_read();

drop trigger if exists sessions_notify_end on public.sessions;
create trigger sessions_notify_end
  after delete on public.sessions
  for each row execute function public._notify_session_end();

-- ---------------------------------------------------------------------
--  WEB PUSH (notifikasi saat browser/tab ditutup)
-- ---------------------------------------------------------------------
-- Aktifkan pg_net bila tersedia (di Supabase tersedia bawaan; dilewati
-- dengan aman pada Postgres lokal yang belum memasang pg_net).
do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'Ekstensi pg_net dilewati: %', sqlerrm;
end $$;

-- Simpan URL & secret Edge Function send-push. HANYA dari SQL Editor:
--   select public.configure_push('https://<ref>.supabase.co/functions/v1/send-push', '<secret>');
create or replace function public.configure_push(p_url text, p_secret text)
returns text language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_url text := trim(coalesce(p_url, ''));
  v_sec text := trim(coalesce(p_secret, ''));
begin
  if v_url = '' or v_url !~ '^https://' then
    raise exception 'URL Edge Function harus diawali https://';
  end if;
  if char_length(v_sec) < 16 then
    raise exception 'Secret minimal 16 karakter.';
  end if;
  insert into public.push_config(id, function_url, secret, updated_at)
  values (true, v_url, v_sec, now())
  on conflict (id) do update
    set function_url = excluded.function_url,
        secret = excluded.secret,
        updated_at = now();
  return 'Konfigurasi Web Push tersimpan.';
end $$;

-- Simpan/perbarui langganan push milik sesi aktif.
create or replace function public.app_push_save(
  p_token uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth text
)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  v_ep text := trim(coalesce(p_endpoint, ''));
  v_key text := trim(coalesce(p_p256dh, ''));
  v_auth text := trim(coalesce(p_auth, ''));
begin
  if v_ep !~ '^https://' or char_length(v_ep) > 2048 then
    raise exception 'PUSH_ENDPOINT_TIDAK_VALID';
  end if;
  if char_length(v_key) < 16 or char_length(v_key) > 256
     or char_length(v_auth) < 8 or char_length(v_auth) > 128 then
    raise exception 'PUSH_KUNCI_TIDAK_VALID';
  end if;

  insert into public.push_subscriptions(session_token, student_id, endpoint, p256dh, auth, updated_at)
  values (p_token, me, v_ep, v_key, v_auth, now())
  on conflict (endpoint) do update
    set session_token = excluded.session_token,
        student_id = excluded.student_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        updated_at = now();

  return json_build_object('ok', true);
end $$;

-- Hapus langganan push milik sesi/siswa saat notifikasi dimatikan atau logout.
create or replace function public.app_push_delete(p_token uuid, p_endpoint text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token, true);
begin
  delete from public.push_subscriptions
   where endpoint = trim(coalesce(p_endpoint, ''))
     and (session_token = p_token or student_id = me);
  return json_build_object('ok', true);
end $$;

-- Kirim sinyal push ke Edge Function hanya untuk PENERIMA pesan baru.
-- Identitas pengirim TIDAK PERNAH dikirim saat kind = 'in' (pakai alias).
create or replace function public._notify_message_push()
returns trigger language plpgsql security definer
set search_path = public, extensions as $$
declare
  cfg push_config%rowtype;
  c conversations%rowtype;
  v_target uuid;
  v_title text;
  v_body text;
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    return NEW;
  end if;

  select * into cfg from public.push_config where id = true;
  if not found or cfg.function_url = '' or cfg.secret = '' then
    return NEW;
  end if;

  select * into c from public.conversations where id = NEW.conversation_id;
  if not found then return NEW; end if;

  if NEW.author_id = c.sender_id then
    v_target := c.recipient_id;
    v_title := c.alias;
  else
    v_target := c.sender_id;
    select s.name into v_title from public.students s where s.id = c.recipient_id;
    v_title := coalesce(v_title, 'Balasan baru');
  end if;

  -- Jika penerima tidak punya langganan aktif, tidak perlu memanggil Edge Function.
  if not exists (
    select 1 from public.push_subscriptions ps
     where ps.student_id = v_target
  ) then
    return NEW;
  end if;

  v_body := public._dec(NEW.body, public._msg_key());
  v_body := case when char_length(v_body) > 120 then left(v_body, 119) || '…' else v_body end;

  perform net.http_post(
    url := cfg.function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', cfg.secret
    ),
    body := jsonb_build_object(
      'conv_id', NEW.conversation_id,
      'target_student_id', v_target,
      'title', v_title,
      'body', v_body
    ),
    timeout_milliseconds := 5000
  );
  return NEW;
exception when others then
  -- Gangguan push tidak boleh menggagalkan pengiriman pesan.
  return NEW;
end $$;

drop trigger if exists messages_notify_push on public.messages;
create trigger messages_notify_push
  after insert on public.messages
  for each row execute function public._notify_message_push();

-- Tandai / lepas favorit untuk percakapan milik sendiri.
create or replace function public.app_favorite(p_token uuid, p_conv uuid, p_on boolean)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  c conversations%rowtype;
  v_fav boolean := coalesce(p_on, false);
begin
  perform _require_chat(me);
  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;

  if c.sender_id = me then
    update conversations set sender_fav = v_fav where id = c.id;
  else
    update conversations set recipient_fav = v_fav where id = c.id;
  end if;
  return json_build_object('ok', true, 'favorite', v_fav);
end $$;

-- ---------------------------------------------------------------------
--  FUNGSI UNTUK SISWA
-- ---------------------------------------------------------------------
-- Pengumuman aktif untuk halaman Pesan. { active: false } bila tidak ada,
-- nonaktif, kosong, atau sudah melewati tanggal berakhir.
create or replace function public.app_announcement(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare a announcement%rowtype;
begin
  perform _me(p_token);
  select * into a from public.announcement
   where id = true and enabled
     and char_length(trim(body)) > 0
     and (ends_at is null or ends_at > now());
  if not found then
    return json_build_object('active', false);
  end if;
  return json_build_object(
    'active', true,
    'title', a.title,
    'body', a.body,
    'mode', a.mode,
    'ends_at', a.ends_at,
    'updated_at', a.updated_at
  );
end $$;

create or replace function public.app_students(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare me uuid := _me(p_token);
begin
  perform _require_chat(me);
  return coalesce((
    select json_agg(json_build_object(
             'id', s.id,
             'name', s.name,
             'conv_id', (select c.id from conversations c
                          where c.sender_id = me and c.recipient_id = s.id)
           ) order by s.name)
      from students s
     where s.id <> me and not s.is_admin
  ), '[]'::json);
end $$;

create or replace function public.app_start(p_token uuid, p_recipient uuid, p_body text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  r students%rowtype;
  c conversations%rowtype;
  v_body text := trim(coalesce(p_body, ''));
  v_alias text;
  n int;
begin
  perform _require_chat(me);
  if char_length(v_body) = 0 or char_length(v_body) > 1000 then
    raise exception 'PESAN_TIDAK_VALID';
  end if;
  if p_recipient = me then raise exception 'TIDAK_BISA_KE_DIRI_SENDIRI'; end if;

  select * into r from students where id = p_recipient;
  if not found or r.is_admin then raise exception 'PENERIMA_TIDAK_ADA'; end if;

  perform _check_rate(me);

  select * into c from conversations where sender_id = me and recipient_id = p_recipient;
  if not found then
    -- serialkan pemilihan julukan per penerima agar tidak bentrok
    perform pg_advisory_xact_lock(hashtext(p_recipient::text));

    select a.name into v_alias
      from alias_pool a
     where not exists (select 1 from conversations x
                        where x.recipient_id = p_recipient and x.alias = a.name)
     order by random() limit 1;
    if v_alias is null then
      n := (select count(*) from conversations where recipient_id = p_recipient) + 1;
      while exists (select 1 from conversations where recipient_id = p_recipient and alias = 'Anonim #' || n) loop
        n := n + 1;
      end loop;
      v_alias := 'Anonim #' || n;
    end if;

    insert into conversations(sender_id, recipient_id, alias)
    values (me, p_recipient, v_alias)
    on conflict (sender_id, recipient_id) do update set last_message_at = now()
    returning * into c;
  end if;
  if c.archived_at is not null then raise exception 'PERCAKAPAN_DIARSIPKAN'; end if;

  insert into messages(conversation_id, author_id, body) values (c.id, me, _enc(v_body, _msg_key()));
  update conversations set last_message_at = now() where id = c.id;

  return json_build_object('conversation_id', c.id);
end $$;

-- Ringkasan pesan yang dibalas (dipotong 140 karakter). mine = pesan itu milik saya.
-- Hanya "mine / bukan", tidak pernah identitas penulis.
drop function if exists public._reply_ref(bigint, uuid);
create or replace function public._reply_ref(p_id bigint, p_me uuid, p_key text default null)
returns json language sql stable security definer
set search_path = public, extensions as $$
  select json_build_object('id', r.id, 'body', left(_dec(r.body, coalesce(p_key, _msg_key())), 140), 'mine', (r.author_id = p_me))
    from messages r where r.id = p_id
$$;

-- Versi lama (3 argumen) diganti versi dengan p_reply_to opsional.
drop function if exists public.app_post(uuid, uuid, text);
create or replace function public.app_post(p_token uuid, p_conv uuid, p_body text, p_reply_to bigint default null)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  c conversations%rowtype;
  v_body text := trim(coalesce(p_body, ''));
begin
  perform _require_chat(me);
  if char_length(v_body) = 0 or char_length(v_body) > 1000 then
    raise exception 'PESAN_TIDAK_VALID';
  end if;

  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;
  if c.archived_at is not null then raise exception 'PERCAKAPAN_DIARSIPKAN'; end if;

  -- balasan hanya boleh ke pesan di percakapan yang sama
  if p_reply_to is not null
     and not exists (select 1 from messages where id = p_reply_to and conversation_id = c.id) then
    raise exception 'PESAN_TIDAK_ADA';
  end if;

  perform _check_rate(me);

  insert into messages(conversation_id, author_id, body, reply_to)
  values (c.id, me, _enc(v_body, _msg_key()), p_reply_to);
  update conversations set last_message_at = now() where id = c.id;

  return json_build_object('ok', true);
end $$;

-- Daftar percakapan (ringan: preview dipotong 80 karakter)
--   kind = 'in'  -> saya penerima, judul = julukan (pengirim rahasia)
--   kind = 'out' -> saya pengirim, judul = nama asli penerima
create or replace function public.app_inbox(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  k text := _msg_key();
  v_admin boolean;
begin
  perform _require_chat(me);
  select exists(select 1 from students where id = me and is_admin) into v_admin;
  return coalesce((
    select json_agg(t order by t.last_message_at desc)
      from (
        select c.id,
               case when c.recipient_id = me then 'in' else 'out' end as kind,
               case when c.recipient_id = me then c.alias else rs.name end as title,
               c.last_message_at,
               case when c.archived_at is not null and not v_admin then null
                    else left(_dec(lm.body, k), 80) end as preview,
               case when c.archived_at is not null and not v_admin then null
                    else (lm.author_id = me) end as last_mine,
               (case when c.recipient_id = me then c.recipient_fav else c.sender_fav end) as favorite,
               (c.archived_at is not null) as archived,
               (case when c.archived_at is not null then 0 else
                 (select count(*) from messages m
                   where m.conversation_id = c.id and m.author_id <> me and m.read_at is null)
               end) as unread
          from conversations c
          join students rs on rs.id = c.recipient_id
          left join lateral (
            select m.body, m.author_id from messages m
             where m.conversation_id = c.id order by m.id desc limit 1
          ) lm on true
         where c.sender_id = me or c.recipient_id = me
      ) t
  ), '[]'::json);
end $$;

-- Isi percakapan.
--   * p_after = 0, p_before = null : ambil 100 pesan terakhir (muat awal).
--   * p_after > 0                  : ambil pesan baru (hemat data).
--   * p_before > 0                 : ambil 50 pesan lebih lama sebelum id tsb.
-- peer_read = id pesan SAYA terbaru yang sudah dibaca lawan bicara.
drop function if exists public.app_thread(uuid, uuid, bigint);
create or replace function public.app_thread(
  p_token uuid,
  p_conv uuid,
  p_after bigint default 0,
  p_before bigint default null
)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  k text := _msg_key();
  c conversations%rowtype;
  v_title text;
  v_msgs json := '[]'::json;
  v_has_more boolean := null;
  v_count int := 0;
  v_admin boolean;
  v_archived boolean;
begin
  perform _require_chat(me);
  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;

  v_archived := c.archived_at is not null;
  select exists(select 1 from students where id = me and is_admin) into v_admin;

  v_title := case when c.recipient_id = me then c.alias
                  else (select name from students where id = c.recipient_id) end;

  -- Diarsipkan: siswa penerima tidak bisa melihat isi percakapan sama sekali.
  if v_archived and not v_admin then
    return json_build_object(
      'conv', json_build_object(
        'id', c.id,
        'kind', case when c.recipient_id = me then 'in' else 'out' end,
        'title', v_title,
        'favorite', (case when c.recipient_id = me then c.recipient_fav else c.sender_fav end),
        'music', null,
        'archived', true
      ),
      'peer_read', 0,
      'has_more', false,
      'messages', '[]'::json,
      'reactions', '[]'::json
    );
  end if;

  if p_before is null and not v_archived then
    update messages set read_at = now()
     where conversation_id = c.id and author_id <> me and read_at is null;
  end if;

  if p_before is not null and p_before > 0 then
    with raw as (
      select m.id, m.body, m.created_at, (m.author_id = me) as mine, m.reply_to,
             row_number() over (order by m.id desc) as rn
        from messages m
       where m.conversation_id = c.id and m.id < p_before
       order by m.id desc
       limit 51
    )
    select count(*),
           coalesce(json_agg(json_build_object('id', r.id, 'body', _dec(r.body, k), 'created_at', r.created_at, 'mine', r.mine, 'reply', _reply_ref(r.reply_to, me, k)) order by r.id) filter (where r.rn <= 50), '[]'::json)
      into v_count, v_msgs
      from raw r;
    v_has_more := v_count > 50;
  elsif coalesce(p_after, 0) = 0 then
    with raw as (
      select m.id, m.body, m.created_at, (m.author_id = me) as mine, m.reply_to,
             row_number() over (order by m.id desc) as rn
        from messages m
       where m.conversation_id = c.id
       order by m.id desc
       limit 101
    )
    select count(*),
           coalesce(json_agg(json_build_object('id', r.id, 'body', _dec(r.body, k), 'created_at', r.created_at, 'mine', r.mine, 'reply', _reply_ref(r.reply_to, me, k)) order by r.id) filter (where r.rn <= 100), '[]'::json)
      into v_count, v_msgs
      from raw r;
    v_has_more := v_count > 100;
  else
    select coalesce(json_agg(x order by x.id), '[]'::json)
      into v_msgs
      from (
        select m.id, _dec(m.body, k) as body, m.created_at, (m.author_id = me) as mine, _reply_ref(m.reply_to, me, k) as reply
          from messages m
         where m.conversation_id = c.id and m.id > p_after
         order by m.id asc
         limit 100
      ) x;
  end if;

  return json_build_object(
    'conv', json_build_object(
      'id', c.id,
      'kind', case when c.recipient_id = me then 'in' else 'out' end,
      'title', v_title,
      'favorite', (case when c.recipient_id = me then c.recipient_fav else c.sender_fav end),
      -- musik latar yang dipilih admin untuk percakapan ini (null = tidak ada)
      'music', c.music_url,
      'archived', v_archived
    ),
    'peer_read', coalesce((select max(m.id) from messages m
                            where m.conversation_id = c.id and m.author_id = me
                              and m.read_at is not null), 0),
    'has_more', v_has_more,
    'messages', v_msgs,
    -- reaksi untuk percakapan ini; m = id pesan, k = jenis, mine = reaksi saya (tanpa identitas siapa pun)
    'reactions', coalesce((
      select json_agg(json_build_object('m', r.message_id, 'k', r.kind, 'mine', (r.student_id = me)))
        from (
          select x.message_id, x.kind, x.student_id
            from message_reactions x
            join messages mm on mm.id = x.message_id
           where mm.conversation_id = c.id
           order by x.message_id desc
           limit 400
        ) r
    ), '[]'::json)
  );
end $$;

-- ---------------------------------------------------------------------
--  MUSIK LATAR (dipilih admin, didengar siswa)
-- ---------------------------------------------------------------------
-- Admin berizin chat bisa memasang satu tautan audio untuk percakapan miliknya.
-- Siswa mendengarnya pelan saat membuka percakapan. String kosong = hapus musik.
create or replace function public.app_set_music(p_token uuid, p_conv uuid, p_url text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  c conversations%rowtype;
  v text := btrim(coalesce(p_url, ''));
begin
  perform _require_chat(me);
  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;
  if v = '' then
    v := null;
  else
    if length(v) > 500 then raise exception 'MUSIK_TIDAK_VALID'; end if;
    -- hanya tautan https langsung ke file audio
    if v !~* '^https://[^\s]+$' then raise exception 'MUSIK_TIDAK_VALID'; end if;
  end if;
  update conversations set music_url = v where id = c.id;
  return json_build_object('music', v);
end $$;

-- ---------------------------------------------------------------------
--  REAKSI EMOJI
-- ---------------------------------------------------------------------
-- Sinyal kecil "react" ke kedua peserta percakapan (hanya ID percakapan).
create or replace function public._notify_reaction()
returns trigger language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_msg bigint;
  c conversations%rowtype;
begin
  if TG_OP = 'DELETE' then v_msg := OLD.message_id; else v_msg := NEW.message_id; end if;
  select cv.* into c
    from messages m join conversations cv on cv.id = m.conversation_id
   where m.id = v_msg;
  if found then
    perform _realtime_notify(c.sender_id, 'react', jsonb_build_object('conv', c.id));
    perform _realtime_notify(c.recipient_id, 'react', jsonb_build_object('conv', c.id));
  end if;
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
exception when others then
  if TG_OP = 'DELETE' then return OLD; end if;
  return NEW;
end $$;

drop trigger if exists reactions_notify on public.message_reactions;
create trigger reactions_notify
  after insert or update or delete on public.message_reactions
  for each row execute function public._notify_reaction();

-- p_kind kosong = hapus reaksi saya. Selain itu: pasang / ganti reaksi saya.
create or replace function public.app_react(p_token uuid, p_conv uuid, p_msg bigint, p_kind text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  c conversations%rowtype;
  v_kind text := lower(trim(coalesce(p_kind, '')));
begin
  perform _require_chat(me);
  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;
  if c.archived_at is not null then raise exception 'PERCAKAPAN_DIARSIPKAN'; end if;

  if not exists (select 1 from messages where id = p_msg and conversation_id = c.id) then
    raise exception 'PESAN_TIDAK_ADA';
  end if;

  if v_kind = '' then
    delete from message_reactions where message_id = p_msg and student_id = me;
    return json_build_object('ok', true);
  end if;

  if v_kind not in ('heart','laugh','wow','like') then raise exception 'REAKSI_TIDAK_VALID'; end if;

  if (select count(*) from message_reactions
       where student_id = me and created_at > now() - interval '1 minute') >= 60 then
    raise exception 'TERLALU_CEPAT';
  end if;

  insert into message_reactions(message_id, student_id, kind)
  values (p_msg, me, v_kind)
  on conflict (message_id, student_id) do update set kind = excluded.kind, created_at = now();

  return json_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------
--  FUNGSI UNTUK ADMIN
-- ---------------------------------------------------------------------
-- Arsipkan / buka arsip percakapan secara sepihak (khusus admin berizin chat).
-- Saat diarsipkan: siswa penerima tidak bisa melihat pesan lama maupun mengirim balasan.
create or replace function public.admin_archive_chat(p_token uuid, p_conv uuid, p_archived boolean)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  c conversations%rowtype;
  v boolean := coalesce(p_archived, false);
begin
  perform _require_chat(me);
  if not exists (select 1 from students where id = me and is_admin) then
    raise exception 'BUKAN_ADMIN';
  end if;

  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;

  update conversations
     set archived_at = case when v then now() else null end
   where id = c.id;

  perform _realtime_notify(c.sender_id, 'archive', jsonb_build_object('conv', c.id));
  perform _realtime_notify(c.recipient_id, 'archive', jsonb_build_object('conv', c.id));

  return json_build_object('ok', true, 'archived', v);
end $$;

create or replace function public.admin_overview(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
begin
  perform _admin(p_token);
  return json_build_object(
    'stats', json_build_object(
      'students',      (select count(*) from students where not is_admin),
      'conversations', (select count(*) from conversations),
      'messages',      (select count(*) from messages)
    ),
    'students', coalesce((
      select json_agg(json_build_object(
               'id', s.id, 'name', s.name, 'username', s.username,
               'pending', s.must_change, 'disabled', s.disabled
             ) order by s.name)
        from students s where not s.is_admin
    ), '[]'::json),
    'announcement', (
      select json_build_object(
        'enabled', a.enabled,
        'active', a.enabled and char_length(trim(a.body)) > 0 and (a.ends_at is null or a.ends_at > now()),
        'title', a.title,
        'body', a.body,
        'mode', a.mode,
        'ends_at', a.ends_at,
        'updated_at', a.updated_at
      ) from public.announcement a where a.id
    )
  );
end $$;

-- Tambah banyak siswa. Mengembalikan username + password awal (tampil sekali!)
create or replace function public.admin_add_students(p_token uuid, p_names text[])
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  n text; base text; cand text; i int; pw text;
  out_rows jsonb := '[]'::jsonb;
begin
  perform _admin(p_token);
  if p_names is null or coalesce(array_length(p_names, 1), 0) = 0 then
    raise exception 'DAFTAR_KOSONG';
  end if;
  if array_length(p_names, 1) > 100 then raise exception 'TERLALU_BANYAK'; end if;

  foreach n in array p_names loop
    n := left(trim(coalesce(n, '')), 60);
    continue when n = '';

    base := left(lower(regexp_replace(split_part(n, ' ', 1), '[^a-zA-Z0-9]', '', 'g')), 12);
    if char_length(base) < 2 then base := 'siswa'; end if;

    cand := base; i := 1;
    while exists (select 1 from students where username = cand) loop
      i := i + 1;
      cand := base || i;
    end loop;

    pw := _gen_pass();
    insert into students(name, username, pass_hash, must_change)
    values (n, cand, crypt(pw, gen_salt('bf', 8)), true);

    out_rows := out_rows || jsonb_build_object('name', n, 'username', cand, 'password', pw);
  end loop;

  return out_rows::json;
end $$;

-- Admin membuat QR reset untuk satu siswa. QR berlaku 3 menit untuk di-scan.
-- Password lama TIDAK berubah sampai siswa benar-benar menyimpan password baru.
create or replace function public.admin_start_reset(p_token uuid, p_student uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare v_name text; v_disabled boolean; raw text;
begin
  perform _admin(p_token);
  select name, disabled into v_name, v_disabled from students where id = p_student and not is_admin;
  if not found then raise exception 'SISWA_TIDAK_ADA'; end if;
  if v_disabled then raise exception 'AKUN_NONAKTIF'; end if;

  delete from reset_tokens where created_at < now() - interval '1 day';
  delete from reset_tokens where student_id = p_student and used_at is null;

  raw := encode(gen_random_bytes(16), 'hex');
  insert into reset_tokens(student_id, token_hash, expires_at)
  values (p_student, _hash_tok(raw), now() + interval '3 minutes');

  return json_build_object('token', raw, 'expires_in', 180, 'name', v_name);
end $$;

-- Status QR untuk ditampilkan di layar admin: waiting | scanned | done | expired
create or replace function public.admin_reset_status(p_token uuid, p_reset text)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare r reset_tokens%rowtype; st text;
begin
  perform _admin(p_token);
  select * into r from reset_tokens where token_hash = _hash_tok(coalesce(p_reset, ''));
  if not found then return json_build_object('state', 'expired'); end if;
  st := case
    when r.used_at is not null then 'done'
    when r.claimed_at is not null and r.claimed_at + interval '5 minutes' > now() then 'scanned'
    when r.claimed_at is null and r.expires_at > now() then 'waiting'
    else 'expired' end;
  return json_build_object('state', st);
end $$;

-- Nyalakan / nonaktifkan akun siswa. Saat dinonaktifkan: sesi HP diputus,
-- tidak bisa login, dan QR reset ditolak. Chat dari teman tetap tersimpan.
create or replace function public.admin_set_disabled(p_token uuid, p_student uuid, p_disabled boolean)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare v_user text;
begin
  perform _admin(p_token);
  select username into v_user from students where id = p_student and not is_admin for update;
  if not found then raise exception 'SISWA_TIDAK_ADA'; end if;

  if coalesce(p_disabled, false) then
    update students set disabled = true where id = p_student;
    delete from sessions where student_id = p_student;
    delete from reset_tokens where student_id = p_student and used_at is null;
    delete from login_attempts where username = v_user;
  else
    update students set disabled = false where id = p_student;
  end if;
  return json_build_object('ok', true, 'disabled', coalesce(p_disabled, false));
end $$;

-- Atur pengumuman global untuk siswa. Boleh simpan dalam keadaan nonaktif
-- (mis. untuk menyimpan draf) atau matikan tanpa menghapus isinya.
create or replace function public.admin_save_announcement(
  p_token uuid,
  p_enabled boolean,
  p_title text,
  p_body text,
  p_mode text,
  p_ends_at timestamptz
)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_enabled boolean := coalesce(p_enabled, false);
  v_title text := trim(coalesce(p_title, ''));
  v_body text := trim(coalesce(p_body, ''));
  v_mode text := lower(trim(coalesce(p_mode, '')));
begin
  perform _admin(p_token);
  if v_mode = '' then v_mode := 'daily'; end if;
  if v_mode not in ('daily', 'always') then raise exception 'MODE_PENGUMUMAN_TIDAK_VALID'; end if;
  if char_length(v_title) > 60 then raise exception 'JUDUL_PENGUMUMAN_TERLALU_PANJANG'; end if;
  if char_length(v_body) > 300 then raise exception 'PENGUMUMAN_TERLALU_PANJANG'; end if;
  if v_enabled and char_length(v_body) = 0 then raise exception 'PENGUMUMAN_KOSONG'; end if;
  if v_enabled and p_ends_at is not null and p_ends_at <= now() then
    raise exception 'TANGGAL_PENGUMUMAN_SUDAH_LEWAT';
  end if;

  update public.announcement
     set enabled = v_enabled,
         title = v_title,
         body = v_body,
         mode = v_mode,
         ends_at = p_ends_at,
         updated_at = now()
   where id = true;
  if not found then
    insert into public.announcement(id, enabled, title, body, mode, ends_at, updated_at)
    values (true, v_enabled, v_title, v_body, v_mode, p_ends_at, now());
  end if;

  return json_build_object('ok', true, 'enabled', v_enabled);
end $$;

create or replace function public.admin_delete_student(p_token uuid, p_student uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
begin
  perform _admin(p_token);
  delete from students where id = p_student and not is_admin;
  if not found then raise exception 'SISWA_TIDAK_ADA'; end if;
  return json_build_object('ok', true);
end $$;

-- Membuat akun admin pertama. HANYA dari SQL Editor.
-- Pemakaian:  select public.bootstrap_admin('PASSWORD-ADMIN-KAMU');
create or replace function public.bootstrap_admin(p_password text)
returns text language plpgsql security definer
set search_path = public, extensions as $$
begin
  if exists (select 1 from students where is_admin) then
    raise exception 'Admin sudah ada. Jika lupa password admin: hapus baris admin di Table Editor (tabel students), lalu jalankan ini lagi.';
  end if;
  if char_length(coalesce(p_password, '')) < 8 then
    raise exception 'Password admin minimal 8 karakter.';
  end if;
  insert into students(name, username, pass_hash, is_admin, must_change)
  values ('Admin', 'admin', crypt(p_password, gen_salt('bf', 10)), true, false);
  return 'Admin dibuat. Login dengan username: admin';
end $$;

-- ---------------------------------------------------------------------
--  HAK AKSES FUNGSI
-- ---------------------------------------------------------------------
revoke execute on function public._hash_tok(text)                    from public, anon, authenticated;
revoke execute on function public._me(uuid, boolean)                 from public, anon, authenticated;
revoke execute on function public._admin(uuid)                       from public, anon, authenticated;
revoke execute on function public._require_chat(uuid)                from public, anon, authenticated;
revoke execute on function public._gen_pass()                        from public, anon, authenticated;
revoke execute on function public._validate_pass(text, text)         from public, anon, authenticated;
revoke execute on function public._check_rate(uuid)                  from public, anon, authenticated;
revoke execute on function public._reply_ref(bigint, uuid, text)      from public, anon, authenticated;
revoke execute on function public._msg_key()                          from public, anon, authenticated;
revoke execute on function public._ensure_msg_key()                   from public, anon, authenticated;
revoke execute on function public._enc(text, text)                    from public, anon, authenticated;
revoke execute on function public._dec(text, text)                    from public, anon, authenticated;
revoke execute on function public.bootstrap_admin(text)              from public, anon, authenticated;
revoke execute on function public.configure_push(text, text)         from public, anon, authenticated;
revoke execute on function public._realtime_notify(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public._notify_message_insert()           from public, anon, authenticated;
revoke execute on function public._notify_message_read()             from public, anon, authenticated;
revoke execute on function public._notify_session_end()              from public, anon, authenticated;
revoke execute on function public._notify_message_push()             from public, anon, authenticated;
revoke execute on function public._notify_reaction()                 from public, anon, authenticated;
revoke execute on function public._realtime_session_ok()             from public;
grant execute on function public._realtime_session_ok()              to anon, authenticated;

grant execute on function public.app_login(text, text)                  to anon, authenticated;
grant execute on function public.app_me(uuid)                           to anon, authenticated;
grant execute on function public.app_logout(uuid)                       to anon, authenticated;
grant execute on function public.app_set_password(uuid, text)           to anon, authenticated;
grant execute on function public.reset_peek(text)                       to anon, authenticated;
grant execute on function public.reset_apply(text, text, text)          to anon, authenticated;
grant execute on function public.app_students(uuid)                     to anon, authenticated;
grant execute on function public.app_start(uuid, uuid, text)            to anon, authenticated;
grant execute on function public.app_post(uuid, uuid, text, bigint)     to anon, authenticated;
grant execute on function public.app_inbox(uuid)                        to anon, authenticated;
grant execute on function public.app_thread(uuid, uuid, bigint, bigint) to anon, authenticated;
grant execute on function public.app_set_music(uuid, uuid, text)        to anon, authenticated;
grant execute on function public.app_favorite(uuid, uuid, boolean)       to anon, authenticated;
grant execute on function public.app_react(uuid, uuid, bigint, text)     to anon, authenticated;
grant execute on function public.app_push_save(uuid, text, text, text)  to anon, authenticated;
grant execute on function public.app_push_delete(uuid, text)            to anon, authenticated;
grant execute on function public.app_announcement(uuid)                 to anon, authenticated;
grant execute on function public.admin_overview(uuid)                   to anon, authenticated;
grant execute on function public.admin_archive_chat(uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.admin_add_students(uuid, text[])       to anon, authenticated;
grant execute on function public.admin_start_reset(uuid, uuid)          to anon, authenticated;
grant execute on function public.admin_reset_status(uuid, text)         to anon, authenticated;
grant execute on function public.admin_set_disabled(uuid, uuid, boolean) to anon, authenticated;
grant execute on function public.admin_save_announcement(uuid, boolean, text, text, text, timestamptz) to anon, authenticated;
grant execute on function public.admin_delete_student(uuid, uuid)       to anon, authenticated;

-- =====================================================================
--  FITUR "PESAN DITANDAI" (story gabungan lintas percakapan).
--  Jalankan SEKALI di Supabase SQL Editor. Aman diulang.
--  Yang disimpan hanya id pesan (bukan salinan isi), jadi pesan tetap terenkripsi.
-- =====================================================================
create table if not exists public.marked_messages (
  student_id uuid        not null references public.students(id) on delete cascade,
  message_id bigint      not null references public.messages(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (student_id, message_id)
);
create index if not exists marked_messages_message_idx on public.marked_messages(message_id);
alter table public.marked_messages enable row level security;
revoke all on table public.marked_messages from anon, authenticated;

-- Tandai pesan dari satu percakapan milik saya. Maksimal 100 tandaan per siswa.
create or replace function public.app_mark(p_token uuid, p_conv uuid, p_ids bigint[])
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  c conversations%rowtype;
  v_added int;
  v_total int;
begin
  perform _require_chat(me);
  select * into c from conversations
   where id = p_conv and (sender_id = me or recipient_id = me);
  if not found then raise exception 'PERCAKAPAN_TIDAK_ADA'; end if;
  if c.archived_at is not null and not exists (select 1 from students where id = me and is_admin) then
    raise exception 'PERCAKAPAN_DIARSIPKAN';
  end if;

  -- kunci baris siswa supaya batas 100 tidak bisa dilewati permintaan bersamaan
  perform 1 from students where id = me for update;

  insert into marked_messages(student_id, message_id)
  select me, m.id from messages m
   where m.conversation_id = c.id and m.id = any(p_ids)
  on conflict do nothing;
  get diagnostics v_added = row_count;

  select count(*) into v_total from marked_messages where student_id = me;
  if v_total > 100 then raise exception 'TANDAAN_PENUH'; end if;  -- insert ikut dibatalkan
  return json_build_object('added', v_added, 'total', v_total);
end $$;

-- Daftar pesan yang ditandai. Urut: percakapan yang pertama ditandai, lalu urutan pesan.
create or replace function public.app_marks(p_token uuid)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare
  me uuid := _me(p_token);
  k text := _msg_key();
  v_admin boolean;
begin
  perform _require_chat(me);
  select exists(select 1 from students where id = me and is_admin) into v_admin;
  return coalesce((
    select json_agg(json_build_object(
             'conv_id', t.conv_id, 'kind', t.kind, 'title', t.title,
             'id', t.id, 'body', _dec(t.body, k), 'created_at', t.created_at,
             'mine', t.mine, 'reply', _reply_ref(t.reply_to, me, k)
           ) order by t.first_mark, t.conv_id, t.id)
      from (
        select c.id as conv_id,
               case when c.recipient_id = me then 'in' else 'out' end as kind,
               case when c.recipient_id = me then c.alias else rs.name end as title,
               m.id, m.body, m.created_at, (m.author_id = me) as mine, m.reply_to,
               min(mk.created_at) over (partition by c.id) as first_mark
          from marked_messages mk
          join messages m on m.id = mk.message_id
          join conversations c on c.id = m.conversation_id
          join students rs on rs.id = c.recipient_id
         where mk.student_id = me
           and (c.sender_id = me or c.recipient_id = me)
           and (c.archived_at is null or v_admin)
      ) t
  ), '[]'::json);
end $$;

-- Hapus tandaan. p_ids null = hapus semua.
create or replace function public.app_unmark(p_token uuid, p_ids bigint[] default null)
returns json language plpgsql security definer
set search_path = public, extensions as $$
declare me uuid := _me(p_token);
begin
  delete from marked_messages
   where student_id = me and (p_ids is null or message_id = any(p_ids));
  return json_build_object('ok', true);
end $$;

grant execute on function public.app_mark(uuid, uuid, bigint[]) to anon, authenticated;
grant execute on function public.app_marks(uuid)                to anon, authenticated;
grant execute on function public.app_unmark(uuid, bigint[])     to anon, authenticated;

-- Buat kunci enkripsi pesan bila belum ada (tidak menimpa yang lama).
select public._ensure_msg_key();

notify pgrst, 'reload schema';

-- =====================================================================
--  PROJECT BARU? Jalankan sebagai query terpisah setelah ini:
--     select public.bootstrap_admin('GANTI-DENGAN-PASSWORD-ADMINMU');
--  (Sudah punya admin dari v1? Tidak perlu, password admin lamamu tetap
--   berlaku.)
-- =====================================================================
