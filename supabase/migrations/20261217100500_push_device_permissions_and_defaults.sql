-- Permit authenticated upserts of their own devices without granting cross-account access.
grant update (workspace_id,owner_id,endpoint,subscription) on public.push_devices to authenticated;
alter policy own_device on public.push_devices
 using (owner_id=(select auth.uid()))
 with check (owner_id=(select auth.uid())
   and private.active_membership(workspace_id)
   and exists(select 1 from public.workspace_members m where m.workspace_id=push_devices.workspace_id and m.user_id=(select auth.uid()) and m.archived_at is null));
-- New or unsaved preferences default to both channels; saved choices are retained.
alter table public.workspace_preferences alter column channels set default array['in_app','push']::text[];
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
  return added;
end
$function$;
