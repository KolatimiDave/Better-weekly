drop policy workspace_read on public.annual_goals;
create policy workspace_read on public.annual_goals for select to authenticated using (
 workspace_id in (select workspace_id from public.workspace_members) and
 (owner_id=(select auth.uid()) or is_shared)
);
drop policy workspace_read on public.monthly_goals;
create policy workspace_read on public.monthly_goals for select to authenticated using (
 workspace_id in (select workspace_id from public.workspace_members) and
 (owner_id=(select auth.uid()) or
  (is_shared and exists(select 1 from public.annual_goals parent where parent.id=annual_goal_id and parent.workspace_id=monthly_goals.workspace_id and parent.owner_id=monthly_goals.owner_id and parent.is_shared)))
);
drop policy goal_categories_read on public.goal_categories;
create policy goal_categories_read on public.goal_categories for select to authenticated using (
 workspace_id in (select workspace_id from public.workspace_members) and
 (owner_id=(select auth.uid()) or
  exists(select 1 from public.annual_goals g where g.category_id=goal_categories.id and g.is_shared) or
  exists(select 1 from public.monthly_goals g join public.annual_goals parent on parent.id=g.annual_goal_id and parent.workspace_id=g.workspace_id and parent.owner_id=g.owner_id where g.category_id=goal_categories.id and g.is_shared and parent.is_shared))
);
drop policy goal_reflections_read on public.goal_reflections;
create policy goal_reflections_read on public.goal_reflections for select to authenticated using (
 workspace_id in (select workspace_id from public.workspace_members) and
 (author_id=(select auth.uid()) or
  exists(select 1 from public.annual_goals g where g.id=annual_goal_id and g.is_shared) or
  exists(select 1 from public.monthly_goals g join public.annual_goals parent on parent.id=g.annual_goal_id and parent.workspace_id=g.workspace_id and parent.owner_id=g.owner_id where g.id=monthly_goal_id and g.is_shared and parent.is_shared))
);
