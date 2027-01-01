drop policy goal_categories_read on public.goal_categories;
create policy goal_categories_read on public.goal_categories for select to authenticated using (owner_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.category_id=goal_categories.id and g.is_shared) or exists(select 1 from public.monthly_goals g join public.annual_goals a on a.id=g.annual_goal_id and a.workspace_id=g.workspace_id and a.owner_id=g.owner_id where g.category_id=goal_categories.id and g.is_shared and a.is_shared));
-- This trigger function is maintained by the multi-workspace schema in production.
-- Include it here so the legacy two-member PGlite test schema exercises the same
-- open-workspace guard on the newly added goal tables.
create or replace function private.require_open_workspace() returns trigger
language plpgsql security definer set search_path='' as $guard$
declare w uuid;
begin
 w:=case when tg_op='DELETE' then old.workspace_id else new.workspace_id end;
 perform 1 from public.workspaces where id=w and ended_at is null for share;
 if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $guard$;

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
