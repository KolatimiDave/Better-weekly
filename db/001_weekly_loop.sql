begin;

create table public.workspaces (
  id uuid primary key default gen_random_uuid()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id),
  user_id uuid not null references auth.users(id),
  position smallint not null check (position in (1, 2)),
  display_name text not null check (length(btrim(display_name)) between 1 and 60),
  primary key (workspace_id, user_id),
  unique (user_id),
  unique (workspace_id, position)
);

create table public.annual_goals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 160),
  year integer not null check (year between 2000 and 2200),
  unique (workspace_id, owner_id, id),
  foreign key (workspace_id, owner_id) references public.workspace_members(workspace_id, user_id)
);

create table public.monthly_goals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  annual_goal_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 160),
  month date not null check (extract(day from month) = 1),
  unique (workspace_id, owner_id, id),
  foreign key (workspace_id, owner_id, annual_goal_id)
    references public.annual_goals(workspace_id, owner_id, id)
);

create table public.weekly_priorities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  monthly_goal_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 160),
  week_start date not null check (extract(isodow from week_start) = 1),
  slot smallint not null check (slot between 1 and 3),
  status text not null default 'on_track' check (status in ('on_track', 'blocked', 'done')),
  unique (workspace_id, owner_id, week_start, slot),
  foreign key (workspace_id, owner_id, monthly_goal_id)
    references public.monthly_goals(workspace_id, owner_id, id)
);

create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  week_start date not null check (extract(isodow from week_start) = 1),
  kind text not null check (kind in ('wednesday', 'friday', 'sunday')),
  body text not null check (length(btrim(body)) between 1 and 2000),
  shared boolean not null default true,
  unique (workspace_id, id),
  unique (workspace_id, owner_id, week_start, kind),
  foreign key (workspace_id, owner_id) references public.workspace_members(workspace_id, user_id)
);

create table public.checkin_responses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  author_id uuid not null,
  checkin_id uuid not null,
  body text not null check (length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, author_id) references public.workspace_members(workspace_id, user_id),
  foreign key (workspace_id, checkin_id) references public.checkins(workspace_id, id)
);

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.annual_goals enable row level security;
alter table public.monthly_goals enable row level security;
alter table public.weekly_priorities enable row level security;
alter table public.checkins enable row level security;
alter table public.checkin_responses enable row level security;

revoke all on public.workspaces, public.workspace_members, public.annual_goals,
  public.monthly_goals, public.weekly_priorities, public.checkins, public.checkin_responses
  from public, anon, authenticated;

grant select on public.workspace_members to authenticated;
grant select, insert on public.annual_goals, public.monthly_goals, public.weekly_priorities,
  public.checkins, public.checkin_responses to authenticated;
grant update (status) on public.weekly_priorities to authenticated;
grant update (body, shared) on public.checkins to authenticated;

create policy membership_read on public.workspace_members for select to authenticated
  using (user_id = (select auth.uid()));

do $$
declare
  table_name text;
begin
  foreach table_name in array array['annual_goals', 'monthly_goals', 'weekly_priorities', 'checkins']
  loop
    execute format(
      'create policy workspace_insert on public.%I for insert to authenticated
        with check (owner_id = (select auth.uid()) and workspace_id in
          (select workspace_id from public.workspace_members))',
      table_name
    );
  end loop;
  foreach table_name in array array['annual_goals', 'monthly_goals', 'weekly_priorities']
  loop
    execute format(
      'create policy workspace_read on public.%I for select to authenticated
        using (workspace_id in (select workspace_id from public.workspace_members))',
      table_name
    );
  end loop;
  foreach table_name in array array['weekly_priorities', 'checkins']
  loop
    execute format(
      'create policy own_update on public.%I for update to authenticated
        using (owner_id = (select auth.uid()) and workspace_id in
          (select workspace_id from public.workspace_members))
        with check (owner_id = (select auth.uid()) and workspace_id in
          (select workspace_id from public.workspace_members))',
      table_name
    );
  end loop;
end $$;

create policy checkin_read on public.checkins for select to authenticated
  using (workspace_id in (select workspace_id from public.workspace_members)
    and (shared or owner_id = (select auth.uid())));

create policy response_read on public.checkin_responses for select to authenticated
  using (exists (
    select 1 from public.checkins c
    where c.id = checkin_id and c.workspace_id = checkin_responses.workspace_id
  ));

create policy partner_response on public.checkin_responses for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (
    select 1 from public.checkins c
    where c.id = checkin_id and c.workspace_id = checkin_responses.workspace_id
      and c.shared and c.owner_id <> (select auth.uid())
  ));

commit;
