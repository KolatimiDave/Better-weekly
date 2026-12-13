begin;
-- A content-free, account-scoped signal. Shared edits notify both members;
-- personal to-dos, reminder preferences and notices notify only their owner.
create table public.workspace_change_signals (
  owner_id uuid primary key,
  workspace_id uuid not null,
  revision bigint not null default 0,
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table public.workspace_change_signals enable row level security;
revoke all on public.workspace_change_signals from public,anon,authenticated;
grant select on public.workspace_change_signals to authenticated;
create policy own_signal on public.workspace_change_signals for select to authenticated
using (owner_id=(select auth.uid()));
insert into public.workspace_change_signals(owner_id,workspace_id)
select user_id,workspace_id from public.workspace_members;
create function private.bump_workspace_signal() returns trigger
language plpgsql security definer set search_path='' as $$
declare rec jsonb; target uuid; w uuid;
begin
  rec:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  w:=(rec->>'workspace_id')::uuid;
  if tg_nargs>0 then
    target:=(rec->>tg_argv[0])::uuid;
    if target is null then return null; end if;
  end if;
  insert into public.workspace_change_signals(owner_id,workspace_id,revision)
  select user_id,workspace_id,1 from public.workspace_members
  where workspace_id=w and (target is null or user_id=target)
  order by user_id
  on conflict(owner_id) do update set revision=public.workspace_change_signals.revision+1,workspace_id=excluded.workspace_id;
  return null;
end $$;
revoke all on function private.bump_workspace_signal() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['workspace_members','annual_goals','monthly_goals','weekly_priorities','checkins','checkin_responses','weekly_habits','schedule_overrides','shared_plans','quarter_reviews','priority_links','goal_decisions','workspace_events','priority_history']
  loop
    execute format('create trigger bw_change_signal after insert or update or delete on public.%I for each row execute function private.bump_workspace_signal()',t);
  end loop;
  foreach t in array array['daily_todos','workspace_preferences']
  loop
    execute format('create trigger bw_change_signal after insert or update or delete on public.%I for each row execute function private.bump_workspace_signal(''owner_id'')',t);
  end loop;
  create trigger bw_change_signal after insert or update or delete on public.workspace_notices
    for each row execute function private.bump_workspace_signal('recipient_id');
end $$;

-- A single consistent snapshot, using the caller's existing RLS permissions.
create function public.workspace_snapshot(p_week date,p_priority uuid default null,p_quarter date default null,p_full_quarter boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
with member as (
  select workspace_id,display_name from public.workspace_members where user_id=(select auth.uid())
), period as (
  select coalesce(p_quarter,date_trunc('quarter',p_week)::date) q
)
select jsonb_build_object(
  'membership',to_jsonb(m),
  'revision',coalesce((select revision from public.workspace_change_signals where owner_id=(select auth.uid())),0),
  'annual',coalesce((select jsonb_agg(to_jsonb(a) order by a.year desc,a.title) from public.annual_goals a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'monthly',coalesce((select jsonb_agg(to_jsonb(a) order by a.month desc,a.title) from public.monthly_goals a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'priorities',coalesce((select jsonb_agg(to_jsonb(a) order by a.slot) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.week_start between p_week-21 and p_week),'[]'::jsonb),
  'checkins',coalesce((select jsonb_agg(to_jsonb(a)) from public.checkins a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
  'responses',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.checkin_responses a join public.checkins c on c.id=a.checkin_id where a.workspace_id=m.workspace_id and c.week_start=p_week),'[]'::jsonb),
  'todos',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'completed_at',a.completed_at,'created_at',a.created_at) order by a.id) from public.daily_todos a where a.workspace_id=m.workspace_id and a.owner_id=(select auth.uid())),'[]'::jsonb),
  'partner',public.workspace_action('partner','{}'::jsonb),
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
)
from member m cross join period p;
$$;
revoke all on function public.workspace_snapshot(date,uuid,date,boolean) from public,anon,authenticated;
grant execute on function public.workspace_snapshot(date,uuid,date,boolean) to authenticated;
commit;
