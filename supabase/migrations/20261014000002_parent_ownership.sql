-- Migration 0002: a row may only point at parent rows its owner can see.
-- 0001's policies check user_id = auth.uid() only, so user B could insert a row with their
-- own user_id that references user A's conversation or Bot. Under RLS a SELECT only returns
-- the caller's rows, so "exists (select 1 from parent where id = fk)" proves ownership.

create or replace function mine(p_table regclass, p_id uuid) returns boolean
language plpgsql stable security invoker as $$
declare found_it boolean;
begin
  if p_id is null then return true; end if;
  execute format('select exists (select 1 from %s where id = $1)', p_table) into found_it using p_id;
  return found_it;
end $$;

do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('conversation_bots', 'mine(''conversations'', conversation_id) and mine(''bots'', bot_id)'),
      ('messages',          'mine(''conversations'', conversation_id) and mine(''bots'', author_bot_id) and mine(''messages'', thread_parent_id)'),
      ('questions',         'mine(''messages'', message_id) and mine(''bots'', bot_id)'),
      ('approvals',         'mine(''messages'', message_id) and mine(''bots'', bot_id) and mine(''runs'', run_id)'),
      ('runs',              'mine(''bots'', bot_id) and mine(''conversations'', conversation_id) and mine(''messages'', trigger_message_id) and mine(''routines'', routine_id) and mine(''computers'', claimed_by)'),
      ('run_steps',         'mine(''runs'', run_id)'),
      ('files',             'mine(''bots'', bot_id) and mine(''conversations'', conversation_id) and mine(''messages'', message_id)'),
      ('memories',          'mine(''bots'', bot_id) and mine(''runs'', source_run_id)'),
      ('bot_skills',        'mine(''bots'', bot_id) and mine(''skills'', skill_id)'),
      ('routines',          'mine(''bots'', bot_id)'),
      ('routine_runs',      'mine(''routines'', routine_id) and mine(''runs'', run_id)')
    ) as t(tbl, parents)
  loop
    execute format('drop policy owner_all on %I', spec.tbl);
    execute format('create policy owner_read on %I for select using (user_id = auth.uid())', spec.tbl);
    execute format('create policy owner_delete on %I for delete using (user_id = auth.uid())', spec.tbl);
    execute format('create policy owner_insert on %I for insert with check (user_id = auth.uid() and %s)', spec.tbl, spec.parents);
    execute format('create policy owner_update on %I for update using (user_id = auth.uid()) with check (user_id = auth.uid() and %s)', spec.tbl, spec.parents);
  end loop;
end $$;
