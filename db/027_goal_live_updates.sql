drop policy goal_categories_read on public.goal_categories;
create policy goal_categories_read on public.goal_categories for select to authenticated using (owner_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.category_id=goal_categories.id and g.is_shared) or exists(select 1 from public.monthly_goals g join public.annual_goals a on a.id=g.annual_goal_id and a.workspace_id=g.workspace_id and a.owner_id=g.owner_id where g.category_id=goal_categories.id and g.is_shared and a.is_shared));
create or replace function public.workspace_snapshot_v2(p_workspace uuid,p_week date,p_priority uuid default null,p_quarter date default null,p_full_quarter boolean default false)
returns jsonb language sql stable set search_path to '' as $function$
with member as (select workspace_id,display_name from private.resolve_workspace(p_workspace) where workspace_id is not null),
period as (select coalesce(p_quarter,date_trunc('quarter',p_week)::date) q)
select jsonb_build_object(
'membership',to_jsonb(m),'revision',coalesce((select revision from public.workspace_change_signals where owner_id=(select auth.uid()) and workspace_id=m.workspace_id),0),
'annual',coalesce((select jsonb_agg(to_jsonb(a) order by a.year desc,a.title) from public.annual_goals a where a.workspace_id=m.workspace_id and (a.owner_id=(select auth.uid()) or a.is_shared)),'[]'::jsonb),
'monthly',coalesce((select jsonb_agg(to_jsonb(a) order by a.month desc,a.title) from public.monthly_goals a where a.workspace_id=m.workspace_id and (a.owner_id=(select auth.uid()) or (a.is_shared and exists(select 1 from public.annual_goals p where p.id=a.annual_goal_id and p.is_shared)))),'[]'::jsonb),
'categories',coalesce((select jsonb_agg(to_jsonb(a) order by a.name) from public.goal_categories a where a.workspace_id=m.workspace_id and (a.owner_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.category_id=a.id and g.is_shared) or exists(select 1 from public.monthly_goals g join public.annual_goals p on p.id=g.annual_goal_id and p.workspace_id=g.workspace_id and p.owner_id=g.owner_id where g.category_id=a.id and g.is_shared and p.is_shared))),'[]'::jsonb),
'goalReflections',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from public.goal_reflections r where r.workspace_id=m.workspace_id and (r.author_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.id=r.annual_goal_id and g.is_shared) or exists(select 1 from public.monthly_goals g join public.annual_goals a on a.id=g.annual_goal_id and a.workspace_id=g.workspace_id and a.owner_id=g.owner_id where g.id=r.monthly_goal_id and g.is_shared and a.is_shared))),'[]'::jsonb),
'priorities',coalesce((select jsonb_agg(to_jsonb(a) order by a.slot) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.week_start between p_week-21 and p_week),'[]'::jsonb),
'checkins',coalesce((select jsonb_agg(to_jsonb(a)) from public.checkins a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
'responses',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.checkin_responses a join public.checkins c on c.id=a.checkin_id where a.workspace_id=m.workspace_id and c.week_start=p_week),'[]'::jsonb),
'todos',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'completed_at',a.completed_at,'created_at',a.created_at) order by a.id) from public.daily_todos a where a.owner_id=(select auth.uid())),'[]'::jsonb),
'partner',public.workspace_action('partner',jsonb_build_object('workspace_id',m.workspace_id)),
'habits',coalesce((select jsonb_agg(to_jsonb(a)) from public.weekly_habits a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
'schedule',coalesce((select jsonb_agg(to_jsonb(a)) from public.schedule_overrides a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
'plans',coalesce((select jsonb_agg(to_jsonb(a)) from public.shared_plans a where a.workspace_id=m.workspace_id and a.period between least(p_week-21,p.q) and greatest(p_week,(p.q+interval '3 months')::date)),'[]'::jsonb),
'reviews',coalesce((select jsonb_agg(to_jsonb(a)) from public.quarter_reviews a where a.workspace_id=m.workspace_id and a.period=p.q),'[]'::jsonb),
'preferences',(select to_jsonb(a) from public.workspace_preferences a where a.workspace_id=m.workspace_id and a.owner_id=(select auth.uid()) limit 1),
'notices',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from (select * from public.workspace_notices where workspace_id=m.workspace_id and show_in_app=true and recipient_id=(select auth.uid()) order by created_at desc limit 100) a),'[]'::jsonb),
'links',coalesce((select jsonb_agg(to_jsonb(a)) from public.priority_links a where a.workspace_id=m.workspace_id),'[]'::jsonb),
'detail',(select to_jsonb(a) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.id=p_priority),
'history',coalesce((select jsonb_agg(to_jsonb(a) order by a.recorded_at desc) from public.priority_history a where a.workspace_id=m.workspace_id and a.priority_id=p_priority),'[]'::jsonb),
'decisions',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from public.goal_decisions a where a.workspace_id=m.workspace_id and a.period=p.q),'[]'::jsonb),
'eventRows',coalesce((select jsonb_agg(to_jsonb(a) order by a.happened_at desc) from (select * from public.workspace_events where workspace_id=m.workspace_id and period between p.q and p_week order by happened_at desc limit 400) a),'[]'::jsonb),
'quarterPriorities',case when p_full_quarter then coalesce((select jsonb_agg(to_jsonb(a) order by a.week_start desc) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.week_start>=p.q and a.week_start<(p.q+interval '3 months')::date),'[]'::jsonb) else null end
) from member m cross join period p;
$function$;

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
