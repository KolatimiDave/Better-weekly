-- Private task workflow extensions; no existing tasks are removed.
alter table public.daily_todos
 add column reminder_at timestamptz,
 add column calendar_sync boolean not null default false,
 add column sort_order integer check(sort_order>=0),
 add column deleted_at timestamptz,
 add column repeat_days jsonb not null default '[]'::jsonb,
 add constraint todo_calendar_requires_date check(not calendar_sync or due_date is not null),
 drop constraint daily_todos_repeat_rule_check,
 add constraint daily_todos_repeat_rule_check check(repeat_rule in ('none','daily','weekdays','weekly','monthly','custom')),
 add constraint todo_repeat_days_valid check(jsonb_typeof(repeat_days)='array' and repeat_days <@ '[1,2,3,4,5,6,7]'::jsonb and jsonb_array_length(repeat_days)<=7 and (repeat_rule<>'custom' or jsonb_array_length(repeat_days)>0));
grant insert (reminder_at,calendar_sync,sort_order,deleted_at,repeat_days), update (reminder_at,calendar_sync,sort_order,deleted_at,repeat_days) on public.daily_todos to authenticated;
create table public.personal_todo_lists (
 owner_id uuid not null references auth.users(id) on delete cascade,
 name text not null check(name=btrim(name) and char_length(name) between 1 and 60),
 created_at timestamptz not null default now(),
 primary key(owner_id,name)
);
alter table public.personal_todo_lists enable row level security;
revoke all on public.personal_todo_lists from public,anon,authenticated;
grant select,insert,delete on public.personal_todo_lists to authenticated;
create policy personal_todo_lists_own on public.personal_todo_lists for all to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
insert into public.personal_todo_lists(owner_id,name) select distinct owner_id,btrim(list_name) from public.daily_todos where list_name is not null on conflict do nothing;
create trigger personal_todo_list_signal after insert or delete on public.personal_todo_lists for each row execute function private.bump_personal_signal('owner_id');
create function private.register_personal_todo_list() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.list_name is not null then insert into public.personal_todo_lists(owner_id,name) values(new.owner_id,btrim(new.list_name)) on conflict do nothing; end if;
 return new;
end $$;
revoke execute on function private.register_personal_todo_list() from public,anon,authenticated;
create trigger register_personal_todo_list after insert or update of list_name on public.daily_todos for each row execute function private.register_personal_todo_list();
create function public.manage_personal_todo_list(p_action text,p_old text default null,p_name text default null) returns boolean language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null then raise exception 'Account required' using errcode='42501'; end if;
 if p_action='create' then
   insert into public.personal_todo_lists(owner_id,name) values(actor,btrim(p_name)); return true;
 end if;
 if p_action not in ('rename','delete') or not exists(select 1 from public.personal_todo_lists where owner_id=actor and name=p_old) then raise exception 'List unavailable' using errcode='23514'; end if;
 if p_action='rename' then
   if p_old=btrim(p_name) then return true; end if;
   insert into public.personal_todo_lists(owner_id,name) values(actor,btrim(p_name));
   update public.daily_todos set list_name=btrim(p_name) where owner_id=actor and list_name=p_old;
 else
   update public.daily_todos set list_name=null where owner_id=actor and list_name=p_old;
 end if;
 delete from public.personal_todo_lists where owner_id=actor and name=p_old;
 return true;
end $$;
revoke execute on function public.manage_personal_todo_list(text,text,text) from public,anon;
grant execute on function public.manage_personal_todo_list(text,text,text) to authenticated;
create or replace function public.personal_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('profile',to_jsonb(p),'revision',coalesce((select revision from public.account_change_signals where owner_id=(select auth.uid())),0),
 'todos',coalesce((select jsonb_agg(to_jsonb(a)-'owner_id'-'workspace_id'-'edited_at' order by a.id) from public.daily_todos a where a.owner_id=(select auth.uid())),'[]'::jsonb),
 'todo_lists',coalesce((select jsonb_agg(l.name order by l.name) from public.personal_todo_lists l where l.owner_id=(select auth.uid())),'[]'::jsonb))
 from public.account_profiles p where p.user_id=(select auth.uid())
$$;
CREATE OR REPLACE FUNCTION private.sync_personal_edit(mutation jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=auth.uid(); operation uuid:=(mutation->>'id')::uuid;
 target uuid:=(mutation->>'target')::uuid; action text:=mutation->>'action'; edits jsonb:=mutation->'values';
 actual_time timestamptz:=(mutation->>'editedAt')::timestamptz; effective_time timestamptz;
 item public.daily_todos%rowtype; receipt private.offline_receipts%rowtype;
begin
 if actor is null or not exists(select 1 from public.account_profiles where user_id=actor) then raise exception 'Account required' using errcode='42501'; end if;
 if operation is null or target is null or actual_time is null or action not in ('todo-add','todo-edit','todo-complete') then raise exception 'Invalid edit' using errcode='23514'; end if;
 insert into private.offline_receipts(owner_id,id,workspace_id,operation_kind,target_id)
 values(actor,operation,null,action,target) on conflict do nothing;
 if not found then
  select * into receipt from private.offline_receipts where owner_id=actor and id=operation;
  -- Pre-v2 receipts did not store action/target. Acknowledge legacy retries
  -- without making any additional mutation; new receipts require exact identity.
  if receipt.operation_kind is null or (receipt.workspace_id is null and receipt.operation_kind=action and receipt.target_id=target) then return true; end if;
  raise exception 'Edit identity already used' using errcode='23514';
 end if;
 effective_time:=least(actual_time,clock_timestamp());
 if action='todo-add' then
  if exists(select 1 from public.daily_todos where id=target and owner_id<>actor) then raise exception 'Record unavailable' using errcode='23514'; end if;
  insert into public.daily_todos(id,owner_id,title,created_at,edited_at,due_date,due_time,priority,list_name,notes,steps,my_day,repeat_rule,reminder_at,calendar_sync,sort_order,deleted_at,repeat_days) values(target,actor,edits->>'title',effective_time,effective_time,coalesce((edits->>'due_date')::date,null),coalesce((edits->>'due_time')::time,null),coalesce((edits->>'priority')::text,'normal'),coalesce((edits->>'list_name')::text,null),coalesce((edits->>'notes')::text,''),coalesce(edits->'steps','[]'::jsonb),coalesce((edits->>'my_day')::date,null),coalesce((edits->>'repeat_rule')::text,'none'),coalesce((edits->>'reminder_at')::timestamptz,null),coalesce((edits->>'calendar_sync')::boolean,false),coalesce((edits->>'sort_order')::integer,null),coalesce((edits->>'deleted_at')::timestamptz,null),coalesce(edits->'repeat_days','[]'::jsonb)) on conflict do nothing;
  return true;
 end if;
 select * into item from public.daily_todos where id=target and owner_id=actor for update;
 if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
 if effective_time>=item.edited_at then
  update public.daily_todos set title=coalesce(edits->>'title',item.title),
   completed_at=case when edits ? 'completed_at' then (edits->>'completed_at')::timestamptz else item.completed_at end,
   due_date=case when edits ? 'due_date' then (edits->>'due_date')::date else item.due_date end,
   due_time=case when edits ? 'due_time' then (edits->>'due_time')::time else item.due_time end,
   priority=case when edits ? 'priority' then (edits->>'priority')::text else item.priority end,
   list_name=case when edits ? 'list_name' then (edits->>'list_name')::text else item.list_name end,
   notes=case when edits ? 'notes' then (edits->>'notes')::text else item.notes end,
   steps=case when edits ? 'steps' then edits->'steps' else item.steps end,
   my_day=case when edits ? 'my_day' then (edits->>'my_day')::date else item.my_day end,
   repeat_rule=case when edits ? 'repeat_rule' then (edits->>'repeat_rule')::text else item.repeat_rule end,
   reminder_at=case when edits ? 'reminder_at' then (edits->>'reminder_at')::timestamptz else item.reminder_at end,
   calendar_sync=case when edits ? 'calendar_sync' then (edits->>'calendar_sync')::boolean else item.calendar_sync end,
   sort_order=case when edits ? 'sort_order' then (edits->>'sort_order')::integer else item.sort_order end,
   deleted_at=case when edits ? 'deleted_at' then (edits->>'deleted_at')::timestamptz else item.deleted_at end,
   repeat_days=case when edits ? 'repeat_days' then edits->'repeat_days' else item.repeat_days end,
   edited_at=effective_time where id=target and owner_id=actor;
 end if;
 return true;
end $function$
;
CREATE OR REPLACE FUNCTION private.accountability_export(p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare address text; profile jsonb;
begin
 address:=private.accountability_verified_email(p_actor);
 if address is null then return jsonb_build_object('error','verification_required'); end if;
 select jsonb_build_object('user_id',p.user_id,'display_name',p.display_name,'created_at',p.created_at,'email',address)
 into profile from public.account_profiles p where p.user_id=p_actor;
 if profile is null then return jsonb_build_object('error','unavailable'); end if;
 return jsonb_build_object(
  'exported_at',now(),'schema_version',1,'profile',profile,
  'scope','Your account, memberships and authored records, including ended relationships. Collaborative records and other people’s private data are excluded.',
  'memberships',coalesce((select jsonb_agg(jsonb_build_object('workspace_id',m.workspace_id,'label',w.label,'position',m.position,'archived_at',m.archived_at,'ended_at',w.ended_at)) from public.workspace_members m join public.workspaces w on w.id=m.workspace_id where m.user_id=p_actor),'[]'::jsonb),
  'annual_goals',coalesce((select jsonb_agg(to_jsonb(x)) from public.annual_goals x where x.owner_id=p_actor),'[]'::jsonb),
  'monthly_goals',coalesce((select jsonb_agg(to_jsonb(x)) from public.monthly_goals x where x.owner_id=p_actor),'[]'::jsonb),
  'weekly_priorities',coalesce((select jsonb_agg(to_jsonb(x)) from public.weekly_priorities x where x.owner_id=p_actor),'[]'::jsonb),
  'priority_history',coalesce((select jsonb_agg(to_jsonb(h)) from public.priority_history h join public.weekly_priorities p on p.workspace_id=h.workspace_id and p.id=h.priority_id where p.owner_id=p_actor),'[]'::jsonb),
  'checkins',coalesce((select jsonb_agg(to_jsonb(x)) from public.checkins x where x.owner_id=p_actor),'[]'::jsonb),
  'responses',coalesce((select jsonb_agg(to_jsonb(x)) from public.checkin_responses x where x.author_id=p_actor),'[]'::jsonb),
  'habits',coalesce((select jsonb_agg(to_jsonb(x)) from public.weekly_habits x where x.owner_id=p_actor),'[]'::jsonb),
  'schedule_overrides',coalesce((select jsonb_agg(to_jsonb(x)) from public.schedule_overrides x where x.owner_id=p_actor),'[]'::jsonb),
  'quarter_reviews',coalesce((select jsonb_agg(to_jsonb(x)) from public.quarter_reviews x where x.owner_id=p_actor),'[]'::jsonb),
  'goal_decisions',coalesce((select jsonb_agg(to_jsonb(x)) from public.goal_decisions x where x.owner_id=p_actor),'[]'::jsonb),
  'daily_todos',coalesce((select jsonb_agg(to_jsonb(x)) from public.daily_todos x where x.owner_id=p_actor),'[]'::jsonb),
  'todo_lists',coalesce((select jsonb_agg(to_jsonb(x)) from public.personal_todo_lists x where x.owner_id=p_actor),'[]'::jsonb),
  'preferences',coalesce((select jsonb_agg(to_jsonb(x)-'whatsapp') from public.workspace_preferences x where x.owner_id=p_actor),'[]'::jsonb),
  'sent_notes',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'workspace_id',x.workspace_id,'title',x.title,'body',x.body,'created_at',x.created_at)) from public.workspace_notices x where x.sender_id=p_actor),'[]'::jsonb),
  'calendar_preferences',(select jsonb_build_object('event_types',event_types,'reminder_minutes',reminder_minutes,'last_sync_at',last_sync_at) from public.google_calendar_links where owner_id=p_actor)
 );
end $function$
;
create or replace function private.repeat_personal_todo() returns trigger language plpgsql security definer set search_path='' as $$
declare next_date date; base_date date;
begin
 if new.completed_at is null and old.completed_at is not null then
  -- Undo completion removes only untouched automatic successors, never edited or completed work.
  delete from public.daily_todos where repeated_from=new.id and owner_id=new.owner_id and completed_at is null and deleted_at is null and edited_at=created_at;
  return new;
 end if;
 if new.completed_at is null or old.completed_at is not null or new.repeat_rule='none' or new.deleted_at is not null then return new; end if;
 base_date:=greatest(new.due_date,(new.completed_at at time zone 'Africa/Lagos')::date);
 next_date:=case new.repeat_rule when 'daily' then base_date+1 when 'weekdays' then base_date+1 when 'weekly' then new.due_date+7*((base_date-new.due_date)/7+1) when 'monthly' then (base_date+interval '1 month')::date when 'custom' then base_date+1 end;
 if new.repeat_rule='weekdays' then while extract(isodow from next_date)>5 loop next_date:=next_date+1; end loop; end if;
 if new.repeat_rule='custom' then while not (new.repeat_days @> jsonb_build_array(extract(isodow from next_date)::int)) loop next_date:=next_date+1; end loop; end if;
 insert into public.daily_todos(owner_id,workspace_id,title,due_date,due_time,priority,list_name,notes,steps,repeat_rule,repeated_from,repeat_days,calendar_sync,reminder_at)
 values(new.owner_id,new.workspace_id,new.title,next_date,new.due_time,new.priority,new.list_name,new.notes,
 coalesce((select jsonb_agg(jsonb_build_object('title',x->>'title','done',false) order by n) from jsonb_array_elements(new.steps) with ordinality as s(x,n)),'[]'::jsonb),
 new.repeat_rule,new.id,new.repeat_days,new.calendar_sync,new.reminder_at+(next_date-new.due_date)*interval '1 day') on conflict(repeated_from) do nothing;
 return new;
end $$;
revoke execute on function private.repeat_personal_todo() from public,anon,authenticated;
-- Use the existing verified device delivery queue. Notification text contains no task content.
create table private.personal_task_reminder_events(task_id uuid not null,scheduled_at timestamptz not null,notice_id uuid references public.workspace_notices(id) on delete cascade,primary key(task_id,scheduled_at));
alter table private.personal_task_reminder_events enable row level security;
revoke all on private.personal_task_reminder_events from public,anon,authenticated;
create index daily_todos_reminder_idx on public.daily_todos(reminder_at) where completed_at is null and deleted_at is null and reminder_at is not null;
create function private.plan_personal_task_reminders(clock_time timestamptz) returns integer language plpgsql security definer set search_path='' as $$
declare item record; notice uuid; added integer:=0;
begin
 for item in
  select t.id,t.owner_id,t.reminder_at,m.workspace_id from public.daily_todos t
  cross join lateral(select workspace_id from public.workspace_members where user_id=t.owner_id and archived_at is null and private.workspace_open(workspace_id) order by workspace_id limit 1) m
  where t.deleted_at is null and t.completed_at is null and t.reminder_at<=clock_time and t.reminder_at>clock_time-interval '1 day'
  and exists(select 1 from public.push_devices d where d.owner_id=t.owner_id)
  and not exists(select 1 from private.personal_task_reminder_events e where e.task_id=t.id and e.scheduled_at=t.reminder_at)
 loop
  insert into private.personal_task_reminder_events(task_id,scheduled_at) values(item.id,item.reminder_at) on conflict do nothing;
  if not found then continue; end if;
  insert into public.workspace_notices(workspace_id,recipient_id,title,body,destination,show_in_app) values(item.workspace_id,item.owner_id,'Personal task reminder','Open your private to-do list.','personal',false) returning id into notice;
  update private.personal_task_reminder_events set notice_id=notice where task_id=item.id and scheduled_at=item.reminder_at;
  perform private.enqueue_delivery(notice,true,false);
  added:=added+1;
 end loop;
 return added;
end $$;
revoke execute on function private.plan_personal_task_reminders(timestamptz) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.plan_reminders(clock_time timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      where m.archived_at is null and private.workspace_open(m.workspace_id)
    ), schedule as (
      select *,
        case when (event->>'time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (event->>'time')::time
          else coalesce(reminder_time,time '19:00') end as at_time,
        case when jsonb_typeof(event->'channels')='array' then event->'channels' else coalesce(to_jsonb(channels),'["in_app","push"]'::jsonb) end as active_channels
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
  return added + private.plan_personal_task_reminders(clock_time);
end
$function$
;
CREATE OR REPLACE FUNCTION private.claim_delivery_jobs()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with selected as (
    select d.id from private.delivery_jobs d where d.sent_at is null and d.next_at<=now()
      and d.attempts<5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes')
      and exists(select 1 from public.workspace_notices n join public.workspace_members m on m.workspace_id=n.workspace_id and m.user_id=n.recipient_id where n.id=d.notice_id and m.archived_at is null and private.workspace_open(n.workspace_id))
      and (not exists(select 1 from public.workspace_notices n where n.id=d.notice_id and n.destination='personal') or exists(select 1 from private.personal_task_reminder_events e join public.daily_todos t on t.id=e.task_id where e.notice_id=d.notice_id and t.completed_at is null and t.deleted_at is null and t.reminder_at=e.scheduled_at))
      and (d.channel='push' or (
        exists(select 1 from vault.secrets where name='better_weekly_email_key') and
        exists(select 1 from vault.secrets where name='better_weekly_email_from')))
    order by d.next_at limit 25 for update skip locked
  ), claim as (
    update private.delivery_jobs d set claim_at=now(),attempts=d.attempts+1
    where d.id in (select id from selected) returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'channel',c.channel,'device',c.device_id,'email',c.email,
    'title',n.title,'body',n.body,'destination',case when n.destination='personal' then 'personal' else 'w/'||n.workspace_id||'/'||n.destination end,'subscription',s.subscription)), '[]'::jsonb)
  from claim c join public.workspace_notices n on n.id=c.notice_id
  left join public.push_devices s on s.id=c.device_id;
$function$
;
