begin;
do $$ begin
  if not exists(select 1 from pg_publication where pubname='supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='workspace_change_signals') then
    alter publication supabase_realtime add table public.workspace_change_signals;
  end if;
end $$;
commit;