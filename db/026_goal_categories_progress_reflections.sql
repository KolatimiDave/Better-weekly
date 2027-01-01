create table public.goal_categories (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, owner_id uuid not null,
 name text not null check(length(btrim(name)) between 1 and 48),
 colour text not null default 'purple' check(colour in ('purple','teal','amber','blue','rose')),
 created_at timestamptz not null default now(), unique(workspace_id,owner_id,id),
 foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
create unique index goal_categories_owner_name_uq on public.goal_categories(workspace_id,owner_id,lower(name));
alter table public.goal_categories enable row level security;
create policy goal_categories_read on public.goal_categories for select to authenticated using (owner_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.category_id=goal_categories.id and g.is_shared) or exists(select 1 from public.monthly_goals g where g.category_id=goal_categories.id and g.is_shared));
create policy goal_categories_insert on public.goal_categories for insert to authenticated with check (owner_id=(select auth.uid()) and workspace_id in (select workspace_id from public.workspace_members));
create policy goal_categories_update on public.goal_categories for update to authenticated using (owner_id=(select auth.uid()) and workspace_id in (select workspace_id from public.workspace_members)) with check (owner_id=(select auth.uid()) and workspace_id in (select workspace_id from public.workspace_members));
create policy goal_categories_delete on public.goal_categories for delete to authenticated using (owner_id=(select auth.uid()));
grant select,insert,update,delete on public.goal_categories to authenticated;
alter table public.annual_goals add column category_id uuid, add column progress smallint not null default 0 check(progress between 0 and 100), add column status text not null default 'not_started' check(status in ('not_started','in_progress','at_risk','completed')), add column is_shared boolean not null default true;
alter table public.annual_goals add constraint annual_goals_category_fk foreign key(workspace_id,owner_id,category_id) references public.goal_categories(workspace_id,owner_id,id) on delete set null (category_id);
alter table public.monthly_goals add column category_id uuid, add column progress smallint not null default 0 check(progress between 0 and 100), add column status text not null default 'not_started' check(status in ('not_started','in_progress','at_risk','completed')), add column is_shared boolean not null default true;
alter table public.monthly_goals add constraint monthly_goals_category_fk foreign key(workspace_id,owner_id,category_id) references public.goal_categories(workspace_id,owner_id,id) on delete set null (category_id);
create table public.goal_reflections (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, goal_owner_id uuid not null, author_id uuid not null,
 annual_goal_id uuid, monthly_goal_id uuid, body text not null check(length(btrim(body)) between 1 and 1200),
 created_at timestamptz not null default now(),
 check ((annual_goal_id is not null and monthly_goal_id is null) or (annual_goal_id is null and monthly_goal_id is not null)),
 foreign key(workspace_id,goal_owner_id,annual_goal_id) references public.annual_goals(workspace_id,owner_id,id) on delete cascade,
 foreign key(workspace_id,goal_owner_id,monthly_goal_id) references public.monthly_goals(workspace_id,owner_id,id) on delete cascade,
 foreign key(workspace_id,author_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table public.goal_reflections enable row level security;
create policy goal_reflections_read on public.goal_reflections for select to authenticated using (author_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.id=annual_goal_id and g.is_shared) or exists(select 1 from public.monthly_goals g where g.id=monthly_goal_id and g.is_shared));
create policy goal_reflections_insert on public.goal_reflections for insert to authenticated with check (author_id=(select auth.uid()) and exists(select 1 from public.workspace_members m where m.workspace_id=goal_reflections.workspace_id and m.user_id=(select auth.uid())) and (exists(select 1 from public.annual_goals g where g.id=annual_goal_id and g.workspace_id=goal_reflections.workspace_id and g.owner_id=goal_owner_id and (g.owner_id=(select auth.uid()) or g.is_shared)) or exists(select 1 from public.monthly_goals g where g.id=monthly_goal_id and g.workspace_id=goal_reflections.workspace_id and g.owner_id=goal_owner_id and (g.owner_id=(select auth.uid()) or g.is_shared))));
create policy goal_reflections_delete on public.goal_reflections for delete to authenticated using (author_id=(select auth.uid()));
grant select,insert,delete on public.goal_reflections to authenticated;
alter table public.annual_goals alter column is_shared set default false;
alter table public.monthly_goals alter column is_shared set default false;
create or replace function public.workspace_snapshot_v2(p_workspace uuid,p_week date,p_priority uuid default null,p_quarter date default null,p_full_quarter boolean default false)
returns jsonb language sql stable set search_path to '' as $function$
with member as (select workspace_id,display_name from private.resolve_workspace(p_workspace) where workspace_id is not null),
period as (select coalesce(p_quarter,date_trunc('quarter',p_week)::date) q)
select jsonb_build_object(
'membership',to_jsonb(m),'revision',coalesce((select revision from public.workspace_change_signals where owner_id=(select auth.uid()) and workspace_id=m.workspace_id),0),
'annual',coalesce((select jsonb_agg(to_jsonb(a) order by a.year desc,a.title) from public.annual_goals a where a.workspace_id=m.workspace_id and (a.owner_id=(select auth.uid()) or a.is_shared)),'[]'::jsonb),
'monthly',coalesce((select jsonb_agg(to_jsonb(a) order by a.month desc,a.title) from public.monthly_goals a where a.workspace_id=m.workspace_id and (a.owner_id=(select auth.uid()) or a.is_shared)),'[]'::jsonb),
'categories',coalesce((select jsonb_agg(to_jsonb(a) order by a.name) from public.goal_categories a where a.workspace_id=m.workspace_id and (a.owner_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.category_id=a.id and g.is_shared) or exists(select 1 from public.monthly_goals g where g.category_id=a.id and g.is_shared))),'[]'::jsonb),
'goalReflections',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from public.goal_reflections r where r.workspace_id=m.workspace_id and (r.author_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.id=r.annual_goal_id and g.is_shared) or exists(select 1 from public.monthly_goals g where g.id=r.monthly_goal_id and g.is_shared))),'[]'::jsonb),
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
