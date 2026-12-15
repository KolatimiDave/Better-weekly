-- STAGED ONLY. Full-quarter recorded metrics and durable account deletion requests.
begin;
create function public.workspace_wrapped(p_workspace uuid,p_quarter date) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare member public.workspace_members%rowtype; stop_date date; today date:=(now() at time zone 'Africa/Lagos')::date; result jsonb;
begin
 select * into member from private.resolve_workspace(p_workspace);
 if member.workspace_id is null then raise exception 'Workspace unavailable' using errcode='42501'; end if;
 if p_quarter is null or extract(day from p_quarter)<>1 or extract(month from p_quarter) not in (1,4,7,10) then raise exception 'Invalid quarter' using errcode='22007'; end if;
 stop_date:=least((p_quarter+interval '3 months')::date,today+1);
 with priorities as (
   select * from public.weekly_priorities where workspace_id=p_workspace and week_start>=p_quarter and week_start<stop_date
 ), habits as (
   select h.owner_id,h.id,h.week_start,h.ticks,d.day_index
   from public.weekly_habits h cross join generate_series(0,6) as d(day_index)
   where h.workspace_id=p_workspace and h.week_start+d.day_index>=p_quarter and h.week_start+d.day_index<stop_date
 ), checkins as (
   select * from public.checkins where workspace_id=p_workspace and week_start>=p_quarter and week_start<stop_date
 ), events as (
   select * from public.workspace_events where workspace_id=p_workspace and period>=p_quarter and period<stop_date and happened_at<=now()
 ), plans as (
   select * from public.shared_plans where workspace_id=p_workspace and timeline='weekly' and period>=p_quarter and period<stop_date
 ), stats as (
   select s.scope,
    (select count(*) from priorities x where x.status not in ('dropped','broken_down') and (x.owner_id=member.user_id)=s.own) as commitments,
    (select count(*) from priorities x where x.status='done' and (x.owner_id=member.user_id)=s.own) as completed,
    (select count(*) from priorities x where x.status='carried' and (x.owner_id=member.user_id)=s.own) as carried,
    (select count(*) from priorities x where x.status='blocked' and (x.owner_id=member.user_id)=s.own) as blocked,
    (select count(distinct x.entity_id) from events x where x.subject='priority' and x.event_type='blocker_resolved' and (x.owner_id=member.user_id)=s.own) as resolved,
    (select count(*) from checkins x where (x.owner_id=member.user_id)=s.own) as checkins,
    (select count(distinct x.id) from habits x where (x.owner_id=member.user_id)=s.own) as habit_weeks,
    (select count(*) from habits x where (x.owner_id=member.user_id)=s.own) as habit_days,
    (select count(*) from habits x where (x.owner_id=member.user_id)=s.own and (x.ticks & (1 << x.day_index))<>0) as habit_ticks
   from (values ('own',true),('partner',false)) s(scope,own)
 ), trend as (
   select week_start,count(*) filter(where status not in ('dropped','broken_down')) as commitments,count(*) filter(where status='done') as completed
   from priorities where owner_id=member.user_id group by week_start
 )
 select jsonb_build_object('period',p_quarter,'through',stop_date-1,'recorded_as_of',today,
 'has_history',exists(select 1 from priorities) or exists(select 1 from habits) or exists(select 1 from checkins) or exists(select 1 from plans) or exists(select 1 from events),
 'own',(select to_jsonb(s)-'scope' from stats s where scope='own'),
 'partner',(select to_jsonb(s)-'scope' from stats s where scope='partner'),
 'weekly_activities',(select count(*) from plans where state='completed'),
 'trend',coalesce((select jsonb_agg(to_jsonb(t) order by week_start) from trend t),'[]'::jsonb))
 into result;
 return result;
end $$;
revoke all on function public.workspace_wrapped(uuid,date) from public,anon,authenticated;
grant execute on function public.workspace_wrapped(uuid,date) to authenticated;

-- Request workflow, not an automatic hard-delete. Shared historical rows and
-- Auth foreign keys must be handled by the documented operator process.
create table private.account_deletion_requests(
 user_id uuid primary key references auth.users(id),
 requested_at timestamptz not null default now(),
 state text not null check(state in ('pending','cancelled','completed')),
 updated_at timestamptz not null default now()
);
alter table private.account_deletion_requests enable row level security;
revoke all on private.account_deletion_requests from public,anon,authenticated,service_role;
create function private.accountability_deletion(p_actor uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r private.account_deletion_requests%rowtype;
begin
 if private.accountability_verified_email(p_actor) is null then return jsonb_build_object('error','verification_required'); end if;
 perform pg_advisory_xact_lock(hashtextextended('bw-deletion:'||p_actor::text,0));
 select * into r from private.account_deletion_requests where user_id=p_actor;
 if p_action='request' then
  if r.state='completed' then return jsonb_build_object('error','unavailable'); end if;
  if r.state is distinct from 'pending' then
   insert into private.account_deletion_requests(user_id,state) values(p_actor,'pending')
   on conflict(user_id) do update set state='pending',requested_at=now(),updated_at=now();
  end if;
 elsif p_action='cancel' then
  update private.account_deletion_requests set state='cancelled',updated_at=now() where user_id=p_actor and state='pending';
 elsif p_action<>'status' then return jsonb_build_object('error','invalid_input');
 end if;
 select * into r from private.account_deletion_requests where user_id=p_actor;
 return jsonb_build_object('state',coalesce(r.state,'none'),'requested_at',r.requested_at,'updated_at',r.updated_at);
end $$;
revoke all on function private.accountability_deletion(uuid,text) from public,anon,authenticated;
grant execute on function private.accountability_deletion(uuid,text) to service_role;
create function public.accountability_deletion(p_actor uuid,p_action text) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_deletion(p_actor,p_action)$$;
revoke all on function public.accountability_deletion(uuid,text) from public,anon,authenticated;
grant execute on function public.accountability_deletion(uuid,text) to service_role;
commit;
