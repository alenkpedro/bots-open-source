-- End-to-end encryption. What people write and what the Bots answer arrives here already sealed
-- ("e1:…", AES-256-GCM, a key only the account's own devices hold). The database keeps structure
-- (ids, kinds, times) readable, so it can still link files, hand out runs and know who was named.

-- Proof of each account's key: a sealed known text. A device checks a key (a QR, a recovery code)
-- against it before using it, so nothing is ever written with a wrong key.
create table if not exists public.e2e_keys (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  check_value text not null,
  created_at timestamptz not null default now()
);
alter table public.e2e_keys enable row level security;
drop policy if exists e2e_keys_own on public.e2e_keys;
create policy e2e_keys_own on public.e2e_keys for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists approved_only on public.e2e_keys;
create policy approved_only on public.e2e_keys as restrictive for all to authenticated using (public.is_approved()) with check (public.is_approved());

-- A memory's limit counts letters; sealed, the same memory is longer.
alter table public.memories drop constraint if exists memory_length;
alter table public.memories add constraint memory_length
  check (length(text) between 1 and 500 or (text like 'e1:%' and length(text) <= 1200));

-- send_message can no longer read the text: the app says who was @named (p_mentions), and a
-- sealed body isn't cut (cutting it would break it; the app keeps the 20 000-letter limit itself).
drop function if exists send_message(uuid, text, text, jsonb);
create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null,
                                        p_payload jsonb default '{}', p_mentions uuid[] default null)
returns messages language plpgsql security invoker set search_path = public as $$
declare m messages; named boolean;
begin
  if length(trim(coalesce(p_body, ''))) = 0 and jsonb_array_length(coalesce(p_payload->'attachments', '[]')) = 0 then
    raise exception 'message is empty';
  end if;
  if p_client_id is not null then
    select * into m from messages where user_id = auth.uid() and client_id = p_client_id;
    if found then return m; end if;
  end if;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload, client_id, thread_parent_id)
    values (auth.uid(), p_conversation, 'user', 'text',
            case when p_body like 'e1:%' then p_body else left(coalesce(p_body, ''), 20000) end,
            coalesce(p_payload, '{}'), p_client_id, nullif(p_payload->>'thread_parent_id', '')::uuid) returning * into m;
  update files set message_id = m.id
   where id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  if p_mentions is not null then
    named := cardinality(p_mentions) > 0;
    insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
      select auth.uid(), cb.bot_id, p_conversation, m.id from conversation_bots cb
       where cb.conversation_id = p_conversation and (not named or cb.bot_id = any(p_mentions));
  else
    select exists (
      select 1 from conversation_bots cb join bots b on b.id = cb.bot_id
       where cb.conversation_id = p_conversation and mentions(p_body, b.name)
    ) into named;
    insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
      select auth.uid(), cb.bot_id, p_conversation, m.id
        from conversation_bots cb join bots b on b.id = cb.bot_id
       where cb.conversation_id = p_conversation and (not named or mentions(p_body, b.name));
  end if;
  return m;
end $$;
notify pgrst, 'reload schema';

-- An answer to a question card arrives sealed too; cutting it would break it.
create or replace function answer_question(p_question uuid, p_answer text)
returns messages language plpgsql security invoker as $$
declare q questions; conv uuid; m messages;
begin
  update questions set status = 'answered',
         answer = case when p_answer like 'e1:%' then p_answer else left(trim(p_answer), 2000) end, answered_at = now()
    where id = p_question and status = 'open' returning * into q;
  if not found then raise exception 'question not found or already closed' using errcode = 'P0002'; end if;
  select conversation_id into conv from messages where id = q.message_id;
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload)
    values (auth.uid(), conv, 'user', 'text', q.answer, jsonb_build_object('answers_question_id', q.id)) returning * into m;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id) values (auth.uid(), q.bot_id, conv, m.id);
  return m;
end $$;
notify pgrst, 'reload schema';

-- A group's title, sealed or not: only readable text gets trimmed to its 80 letters.
create or replace function e2e_clip(p text, n int) returns text language sql immutable as $$
  select case when p like 'e1:%' then p else nullif(left(trim(coalesce(p, '')), n), '') end
$$;

create or replace function create_group(p_title text, p_bot_ids uuid[])
returns uuid language plpgsql security invoker set search_path = public as $$
declare c uuid; wanted int; mine int;
begin
  select count(distinct x) into wanted from unnest(p_bot_ids) x;
  select count(*) into mine from bots where id = any(p_bot_ids) and user_id = auth.uid();
  if wanted < 2 or wanted > 6 or mine <> wanted then
    raise exception 'a group has 2 to 6 of your Bots';
  end if;
  insert into conversations (user_id, kind, title, last_message_at)
    values (auth.uid(), 'group', e2e_clip(p_title, 80), now()) returning id into c;
  insert into conversation_bots (conversation_id, bot_id, user_id)
    select c, x, auth.uid() from (select distinct unnest(p_bot_ids) x) s;
  return c;
end $$;

create or replace function rename_group(p_conversation uuid, p_title text)
returns void language plpgsql security invoker set search_path = public as $$
begin
  update conversations set title = e2e_clip(p_title, 80), updated_at = now()
   where id = p_conversation and kind = 'group' and user_id = auth.uid();
  if not found then raise exception 'not your group'; end if;
end $$;
notify pgrst, 'reload schema';
