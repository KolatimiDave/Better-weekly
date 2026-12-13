begin;

create table public.daily_todos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 160),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (workspace_id, owner_id)
    references public.workspace_members(workspace_id, user_id)
);

create index daily_todos_owner_id_idx on public.daily_todos (owner_id, id);
alter table public.daily_todos enable row level security;
revoke all on public.daily_todos from public, anon, authenticated;
grant select, delete on public.daily_todos to authenticated;
grant insert (workspace_id, owner_id, title) on public.daily_todos to authenticated;
grant update (title, completed_at) on public.daily_todos to authenticated;

create policy own_todos on public.daily_todos for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and workspace_id in (
    select workspace_id from public.workspace_members
  ));

commit;
