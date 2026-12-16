-- Before more testers (Alex, 23/10): the gaps a review of the database found. Nobody reads someone else's rows
-- directly (RLS holds); these are the functions around it and the accounts still waiting for approval.

-- ── groups ───────────────────────────────────────────────────────────────────────────────

-- Removed means out: the group's links stop working, or the old link lets them straight back in (and their botd
-- gets the key again). Leaving on your own keeps the links. The owner makes a new link for whoever is still to come.
create or replace function remove_member(p_conversation uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare mine text := group_role(p_conversation); theirs text;
begin
  select role into theirs from conversation_members where conversation_id = p_conversation and user_id = p_user;
  if theirs is null then return; end if;
  if theirs = 'owner' then raise exception 'the owner stays' using errcode = '42501'; end if;
  if p_user <> auth.uid() and not (mine = 'owner' or (mine = 'admin' and theirs = 'member')) then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from conversation_members where conversation_id = p_conversation and user_id = p_user;
  delete from group_keys where conversation_id = p_conversation and user_id = p_user;
  if p_user <> auth.uid() then
    update conversation_invites set revoked_at = now() where conversation_id = p_conversation and revoked_at is null;
  end if;
end $$;

-- The group's key: the owner seals it for anyone in the group, as before. A member only passes on the key they
-- hold, and only to someone who has no copy yet: no member can overwrite another's copy (the owner's included).
create or replace function put_group_key(p_conversation uuid, p_user uuid, p_key_id text, p_sealed text) returns void
language plpgsql security definer set search_path = public as $$
declare owner boolean := conversation_owner(p_conversation) = auth.uid();
begin
  if not owner and not exists (select 1 from group_keys where conversation_id = p_conversation and user_id = auth.uid() and key_id = p_key_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from conversation_members where conversation_id = p_conversation and user_id = p_user) then raise exception 'not a member' using errcode = 'P0002'; end if;
  if owner then
    insert into group_keys (conversation_id, user_id, key_id, sealed) values (p_conversation, p_user, p_key_id, p_sealed)
      on conflict (conversation_id, user_id) do update set key_id = excluded.key_id, sealed = excluded.sealed, created_at = now();
  else
    insert into group_keys (conversation_id, user_id, key_id, sealed) values (p_conversation, p_user, p_key_id, p_sealed)
      on conflict (conversation_id, user_id) do nothing;
  end if;
end $$;

-- A member's message, as in 0049, with three checks: an account whose access was taken away doesn't send; a reply
-- points only at a message of this group; and "answers a question" is group_answer's to say, not the payload's.
create or replace function group_send(p_conversation uuid, p_body text, p_client_id text default null,
                                      p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security definer set search_path = public as $$
declare m messages; owner uuid := conversation_owner(p_conversation); named boolean;
        v_payload jsonb := coalesce(p_payload, '{}') - 'answers_question_id'; parent uuid;
begin
  if not public.is_approved() or not public.is_member(p_conversation) then raise exception 'not a member' using errcode = '42501'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and jsonb_array_length(coalesce(v_payload->'attachments', '[]')) = 0 then
    raise exception 'message is empty';
  end if;
  if p_client_id is not null then
    select * into m from messages where user_id = owner and client_id = p_client_id and author_user_id = auth.uid();
    if found then return m; end if;
  end if;
  select id into parent from messages where id = nullif(v_payload->>'thread_parent_id', '')::uuid and conversation_id = p_conversation;
  insert into messages (user_id, author_user_id, conversation_id, author_kind, kind, body, payload, client_id, thread_parent_id)
    values (owner, auth.uid(), p_conversation, 'user', 'text',
            case when p_body like 'e1:%' or p_body like 'g1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            v_payload, p_client_id, parent) returning * into m;
  update files set message_id = m.id
   where conversation_id = p_conversation and message_id is null
     and id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(v_payload->'attachments', '[]')) a);
  update conversation_members set last_read_at = m.created_at where conversation_id = p_conversation and user_id = auth.uid();
  named := p_mentions is not null and cardinality(p_mentions) > 0;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select owner, cb.bot_id, p_conversation, m.id from conversation_bots cb
     where cb.conversation_id = p_conversation and (not named or cb.bot_id = any(p_mentions));
  return m;
end $$;

-- A member's attachment, as in 0049; the name lands on the owner's Mac, so no folders in it ("../x", "a/b").
create or replace function group_add_file(p_conversation uuid, p_name text, p_mime text, p_size bigint, p_storage_path text) returns uuid
language plpgsql security definer set search_path = public as $$
declare f uuid; clean text := regexp_replace(regexp_replace(coalesce(p_name, ''), '[/\\[:cntrl:]]', '_', 'g'), '^\.+', '');
begin
  if not public.is_approved() or not public.is_member(p_conversation) then raise exception 'not a member' using errcode = '42501'; end if;
  if p_storage_path not like 'groups/' || p_conversation || '/' || auth.uid() || '/%' then raise exception 'not the group''s folder'; end if;
  insert into files (user_id, conversation_id, origin, name, mime, size_bytes, storage_path)
    values (conversation_owner(p_conversation), p_conversation, 'user_upload', left(coalesce(nullif(clean, ''), 'arquivo'), 1000), left(p_mime, 200), p_size, p_storage_path) returning id into f;
  return f;
end $$;

create or replace function group_answer(p_question uuid, p_answer text) returns messages
language plpgsql security definer set search_path = public as $$
declare q questions; conv uuid; m messages;
begin
  select conversation_id into conv from messages where id = (select message_id from questions where id = p_question);
  if conv is null or not public.is_approved() or not public.is_member(conv) then raise exception 'question not found' using errcode = 'P0002'; end if;
  update questions set status = 'answered',
         answer = case when p_answer like 'e1:%' or p_answer like 'g1:%' then p_answer else left(trim(p_answer), 2000) end, answered_at = now()
    where id = p_question and status = 'open' returning * into q;
  if not found then raise exception 'question not found or already closed' using errcode = 'P0002'; end if;
  insert into messages (user_id, author_user_id, conversation_id, author_kind, kind, body, payload)
    values (q.user_id, auth.uid(), conv, 'user', 'text', q.answer, jsonb_build_object('answers_question_id', q.id)) returning * into m;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id) values (q.user_id, q.bot_id, conv, m.id);
  return m;
end $$;

-- An approval decided by who asked for it, as in 0049, and only while they're still in the group.
create or replace function group_decide(p_approval uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a approvals; asker uuid;
begin
  select * into a from approvals where id = p_approval;
  if not found or a.status <> 'pending' then raise exception 'approval not found or already decided' using errcode = 'P0002'; end if;
  select m.author_user_id into asker from runs r join messages m on m.id = r.trigger_message_id where r.id = a.run_id;
  if a.owner_only or asker is distinct from auth.uid() or not public.is_approved()
     or not public.is_member((select conversation_id from messages where id = a.message_id)) then
    raise exception 'only the owner decides this one' using errcode = '42501';
  end if;
  update approvals set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_approval;
end $$;

-- ── accounts waiting for approval ───────────────────────────────────────────────────────

-- The admin is an address that was confirmed: an account with the same e-mail that never confirmed it isn't.
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from access_admins a join auth.users u on lower(u.email) = lower(a.email)
                 where u.id = auth.uid() and u.email_confirmed_at is not null);
$$;

-- The cloud (0042) came after the "approved only" sweep of 0026: a pending account doesn't hand off to it.
drop policy if exists approved_only on public.cloud_state;
create policy approved_only on public.cloud_state as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());

-- Nor upload: until now a pending account could fill Storage with files of up to 150 MB.
drop policy if exists "uploads: approved accounts only" on storage.objects;
create policy "uploads: approved accounts only" on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'uploads' or public.is_approved()) with check (bucket_id <> 'uploads' or public.is_approved());

-- ── the cloud voice ─────────────────────────────────────────────────────────────────────

-- fish-tts speaks with Alex's Fish key: only for approved accounts, and up to a day's worth of talking each
-- (150 000 characters, about two and a half hours of speech), so a loop can't spend it.
create table if not exists public.tts_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null default current_date,
  chars int not null default 0,
  primary key (user_id, day)
);
alter table public.tts_usage enable row level security;
revoke all on public.tts_usage from public, anon, authenticated;

create or replace function public.tts_take(p_chars int) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare used int;
begin
  if auth.uid() is null or not public.is_approved() then return false; end if;
  insert into tts_usage (user_id, day, chars) values (auth.uid(), current_date, greatest(0, p_chars))
    on conflict (user_id, day) do update set chars = tts_usage.chars + excluded.chars returning chars into used;
  return used <= 150000;
end $$;
revoke all on function public.tts_take(int) from public, anon;
grant execute on function public.tts_take(int) to authenticated;

-- ── helpers nobody signed out needs ─────────────────────────────────────────────────────

-- They told anyone with the public key who owns a conversation, or whether someone's Mac or cloud is on.
-- Signed-in users (their policies and functions use them) keep them.
revoke execute on function public.conversation_owner(uuid), public.is_member(uuid), public.group_role(uuid),
  public.host_seen(uuid), public.cloud_on(uuid) from public, anon;
grant execute on function public.conversation_owner(uuid), public.is_member(uuid), public.group_role(uuid),
  public.host_seen(uuid), public.cloud_on(uuid) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.conversation_owner(uuid), public.is_member(uuid), public.group_role(uuid),
      public.host_seen(uuid), public.cloud_on(uuid), public.tts_take(int) to service_role;
  end if;
end $$;
