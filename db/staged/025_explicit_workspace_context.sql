-- STAGED ONLY. Requires staged 024. Do not apply before frontend and remaining services are migrated.
begin;
-- Resolve exact membership. Old clients may omit a workspace only if their
-- membership is unambiguous. No mutable global active-workspace session.
create function private.resolve_workspace(p_workspace uuid) returns public.workspace_members
language plpgsql stable security invoker set search_path='' as $$
declare m public.workspace_members%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_workspace is null then
   if (select count(*) from public.workspace_members where user_id=auth.uid())>1 then
     raise exception 'Explicit workspace required' using errcode='42501'; end if;
   select * into m from public.workspace_members where user_id=auth.uid();
 else
   select * into m from public.workspace_members where user_id=auth.uid() and workspace_id=p_workspace;
   if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
 end if;
 return m;
end $$;
revoke all on function private.resolve_workspace(uuid) from public,anon,authenticated;
grant execute on function private.resolve_workspace(uuid) to authenticated;

-- Enforce workspace relationships even for direct API inserts, not only RPCs.
alter table public.weekly_priorities add constraint bw_predecessor_workspace_fk foreign key(workspace_id,predecessor_id) references public.weekly_priorities(workspace_id,id);
alter table public.priority_links add constraint bw_link_source_workspace_fk foreign key(workspace_id,source_id) references public.weekly_priorities(workspace_id,id);
alter table public.priority_links add constraint bw_link_target_workspace_fk foreign key(workspace_id,target_id) references public.weekly_priorities(workspace_id,id);
alter table public.priority_history add constraint bw_history_priority_workspace_fk foreign key(workspace_id,priority_id) references public.weekly_priorities(workspace_id,id);
alter table public.monthly_goals add unique(workspace_id,id);
alter table public.priority_history add constraint bw_history_goal_workspace_fk foreign key(workspace_id,monthly_goal_id) references public.monthly_goals(workspace_id,id);
alter table public.priority_links add unique(workspace_id,id);
alter table public.workspace_notices add constraint bw_notice_request_workspace_fk foreign key(workspace_id,request_id) references public.priority_links(workspace_id,id);
alter table private.offline_receipts add column workspace_id uuid references public.workspaces(id);
update private.offline_receipts r set workspace_id=m.workspace_id from public.workspace_members m where m.user_id=r.owner_id and (select count(*) from public.workspace_members x where x.user_id=r.owner_id)=1;
-- Historical orphan receipts remain preserved, but cannot acknowledge a different workspace.
alter table private.reminder_events add column workspace_id uuid references public.workspaces(id);
update private.reminder_events r set workspace_id=m.workspace_id from public.workspace_members m where m.user_id=r.recipient_id and (select count(*) from public.workspace_members x where x.user_id=r.recipient_id)=1;
-- Fail migration rather than guess which workspace owns an ambiguous past event.
alter table private.reminder_events alter column workspace_id set not null;
alter table private.reminder_events drop constraint reminder_events_pkey;
alter table private.reminder_events add primary key(recipient_id,workspace_id,week_start,kind);

create or replace function private.workspace_action(action text, payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
<<actions>>
declare
  actor public.workspace_members%rowtype;
  partner public.workspace_members%rowtype;
  p public.shared_plans%rowtype;
  task public.weekly_priorities%rowtype;
  other_task public.weekly_priorities%rowtype;
  suggestion public.priority_links%rowtype;
  kind text := payload->>'timeline';
  period_start date := (payload->>'period')::date;
  due date := (nullif(payload->>'date',''))::date;
  clock_time time := (nullif(payload->>'time',''))::time;
  next_slot smallint;
  next_week date;
  title text := btrim(payload->>'title');
  note text := btrim(coalesce(payload->>'note',''));
  route text;
  recipient uuid;
  response jsonb := '{}'::jsonb;
begin
  select * into actor from private.resolve_workspace((payload->>'workspace_id')::uuid);
  if actor.workspace_id is null then raise exception 'Workspace membership required'; end if;
  select * into partner from public.workspace_members where workspace_id=actor.workspace_id
    and user_id<>actor.user_id;

  if action in ('partner','nudge') then
    if action='partner' then return jsonb_build_object('name',partner.display_name,'position',actor.position); end if;
    if partner.user_id is null or length(note) not between 1 and 500 then raise exception 'A partner and note are required'; end if;
    if payload ? 'id' then
      select * into task from public.weekly_priorities
        where id=(payload->>'id')::uuid and workspace_id=actor.workspace_id;
      if not found then raise exception 'Priority unavailable'; end if;
    end if;
    insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination)
      values(actor.workspace_id,partner.user_id,actor.user_id,'Note from '||actor.display_name,note,
      case when task.id is null then 'week' else 'priority/'||task.id end);
    return response;
  end if;

  if action in ('carry','break_down','drop','flag_link','confirm_link','decline_link') then
    if action in ('confirm_link','decline_link') then
      select * into suggestion from public.priority_links where id=(payload->>'id')::uuid
        and workspace_id=actor.workspace_id and status='pending' for update;
      if not found or suggestion.owner_id=actor.user_id then raise exception 'Link request unavailable'; end if;
      update public.priority_links set status=case when action='confirm_link' then 'confirmed' else 'declined' end
        where id=suggestion.id;
      update public.workspace_notices set read_at=now()
        where workspace_id=actor.workspace_id and recipient_id=actor.user_id and destination='priority/'||suggestion.source_id
          and title='Confirm a suggested priority link';
      return response;
    end if;
    select * into task from public.weekly_priorities where id=(payload->>'id')::uuid
      and workspace_id=actor.workspace_id for update;
    if not found then raise exception 'Priority unavailable'; end if;
    if action='flag_link' then
      select * into other_task from public.weekly_priorities where id=(payload->>'target')::uuid
        and workspace_id=actor.workspace_id;
      if not found or partner.user_id is null or task.id=other_task.id then raise exception 'Choose a different priority'; end if;
      insert into public.priority_links(workspace_id,owner_id,source_id,target_id)
        values(actor.workspace_id,actor.user_id,task.id,other_task.id);
      insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination)
        values(actor.workspace_id,partner.user_id,actor.user_id,'Confirm a suggested priority link',
          task.title||' · '||other_task.title,'priority/'||task.id);
      return response;
    end if;
    if task.owner_id<>actor.user_id or task.status not in ('on_track','blocked') then
      raise exception 'This priority is no longer open';
    end if;
    if action<>'drop' then
      next_week := task.week_start + 7;
      select next into next_slot from generate_series(1,3) next where not exists
        (select 1 from public.weekly_priorities w where w.workspace_id=actor.workspace_id
          and w.owner_id=actor.user_id and w.week_start=next_week and w.slot=next)
        order by next limit 1;
      if next_slot is null then raise exception 'Next week is full'; end if;
      insert into public.weekly_priorities(workspace_id,owner_id,monthly_goal_id,title,week_start,slot,predecessor_id,carry_count)
        values(actor.workspace_id,actor.user_id,task.monthly_goal_id,
          case when action='break_down' then title else task.title end,next_week,next_slot,task.id,
          task.carry_count+case when action='carry' then 1 else 0 end)
        returning id into other_task.id;
      if action='carry' and task.carry_count=1 then
        insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination)
          select actor.workspace_id,m.user_id,actor.user_id,'Talk through a blocker',task.title,'priority/'||other_task.id
          from public.workspace_members m where m.workspace_id=actor.workspace_id;
      end if;
    end if;
    update public.weekly_priorities set status=case action when 'carry' then 'carried' when 'break_down'
      then 'broken_down' else 'dropped' end,slot=null where id=task.id;
    return response;
  end if;

  if kind not in ('weekly','quarterly') or period_start is null or kind is null
    or (kind='weekly' and extract(isodow from period_start)<>1)
    or (kind='quarterly' and (extract(day from period_start)<>1 or extract(month from period_start) not in (1,4,7,10)))
    then raise exception 'Invalid planning period'; end if;
  if partner.user_id is null then raise exception 'Your partner must join first'; end if;
  route := case when kind='weekly' then 'activity/' else 'quarter/' end||period_start;
  select * into p from public.shared_plans where workspace_id=actor.workspace_id and timeline=kind
    and period=period_start for update;
  if (coalesce(p.revision,0) <> coalesce((payload->>'revision')::integer,-1)) then
    raise exception 'Plan changed. Refresh and try again' using errcode='40001';
  end if;

  if action='propose' then
    if (kind='weekly' and p.id is null and actor.position<>1+mod((period_start-date '2026-12-07')/7+100000,2))
      or (p.id is not null and p.proposer<>actor.user_id) then raise exception 'It is your partner’s turn to propose'; end if;
    if due is not null and (due<period_start or due>=case when kind='weekly' then period_start+7
      else (period_start+interval '3 months')::date end) then raise exception 'The activity date must be within its period'; end if;
    if p.id is null then
      insert into public.shared_plans(workspace_id,timeline,period,proposer,title,scheduled_for,scheduled_time,note,revision,state)
        values(actor.workspace_id,kind,period_start,actor.user_id,title,due,clock_time,note,1,'pending');
    else
      update public.shared_plans set title=actions.title,scheduled_for=due,scheduled_time=clock_time,
        note=actions.note,revision=p.revision+1,state='pending',suggestion=''
        where id=p.id;
    end if;
    recipient:=partner.user_id;
    title:='A plan needs your response';
  elsif p.id is null then raise exception 'No plan to update';
  elsif action='suggest' and actor.user_id<>p.proposer and p.state in ('pending','agreed') and length(note)>0 then
    update public.shared_plans set state='suggested',suggestion=actions.note,revision=p.revision+1 where id=p.id;
    recipient:=p.proposer;
    title:='A change was suggested';
  elsif ((action='keep' and actor.user_id=p.proposer) or (action='withdraw' and actor.user_id<>p.proposer)) and p.state='suggested' then
    update public.shared_plans set state=case when last_agreed->>'title'=p.title
      and last_agreed->>'date' is not distinct from p.scheduled_for::text
      and last_agreed->>'time' is not distinct from p.scheduled_time::text
      and last_agreed->>'note'=p.note then 'agreed' else 'pending' end,
      suggestion='',revision=p.revision+1 where id=p.id;
    recipient:=partner.user_id;
    title:='The proposed plan was kept';
  elsif action='agree' and actor.user_id<>p.proposer and p.state='pending' then
    update public.shared_plans set state='agreed',revision=p.revision+1,last_agreed=jsonb_build_object(
      'title',p.title,'date',p.scheduled_for,'time',p.scheduled_time,'note',p.note) where id=p.id;
    recipient:=p.proposer;
    title:='You both agreed to the plan';
  elsif (action='complete' and p.state='agreed') or (action='undo' and p.state='completed') then
    update public.shared_plans set state=case when action='complete' then 'completed' else 'agreed' end,
      revision=p.revision+1 where id=p.id;
    return response;
  else raise exception 'That action is no longer available';
  end if;
  update public.workspace_notices set read_at=now()
    where workspace_id=actor.workspace_id and destination=route and read_at is null;
  insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination)
    values(actor.workspace_id,recipient,actor.user_id,title,note,route);
  return response;
end
$$;

create or replace function private.priority_link_action(action text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor public.workspace_members%rowtype;
  partner public.workspace_members%rowtype;
  source public.weekly_priorities%rowtype;
  target public.weekly_priorities%rowtype;
  request public.priority_links%rowtype;
  request_key uuid;
begin
  select * into actor from private.resolve_workspace((payload->>'workspace_id')::uuid);
  if actor.workspace_id is null then raise exception 'Workspace membership required'; end if;
  if action='flag_link' then
    select * into partner from public.workspace_members where workspace_id=actor.workspace_id and user_id<>actor.user_id;
    if partner.user_id is null then raise exception 'Your partner must join first'; end if;
    select * into source from public.weekly_priorities where workspace_id=actor.workspace_id and id=(payload->>'id')::uuid;
    select * into target from public.weekly_priorities where workspace_id=actor.workspace_id and id=(payload->>'target')::uuid;
    if source.id is null or target.id is null or source.id=target.id then raise exception 'Choose a different priority'; end if;
    perform pg_advisory_xact_lock(hashtextextended(least(source.id,target.id)::text||greatest(source.id,target.id)::text,0));
    if exists(select 1 from public.priority_links where (source_id,target_id) in ((source.id,target.id),(target.id,source.id))
      and status<>'declined') then raise exception 'A link already exists for these priorities'; end if;
    insert into public.priority_links(workspace_id,owner_id,source_id,target_id)
      values(actor.workspace_id,actor.user_id,source.id,target.id)
      on conflict(source_id,target_id) do update set status='pending',owner_id=excluded.owner_id
      returning id into request_key;
    insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination,request_id)
      values(actor.workspace_id,partner.user_id,actor.user_id,'Confirm a suggested priority link',
        source.title||' · '||target.title,'priority/'||source.id,request_key);
  elsif action in ('confirm_link','decline_link') then
    select * into request from public.priority_links where id=(payload->>'id')::uuid and workspace_id=actor.workspace_id
      and status='pending' and owner_id<>actor.user_id for update;
    if not found then raise exception 'Link request unavailable'; end if;
    update public.priority_links set status=case when action='confirm_link' then 'confirmed' else 'declined' end
      where id=request.id;
    update public.workspace_notices set show_in_app=false,read_at=now()
      where workspace_id=actor.workspace_id and recipient_id=actor.user_id and request_id=request.id;
  else raise exception 'Unsupported priority link action';
  end if;
  return '{}'::jsonb;
end
$$;

create or replace function private.sync_workspace_edit(mutation jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  actor public.workspace_members%rowtype;
  task public.weekly_priorities%rowtype;
  todo public.daily_todos%rowtype;
  prior public.priority_history%rowtype;
  target uuid := (mutation->>'target')::uuid;
  action text := mutation->>'action';
  edits jsonb := mutation->'values';
  actual_time timestamptz := (mutation->>'editedAt')::timestamptz;
  effective_time timestamptz;
  operation uuid := (mutation->>'id')::uuid;
  goal uuid;
  renamed text;
  new_status text;
  new_blocker text;
begin
  select * into actor from private.resolve_workspace((mutation->>'workspace_id')::uuid);
  if actor.workspace_id is null then raise exception 'Workspace membership required'; end if;
  if operation is null or actual_time is null then raise exception 'Missing edit identity'; end if;

  insert into private.offline_receipts(owner_id,id,workspace_id) values(actor.user_id,operation,actor.workspace_id) on conflict do nothing;
  if not found then
    if not exists(select 1 from private.offline_receipts where owner_id=actor.user_id and id=operation and workspace_id=actor.workspace_id) then raise exception 'Edit identity belongs to another workspace' using errcode='23514'; end if;
    return true;
  end if;
  effective_time := case when action='restore' then clock_timestamp() else least(actual_time,clock_timestamp()) end;

  if action in ('priority','restore') then
    select * into task from public.weekly_priorities where id=target and workspace_id=actor.workspace_id and owner_id=actor.user_id and slot is not null for update;
    if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
    if action='restore' then
      select * into prior from public.priority_history where id=(edits->>'version')::uuid and priority_id=task.id and workspace_id=actor.workspace_id;
      if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
      goal:=coalesce(prior.monthly_goal_id,task.monthly_goal_id);
      renamed:=prior.title;
      new_status:=prior.status;
      new_blocker:=prior.blocker;
    else
      goal:=coalesce((edits->>'monthly_goal_id')::uuid,task.monthly_goal_id);
      renamed:=coalesce(edits->>'title',task.title);
      new_status:=coalesce(edits->>'status',task.status);
      new_blocker:=coalesce(edits->>'blocker',task.blocker);
    end if;
    if new_status not in ('on_track','blocked','done') then raise exception 'Status cannot be restored' using errcode='23514'; end if;
    if effective_time >= task.edited_at then
      update public.weekly_priorities set title=renamed,status=new_status,blocker=new_blocker,monthly_goal_id=goal,
        edited_at=effective_time where id=task.id;
    else
      insert into public.priority_history(workspace_id,priority_id,title,status,blocker,monthly_goal_id,edit_time)
        values(actor.workspace_id,task.id,renamed,new_status,new_blocker,goal,effective_time);
    end if;
    return true;
  end if;

  if action='todo-add' then
    insert into public.daily_todos(id,workspace_id,owner_id,title,created_at,edited_at)
      values(target,actor.workspace_id,actor.user_id,edits->>'title',effective_time,effective_time) on conflict do nothing;
    return true;
  end if;
  if action in ('todo-edit','todo-complete') then
    select * into todo from public.daily_todos where id=target and workspace_id=actor.workspace_id and owner_id=actor.user_id for update;
    if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
    if effective_time >= todo.edited_at then
      update public.daily_todos set title=coalesce(edits->>'title',todo.title),
        completed_at=case when edits ? 'completed_at' then (edits->>'completed_at')::timestamptz else todo.completed_at end,
        edited_at=effective_time where id=target;
    end if;
    return true;
  end if;
  raise exception 'Unsupported edit';
end
$$;

create function public.workspace_snapshot_v2(p_workspace uuid,p_week date,p_priority uuid default null,p_quarter date default null,p_full_quarter boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
with member as (
  select workspace_id,display_name from private.resolve_workspace(p_workspace) where workspace_id is not null
), period as (
  select coalesce(p_quarter,date_trunc('quarter',p_week)::date) q
)
select jsonb_build_object(
  'membership',to_jsonb(m),
  'revision',coalesce((select revision from public.workspace_change_signals where owner_id=(select auth.uid()) and workspace_id=m.workspace_id),0),
  'annual',coalesce((select jsonb_agg(to_jsonb(a) order by a.year desc,a.title) from public.annual_goals a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'monthly',coalesce((select jsonb_agg(to_jsonb(a) order by a.month desc,a.title) from public.monthly_goals a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'priorities',coalesce((select jsonb_agg(to_jsonb(a) order by a.slot) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.week_start between p_week-21 and p_week),'[]'::jsonb),
  'checkins',coalesce((select jsonb_agg(to_jsonb(a)) from public.checkins a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
  'responses',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.checkin_responses a join public.checkins c on c.id=a.checkin_id where a.workspace_id=m.workspace_id and c.week_start=p_week),'[]'::jsonb),
  'todos',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'completed_at',a.completed_at,'created_at',a.created_at) order by a.id) from public.daily_todos a where a.workspace_id=m.workspace_id and a.owner_id=(select auth.uid())),'[]'::jsonb),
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
)
from member m cross join period p;
$$;

revoke all on function public.workspace_snapshot_v2(uuid,date,uuid,date,boolean) from public,anon,authenticated;
grant execute on function public.workspace_snapshot_v2(uuid,date,uuid,date,boolean) to authenticated;
create or replace function public.workspace_snapshot(p_week date,p_priority uuid default null,p_quarter date default null,p_full_quarter boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
 select public.workspace_snapshot_v2(null,p_week,p_priority,p_quarter,p_full_quarter)
$$;
create or replace function private.plan_reminders(clock_time timestamptz) returns integer
language plpgsql security definer set search_path='' as $$
declare
  local_date date := (clock_time at time zone 'Africa/Lagos')::date;
  monday date := local_date - (extract(isodow from local_date)::int-1);
  current_minute time := (clock_time at time zone 'Africa/Lagos')::time;
  item record;
  event_key text;
  notice uuid;
  added integer := 0;
begin
  for item in
    with preferences as (
      select m.workspace_id,m.user_id as owner_id,p.reminder_time,p.channels,k.kind,k.title,
        p.event_reminders->k.kind as event,
        coalesce(s.scheduled_for,monday+k.day_offset) as due
      from public.workspace_members m
      left join public.workspace_preferences p on p.workspace_id=m.workspace_id and p.owner_id=m.user_id
      cross join (values ('wednesday',2,'Midweek check-in'),('friday',4,'Friday review'),('sunday',6,'Sunday reflection'))
        k(kind,day_offset,title)
      left join public.schedule_overrides s on s.workspace_id=m.workspace_id and s.week_start=monday and s.kind=k.kind
    ), schedule as (
      select *,
        case when (event->>'time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (event->>'time')::time
          else coalesce(reminder_time,time '19:00') end as at_time,
        case when jsonb_typeof(event->'channels')='array' then event->'channels' else coalesce(to_jsonb(channels),'["in_app"]'::jsonb) end as active_channels
      from preferences
    )
    select * from schedule where due=local_date and at_time<=current_minute
      and active_channels ?| array['in_app','push','email']
      and not exists (select 1 from public.checkins c where c.workspace_id=schedule.workspace_id
        and c.owner_id=schedule.owner_id and c.week_start=monday and c.kind=schedule.kind)
  loop
    insert into private.reminder_events(recipient_id,workspace_id,week_start,kind)
      values(item.owner_id,item.workspace_id,monday,item.kind) on conflict do nothing returning kind into event_key;
    if not found then continue; end if;
    insert into public.workspace_notices(workspace_id,recipient_id,title,body,destination,show_in_app)
      values(item.workspace_id,item.owner_id,item.title,'Open Better Weekly to write your check-in.',
        'checkins/'||monday||'/'||item.kind,item.active_channels ? 'in_app') returning id into notice;
    perform private.enqueue_delivery(notice,item.active_channels ? 'push',item.active_channels ? 'email');
    added:=added+1;
  end loop;
  return added;
end
$$;

commit;
