begin;

alter table public.weekly_priorities
  add column blocker text not null default '' check (length(blocker) <= 1000),
  add column predecessor_id uuid references public.weekly_priorities(id),
  add column carry_count smallint not null default 0 check (carry_count >= 0);
alter table public.weekly_priorities alter column slot drop not null;
alter table public.weekly_priorities drop constraint weekly_priorities_status_check;
alter table public.weekly_priorities add constraint weekly_priorities_status_check
  check (status in ('on_track','blocked','done','carried','dropped','broken_down'));
alter table public.weekly_priorities add constraint weekly_priorities_active_slot_check
  check ((slot is null) = (status in ('carried','dropped','broken_down')));
grant update (title, monthly_goal_id, blocker) on public.weekly_priorities to authenticated;

alter table public.checkins add column priority_id uuid;
alter table public.weekly_priorities add unique(workspace_id,id);
alter table public.checkins add foreign key(workspace_id,priority_id) references public.weekly_priorities(workspace_id,id);
grant update (priority_id) on public.checkins to authenticated;

create table public.priority_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  priority_id uuid not null references public.weekly_priorities(id),
  title text not null,
  status text not null,
  blocker text not null,
  recorded_at timestamptz not null default now()
);

create table public.weekly_habits (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  week_start date not null check (extract(isodow from week_start)=1),
  title text not null check(length(btrim(title)) between 1 and 160),
  ticks smallint not null default 0 check(ticks between 0 and 127),
  unique(workspace_id,owner_id,week_start),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id)
);

create table public.schedule_overrides (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  week_start date not null check (extract(isodow from week_start)=1),
  kind text not null check(kind in ('wednesday','friday','sunday')),
  scheduled_for date not null check(scheduled_for between week_start and week_start+6),
  unique(workspace_id,week_start,kind),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id)
);

create table public.quarter_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  period date not null check (extract(day from period)=1 and extract(month from period) in (1,4,7,10)),
  progress text not null default '' check(length(progress)<=2000),
  lessons text not null default '' check(length(lessons)<=2000),
  adjustment text not null default '' check(length(adjustment)<=2000),
  unique(workspace_id,owner_id,period),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id)
);

create table public.workspace_preferences (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  reminder_time time not null default '19:00',
  channels text[] not null default '{in_app}' check(channels <@ array['in_app','push','email','calendar']::text[]),
  whatsapp text not null default '' check(whatsapp='' or whatsapp ~ '^[1-9][0-9]{6,14}$'),
  unique(workspace_id,owner_id),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id)
);

create table public.shared_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  timeline text not null check (timeline in ('weekly','quarterly')),
  period date not null,
  proposer uuid not null,
  title text not null check(length(btrim(title)) between 1 and 160),
  scheduled_for date,
  scheduled_time time,
  note text not null default '' check(length(note)<=1000),
  revision integer not null check(revision>0),
  state text not null check(state in ('pending','suggested','agreed','completed')),
  suggestion text not null default '' check(length(suggestion)<=1000),
  last_agreed jsonb,
  unique(workspace_id,timeline,period),
  foreign key(workspace_id,proposer) references public.workspace_members(workspace_id,user_id),
  check(scheduled_time is null or scheduled_for is not null)
);

create table public.workspace_notices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  recipient_id uuid not null,
  sender_id uuid,
  title text not null,
  body text not null default '',
  destination text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (workspace_id,recipient_id) references public.workspace_members(workspace_id,user_id)
);

create table public.priority_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  source_id uuid not null references public.weekly_priorities(id),
  target_id uuid not null references public.weekly_priorities(id),
  status text not null default 'pending' check(status in ('pending','confirmed','declined')),
  check(source_id<>target_id),
  unique(source_id,target_id),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id)
);

do $$
declare t text;
begin
  foreach t in array array['priority_history','weekly_habits','schedule_overrides','quarter_reviews','workspace_preferences','shared_plans','workspace_notices','priority_links']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
  end loop;
  foreach t in array array['priority_history','weekly_habits','schedule_overrides','quarter_reviews','shared_plans','priority_links']
  loop
    execute format('create policy partner_read on public.%I for select to authenticated using
      (workspace_id in(select workspace_id from public.workspace_members))',t);
  end loop;
  foreach t in array array['weekly_habits','schedule_overrides','quarter_reviews','workspace_preferences']
  loop
    execute format('grant insert on public.%I to authenticated',t);
    execute format('create policy own_insert on public.%I for insert to authenticated with check
      (owner_id=(select auth.uid()) and workspace_id in(select workspace_id from public.workspace_members))',t);
    if t<>'schedule_overrides' then
      execute format('create policy own_update on public.%I for update to authenticated
        using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()))',t);
    end if;
  end loop;
end $$;

create policy partner_reschedule on public.schedule_overrides for update to authenticated
  using (workspace_id in(select workspace_id from public.workspace_members))
  with check (workspace_id in(select workspace_id from public.workspace_members));
grant update(title,ticks) on public.weekly_habits to authenticated;
grant update(scheduled_for) on public.schedule_overrides to authenticated;
grant update(progress,lessons,adjustment) on public.quarter_reviews to authenticated;
grant update(reminder_time,channels,whatsapp) on public.workspace_preferences to authenticated;
grant update(read_at) on public.workspace_notices to authenticated;

create policy own_preferences on public.workspace_preferences for select to authenticated
  using(owner_id=(select auth.uid()));
create policy receive_notices on public.workspace_notices for select to authenticated
  using(recipient_id=(select auth.uid()));
create policy read_notice on public.workspace_notices for update to authenticated
  using(recipient_id=(select auth.uid())) with check(recipient_id=(select auth.uid()));

create function private.track_priority() returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if tg_op='INSERT' then
    insert into public.priority_history(workspace_id,priority_id,title,status,blocker)
      values(new.workspace_id,new.id,new.title,new.status,new.blocker);
  elsif (old.title,old.status,old.blocker) is distinct from (new.title,new.status,new.blocker) then
    insert into public.priority_history(workspace_id,priority_id,title,status,blocker)
      values(old.workspace_id,old.id,old.title,old.status,old.blocker);
  end if;
  return new;
end
$$;
revoke all on function private.track_priority() from public, anon, authenticated;
create trigger track_priority after insert or update of title,status,blocker on public.weekly_priorities
  for each row execute function private.track_priority();

-- One guarded RPC performs transitions and their corresponding inbox writes atomically.
create function private.workspace_action(action text, payload jsonb) returns jsonb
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
  select * into actor from public.workspace_members where user_id=auth.uid();
  if not found then raise exception 'Workspace membership required'; end if;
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
        where recipient_id=actor.user_id and destination='priority/'||suggestion.source_id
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
revoke all on function private.workspace_action(text,jsonb) from public, anon, authenticated;
grant usage on schema private to authenticated;
grant execute on function private.workspace_action(text,jsonb) to authenticated;

create function public.workspace_action(action text,payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.workspace_action(action,payload);
$$;
revoke all on function public.workspace_action(text,jsonb) from public, anon, authenticated;
grant execute on function public.workspace_action(text,jsonb) to authenticated;

commit;
