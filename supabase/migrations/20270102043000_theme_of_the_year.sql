begin;

alter table public.workspace_preferences
  add column theme_of_year text check (theme_of_year is null or length(btrim(theme_of_year)) between 1 and 120),
  add column theme_year integer check (theme_year is null or theme_year between 2000 and 2200),
  add constraint workspace_preferences_theme_pair check ((theme_of_year is null) = (theme_year is null));
grant insert on public.workspace_preferences to authenticated;
grant update(theme_of_year,theme_year) on public.workspace_preferences to authenticated;

create table private.theme_reminder_slots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  week_start date not null,
  slot smallint not null check (slot between 1 and 3),
  due_at timestamptz not null,
  sent_at timestamptz,
  unique(owner_id,week_start,slot),
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table private.theme_reminder_slots enable row level security;
revoke all on private.theme_reminder_slots from public,anon,authenticated;

create or replace function private.plan_theme_reminders(clock_time timestamptz) returns integer
language plpgsql security definer set search_path='' as $$
declare
  local_date date := (clock_time at time zone 'Africa/Lagos')::date;
  monday date := local_date - (extract(isodow from local_date)::int-1);
  first_offset integer := extract(isodow from local_date)::int-1;
  item record;
  day_item record;
  slots_count integer;
  slot_no integer;
  notice uuid;
  added integer := 0;
begin
  -- Create one to three randomly timed reminders per owner and Lagos week.
  for item in
    select m.workspace_id,m.user_id as owner_id,p.theme_of_year,p.theme_year
    from public.workspace_members m
    join public.workspace_preferences p on p.workspace_id=m.workspace_id and p.owner_id=m.user_id
    join public.workspaces w on w.id=m.workspace_id and w.ended_at is null
    where p.theme_of_year is not null
      and p.theme_year=extract(year from clock_time at time zone 'Africa/Lagos')::integer
      and not exists(select 1 from private.theme_reminder_slots s where s.owner_id=m.user_id and s.week_start=monday)
  loop
    slots_count := 1 + floor(random()*least(3,7-first_offset))::integer;
    slot_no := 0;
    for day_item in
      select day_no from generate_series(first_offset,6) as days(day_no) order by random() limit slots_count
    loop
      slot_no := slot_no+1;
      insert into private.theme_reminder_slots(workspace_id,owner_id,week_start,slot,due_at)
      values(item.workspace_id,item.owner_id,monday,slot_no,
        greatest(clock_time,
          ((monday+day_item.day_no)::timestamp + time '08:00'
            + make_interval(mins=>floor(random()*780)::integer)) at time zone 'Africa/Lagos'));
    end loop;
  end loop;

  -- Each scheduled slot is claimed once; missed cron intervals are caught up safely.
  for item in
    select s.id,s.workspace_id,s.owner_id,p.theme_of_year
    from private.theme_reminder_slots s
    join public.workspace_preferences p on p.workspace_id=s.workspace_id and p.owner_id=s.owner_id
    where s.sent_at is null and s.due_at<=clock_time
      and p.theme_year=extract(year from clock_time at time zone 'Africa/Lagos')::integer
      and p.theme_of_year is not null
    order by s.due_at
    for update of s skip locked
  loop
    insert into public.workspace_notices(workspace_id,recipient_id,title,body,destination,show_in_app)
    values(item.workspace_id,item.owner_id,'Your Theme of the Year',item.theme_of_year,'goals',true)
    returning id into notice;
    perform private.enqueue_delivery(notice,true,false);
    update private.theme_reminder_slots set sent_at=clock_time where id=item.id;
    added:=added+1;
  end loop;
  return added;
end
$$;
revoke all on function private.plan_theme_reminders(timestamptz) from public,anon,authenticated;
grant execute on function private.plan_theme_reminders(timestamptz) to service_role;

select cron.schedule('better-weekly-theme-reminders','* * * * *','select private.plan_theme_reminders(now())');

commit;
