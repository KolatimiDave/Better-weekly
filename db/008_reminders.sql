begin;

alter table public.workspace_preferences
  add column event_reminders jsonb not null default '{}' check(jsonb_typeof(event_reminders)='object');
grant update(event_reminders) on public.workspace_preferences to authenticated;
alter table public.workspace_notices add column show_in_app boolean not null default true;

create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  endpoint text not null check(length(endpoint)<=2000 and endpoint ~ '^https://(fcm\.googleapis\.com|[^/]+\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[^/]+\.notify\.windows\.com)/'),
  subscription jsonb not null check(jsonb_typeof(subscription)='object' and subscription->>'endpoint'=endpoint),
  unique(owner_id,endpoint),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id)
);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from public,anon,authenticated;
grant select,insert,delete on public.push_devices to authenticated;
grant update(subscription) on public.push_devices to authenticated;
create policy own_device on public.push_devices for all to authenticated
  using(owner_id=(select auth.uid()))
  with check(owner_id=(select auth.uid()) and workspace_id in(select workspace_id from public.workspace_members));

create table private.reminder_events (
  recipient_id uuid not null references auth.users(id),
  week_start date not null,
  kind text not null,
  primary key(recipient_id,week_start,kind)
);
alter table private.reminder_events enable row level security;

create table private.delivery_jobs (
  id uuid primary key default gen_random_uuid(),
  notice_id uuid not null references public.workspace_notices(id),
  channel text not null check(channel in ('push','email')),
  device_id uuid references public.push_devices(id) on delete cascade,
  email text,
  claim_at timestamptz,
  next_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts smallint not null default 0,
  unique nulls not distinct (notice_id,channel,device_id),
  check((channel='push' and device_id is not null) or (channel='email' and email is not null))
);
alter table private.delivery_jobs enable row level security;

create function private.enqueue_delivery(notice uuid, push boolean, email boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if push then
    insert into private.delivery_jobs(notice_id,channel,device_id)
      select n.id,'push',d.id from public.workspace_notices n join public.push_devices d
        on d.owner_id=n.recipient_id and d.workspace_id=n.workspace_id where n.id=notice
      on conflict do nothing;
  end if;
  if email then
    insert into private.delivery_jobs(notice_id,channel,email)
      select n.id,'email',u.email from public.workspace_notices n join auth.users u on u.id=n.recipient_id
        where n.id=notice and u.email is not null on conflict do nothing;
  end if;
end
$$;

create function private.enqueue_partner_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.sender_id is not null and new.recipient_id<>new.sender_id then
    perform private.enqueue_delivery(new.id,true,false);
  end if;
  return new;
end
$$;
create trigger enqueue_partner_notice after insert on public.workspace_notices
  for each row execute function private.enqueue_partner_notice();

create function private.plan_reminders(clock_time timestamptz) returns integer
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
      select p.*, k.kind,k.day_offset,k.title,p.event_reminders->k.kind as event,
        coalesce(s.scheduled_for,monday+k.day_offset) as due
      from public.workspace_preferences p
      cross join (values ('wednesday',2,'Midweek check-in'),('friday',4,'Friday review'),('sunday',6,'Sunday reflection'))
        k(kind,day_offset,title)
      left join public.schedule_overrides s on s.workspace_id=p.workspace_id and s.week_start=monday and s.kind=k.kind
    ), schedule as (
      select *,
        case when (event->>'time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then (event->>'time')::time
          else reminder_time end as at_time,
        case when jsonb_typeof(event->'channels')='array' then event->'channels' else to_jsonb(channels) end as active_channels
      from preferences
    )
    select * from schedule where due=local_date and at_time<=current_minute
      and active_channels ?| array['in_app','push','email']
      and not exists (select 1 from public.checkins c where c.workspace_id=schedule.workspace_id
        and c.owner_id=schedule.owner_id and c.week_start=monday and c.kind=schedule.kind)
  loop
    insert into private.reminder_events(recipient_id,week_start,kind)
      values(item.owner_id,monday,item.kind) on conflict do nothing returning kind into event_key;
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

create function private.claim_delivery_jobs() returns jsonb
language sql security definer set search_path='' as $$
  with selected as (
    select d.id from private.delivery_jobs d where d.sent_at is null and d.next_at<=now()
      and d.attempts<5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes')
    order by d.next_at limit 25 for update skip locked
  ), claim as (
    update private.delivery_jobs d set claim_at=now(),attempts=d.attempts+1
    where d.id in (select id from selected) returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'channel',c.channel,'device',c.device_id,'email',c.email,
    'title',n.title,'body',n.body,'destination',n.destination,'subscription',s.subscription)), '[]'::jsonb)
  from claim c join public.workspace_notices n on n.id=c.notice_id
  left join public.push_devices s on s.id=c.device_id;
$$;

create function private.finish_delivery(job uuid, result text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if result='invalid_device' then
    delete from public.push_devices where id=(select device_id from private.delivery_jobs where id=job);
  elsif result='sent' then
    update private.delivery_jobs set sent_at=now(),claim_at=null where id=job;
  else
    update private.delivery_jobs set claim_at=null,
      next_at=now()+(interval '90 seconds' * power(2,attempts)),
      attempts=case when result='permanent_failure' then 5 else attempts end
      where id=job;
  end if;
end
$$;

revoke all on function private.enqueue_delivery(uuid,boolean,boolean),
  private.enqueue_partner_notice(),private.plan_reminders(timestamptz),
  private.claim_delivery_jobs(),private.finish_delivery(uuid,text) from public,anon,authenticated;

create function public.claim_delivery_jobs() returns jsonb language sql security invoker set search_path=''
  as $$ select private.claim_delivery_jobs(); $$;
create function public.finish_delivery(job uuid,result text) returns void language sql security invoker set search_path=''
  as $$ select private.finish_delivery(job,result); $$;
revoke all on function public.claim_delivery_jobs(), public.finish_delivery(uuid,text) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.claim_delivery_jobs(),private.finish_delivery(uuid,text),
  public.claim_delivery_jobs(),public.finish_delivery(uuid,text) to service_role;

commit;
