begin;

create table public.theme_of_year (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  phrase text not null check (length(btrim(phrase)) between 1 and 120),
  week_start date not null default (date_trunc('week', now() at time zone 'Africa/Lagos')::date),
  weekly_target smallint not null default (1 + floor(random() * 3)::int)::smallint
    check (weekly_target between 1 and 3),
  sent_this_week smallint not null default 0 check (sent_this_week between 0 and 3),
  next_notification_at timestamptz not null default (now() + random() * interval '7 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, owner_id),
  foreign key (workspace_id, owner_id)
    references public.workspace_members(workspace_id, user_id) on delete cascade
);

alter table public.theme_of_year enable row level security;
revoke all on public.theme_of_year from public, anon, authenticated;
grant select, insert, delete on public.theme_of_year to authenticated;
grant update (phrase, updated_at) on public.theme_of_year to authenticated;

create policy theme_of_year_read on public.theme_of_year
  for select to authenticated
  using (owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members));
create policy theme_of_year_insert on public.theme_of_year
  for insert to authenticated
  with check (owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members));
create policy theme_of_year_update on public.theme_of_year
  for update to authenticated
  using (owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members))
  with check (owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members));
create policy theme_of_year_delete on public.theme_of_year
  for delete to authenticated
  using (owner_id = (select auth.uid())
    and workspace_id in (select workspace_id from public.workspace_members));

create or replace function private.plan_theme_notifications(clock_time timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  local_date date := (clock_time at time zone 'Africa/Lagos')::date;
  monday date := local_date - (extract(isodow from local_date)::int - 1);
  week_end timestamptz := ((monday + 7)::timestamp at time zone 'Africa/Lagos') - interval '1 second';
  item record;
  notice uuid;
  added integer := 0;
begin
  for item in
    select t.*
    from public.theme_of_year t
    join public.workspaces w on w.id = t.workspace_id and w.ended_at is null
    join public.workspace_members m on m.workspace_id = t.workspace_id
      and m.user_id = t.owner_id and m.archived_at is null
  loop
    if item.week_start < monday then
      update public.theme_of_year
      set week_start = monday,
          weekly_target = (1 + floor(random() * 3)::int)::smallint,
          sent_this_week = 0,
          next_notification_at = (monday::timestamp at time zone 'Africa/Lagos')
            + random() * interval '7 days'
      where id = item.id
      returning * into item;
    end if;

    -- If a phrase was added late in the week, keep its first reminder inside this week.
    if item.sent_this_week = 0 and item.next_notification_at > week_end then
      update public.theme_of_year
      set next_notification_at = clock_time
        + random() * greatest(interval '0 seconds', week_end - clock_time)
      where id = item.id
      returning * into item;
    end if;

    if item.sent_this_week < item.weekly_target
       and item.next_notification_at <= clock_time then
      insert into public.workspace_notices (
        workspace_id, recipient_id, title, body, destination, show_in_app
      ) values (
        item.workspace_id, item.owner_id, 'Theme of the Year',
        item.phrase, 'week', true
      ) returning id into notice;

      perform private.enqueue_delivery(notice, true, false);

      update public.theme_of_year
      set sent_this_week = sent_this_week + 1,
          updated_at = clock_time,
          next_notification_at = case
            when sent_this_week + 1 < weekly_target
              then clock_time + interval '30 minutes'
                + random() * greatest(interval '0 seconds',
                    week_end - clock_time - interval '30 minutes')
            else week_end
          end
      where id = item.id;

      added := added + 1;
    end if;
  end loop;
  return added;
end
$function$;

revoke all on function private.plan_theme_notifications(timestamptz)
  from public, anon, authenticated;

select cron.schedule(
  'better-weekly-theme-notifications',
  '*/5 * * * *',
  'select private.plan_theme_notifications(now())'
);

commit;