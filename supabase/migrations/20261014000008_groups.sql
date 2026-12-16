-- Groups (S11): 2–6 of your Bots in one conversation, @mentions route messages.

-- "@Name" in a message (case-insensitive; "@Anabel" doesn't count as "@Ana").
create or replace function mentions(p_body text, p_name text)
returns boolean language sql immutable as $$
  select case
    when coalesce(p_name, '') = '' or strpos(lower(coalesce(p_body, '')), '@' || lower(p_name)) = 0 then false
    else substr(lower(p_body) || ' ', strpos(lower(p_body), '@' || lower(p_name)) + length(p_name) + 1, 1) !~ '[[:alnum:]_]'
  end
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
    values (auth.uid(), 'group', nullif(left(trim(coalesce(p_title, '')), 80), ''), now()) returning id into c;
  insert into conversation_bots (conversation_id, bot_id, user_id)
    select c, x, auth.uid() from (select distinct unnest(p_bot_ids) x) s;
  return c;
end $$;

-- send_message: in a group, a message that @mentions members wakes only them; otherwise all.
create or replace function send_message(p_conversation uuid, p_body text, p_client_id text default null, p_payload jsonb default '{}')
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
  insert into messages (user_id, conversation_id, author_kind, kind, body, payload, client_id)
    values (auth.uid(), p_conversation, 'user', 'text', left(coalesce(p_body, ''), 20000), coalesce(p_payload, '{}'), p_client_id) returning * into m;
  update files set message_id = m.id
   where id in (select (a->>'file_id')::uuid from jsonb_array_elements(coalesce(p_payload->'attachments', '[]')) a);
  update conversations set draft = '', last_read_at = m.created_at where id = p_conversation;
  select exists (
    select 1 from conversation_bots cb join bots b on b.id = cb.bot_id
     where cb.conversation_id = p_conversation and mentions(p_body, b.name)
  ) into named;
  insert into runs (user_id, bot_id, conversation_id, trigger_message_id)
    select auth.uid(), cb.bot_id, p_conversation, m.id
      from conversation_bots cb join bots b on b.id = cb.bot_id
     where cb.conversation_id = p_conversation and (not named or mentions(p_body, b.name));
  return m;
end $$;

alter table conversation_bots replica identity full;
