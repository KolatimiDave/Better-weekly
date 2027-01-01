create trigger bw_require_open before insert or update or delete on public.goal_categories for each row execute function private.require_open_workspace();
create trigger bw_change_signal after insert or update or delete on public.goal_categories for each row execute function private.bump_workspace_signal();
create trigger bw_require_open before insert or update or delete on public.goal_reflections for each row execute function private.require_open_workspace();
create trigger bw_change_signal after insert or update or delete on public.goal_reflections for each row execute function private.bump_workspace_signal();
do $goal$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='goal_categories') then alter publication supabase_realtime add table public.goal_categories; end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='goal_reflections') then alter publication supabase_realtime add table public.goal_reflections; end if;
 end if;
end $goal$;