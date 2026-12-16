-- O app demorava a abrir (Alex, 20/10): 250 mensagens levavam de 1,5 a 6 s no servidor. As políticas
-- chamavam is_approved() (duas consultas, uma em auth.users) e auth.uid() uma vez por linha lida;
-- dentro de "(select …)" o Postgres calcula uma vez por consulta (é o que a Supabase recomenda).
-- Mesmas regras de antes: só o jeito de calcular muda.
do $$ declare t text; begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'approved_only'
  loop
    execute format('drop policy approved_only on public.%I', t);
    execute format('create policy approved_only on public.%I as restrictive for all to authenticated using ((select public.is_approved())) with check ((select public.is_approved()))', t);
  end loop;
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'owner_all'
  loop
    execute format('drop policy owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;
