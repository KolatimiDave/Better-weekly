drop policy goal_reflections_insert on public.goal_reflections;
create policy goal_reflections_insert on public.goal_reflections for insert to authenticated with check (
 author_id=(select auth.uid()) and
 exists(select 1 from public.workspace_members m where m.workspace_id=goal_reflections.workspace_id and m.user_id=(select auth.uid())) and
 (
  exists(select 1 from public.annual_goals g where g.id=goal_reflections.annual_goal_id and g.workspace_id=goal_reflections.workspace_id and g.owner_id=goal_reflections.goal_owner_id and (g.owner_id=(select auth.uid()) or g.is_shared)) or
  exists(select 1 from public.monthly_goals g join public.annual_goals parent on parent.id=g.annual_goal_id and parent.workspace_id=g.workspace_id and parent.owner_id=g.owner_id where g.id=goal_reflections.monthly_goal_id and g.workspace_id=goal_reflections.workspace_id and g.owner_id=goal_reflections.goal_owner_id and (g.owner_id=(select auth.uid()) or (g.is_shared and parent.is_shared)))
 )
);
