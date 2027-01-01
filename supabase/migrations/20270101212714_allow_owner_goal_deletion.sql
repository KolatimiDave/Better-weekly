grant delete on table public.annual_goals, public.monthly_goals to authenticated;

create policy workspace_delete on public.annual_goals
  for delete to authenticated
  using (
    owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members)
  );

create policy workspace_delete on public.monthly_goals
  for delete to authenticated
  using (
    owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members)
  );
