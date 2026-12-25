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

notify pgrst, 'reload schema';
