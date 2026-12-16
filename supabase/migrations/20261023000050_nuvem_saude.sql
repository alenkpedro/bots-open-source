-- Bots na nuvem no painel de admin (Alex, 22/10): o supervisor manda, a cada minuto, o estado de cada
-- botd da nuvem (ligado, reiniciando, quantas vezes) e as últimas linhas do log, já sem tokens; e as
-- dele. Antes, o log de um botd sumia junto com o contêiner quando a nuvem era desligada, e a causa
-- de a nuvem da Pessoa7 parar o dia todo se perdeu. Só o admin lê; só o supervisor (com o segredo) escreve.

create table if not exists public.cloud_health (
  key text primary key,                 -- 'botd:<user_id>' ou 'supervisor'
  user_id uuid references auth.users on delete cascade,
  state text not null,                  -- running, restarting, exited, missing, off
  restarts int not null default 0,
  started_at timestamptz,
  log text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.cloud_health enable row level security;
drop policy if exists cloud_health_admin on public.cloud_health;
create policy cloud_health_admin on public.cloud_health for select to authenticated using (public.is_admin());

create or replace function public.cloud_supervisor_report(p_secret text, p_rows jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if encode(digest(coalesce(p_secret, ''), 'sha256'), 'hex') is distinct from (select value from cloud_config where key = 'supervisor_secret_sha256') then
    raise exception 'not the supervisor';
  end if;
  insert into cloud_health (key, user_id, state, restarts, started_at, log, updated_at)
  select r->>'key', nullif(r->>'user_id', '')::uuid, coalesce(r->>'state', '?'), coalesce((r->>'restarts')::int, 0),
         nullif(r->>'started_at', '')::timestamptz, left(coalesce(r->>'log', ''), 60000), now()
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
   where r->>'key' is not null
  on conflict (key) do update set user_id = excluded.user_id, state = excluded.state, restarts = excluded.restarts,
    started_at = excluded.started_at, log = excluded.log, updated_at = excluded.updated_at;
end $$;
revoke all on function public.cloud_supervisor_report(text, jsonb) from public;
grant execute on function public.cloud_supervisor_report(text, jsonb) to anon, authenticated;
