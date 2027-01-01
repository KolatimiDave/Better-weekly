create table public.goal_categories (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, owner_id uuid not null,
 name text not null check(length(btrim(name)) between 1 and 48),
 colour text not null default 'purple' check(colour in ('purple','teal','amber','blue','rose')),
 created_at timestamptz not null default now(), unique(workspace_id,owner_id,id),
 foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
create unique index goal_categories_owner_name_uq on public.goal_categories(workspace_id,owner_id,lower(name));
alter table public.goal_categories enable row level security;
create policy goal_categories_read on public.goal_categories for select to authenticated using (workspace_id in (select workspace_id from public.workspace_members));
create policy goal_categories_insert on public.goal_categories for insert to authenticated with check (owner_id=(select auth.uid()) and workspace_id in (select workspace_id from public.workspace_members));
create policy goal_categories_update on public.goal_categories for update to authenticated using (owner_id=(select auth.uid()) and workspace_id in (select workspace_id from public.workspace_members)) with check (owner_id=(select auth.uid()) and workspace_id in (select workspace_id from public.workspace_members));
create policy goal_categories_delete on public.goal_categories for delete to authenticated using (owner_id=(select auth.uid()));
grant select,insert,update,delete on public.goal_categories to authenticated;
alter table public.annual_goals add column category_id uuid, add column progress smallint not null default 0 check(progress between 0 and 100), add column status text not null default 'not_started' check(status in ('not_started','in_progress','at_risk','completed')), add column is_shared boolean not null default true;
alter table public.annual_goals add constraint annual_goals_category_fk foreign key(workspace_id,owner_id,category_id) references public.goal_categories(workspace_id,owner_id,id) on delete set null (category_id);
alter table public.monthly_goals add column category_id uuid, add column progress smallint not null default 0 check(progress between 0 and 100), add column status text not null default 'not_started' check(status in ('not_started','in_progress','at_risk','completed')), add column is_shared boolean not null default true;
alter table public.monthly_goals add constraint monthly_goals_category_fk foreign key(workspace_id,owner_id,category_id) references public.goal_categories(workspace_id,owner_id,id) on delete set null (category_id);
create table public.goal_reflections (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null, goal_owner_id uuid not null, author_id uuid not null,
 annual_goal_id uuid, monthly_goal_id uuid, body text not null check(length(btrim(body)) between 1 and 1200),
 created_at timestamptz not null default now(),
 check ((annual_goal_id is not null and monthly_goal_id is null) or (annual_goal_id is null and monthly_goal_id is not null)),
 foreign key(workspace_id,goal_owner_id,annual_goal_id) references public.annual_goals(workspace_id,owner_id,id) on delete cascade,
 foreign key(workspace_id,goal_owner_id,monthly_goal_id) references public.monthly_goals(workspace_id,owner_id,id) on delete cascade,
 foreign key(workspace_id,author_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table public.goal_reflections enable row level security;
create policy goal_reflections_read on public.goal_reflections for select to authenticated using (author_id=(select auth.uid()) or exists(select 1 from public.annual_goals g where g.id=annual_goal_id and g.is_shared) or exists(select 1 from public.monthly_goals g where g.id=monthly_goal_id and g.is_shared));
create policy goal_reflections_insert on public.goal_reflections for insert to authenticated with check (author_id=(select auth.uid()) and exists(select 1 from public.workspace_members m where m.workspace_id=goal_reflections.workspace_id and m.user_id=(select auth.uid())) and (exists(select 1 from public.annual_goals g where g.id=annual_goal_id and g.workspace_id=goal_reflections.workspace_id and g.owner_id=goal_owner_id and (g.owner_id=(select auth.uid()) or g.is_shared)) or exists(select 1 from public.monthly_goals g where g.id=monthly_goal_id and g.workspace_id=goal_reflections.workspace_id and g.owner_id=goal_owner_id and (g.owner_id=(select auth.uid()) or g.is_shared))));
create policy goal_reflections_delete on public.goal_reflections for delete to authenticated using (author_id=(select auth.uid()));
grant select,insert,delete on public.goal_reflections to authenticated;
alter table public.annual_goals alter column is_shared set default false;
alter table public.monthly_goals alter column is_shared set default false;
