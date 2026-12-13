begin;

alter table public.weekly_priorities add column edited_at timestamptz not null default now();
alter table public.daily_todos add column edited_at timestamptz not null default now();
alter table public.priority_history add column monthly_goal_id uuid references public.monthly_goals(id);
alter table public.priority_history add column edit_time timestamptz;

create table private.offline_receipts (
  owner_id uuid not null references auth.users(id),
  id uuid not null,
  primary key(owner_id,id)
);
alter table private.offline_receipts enable row level security;

create function private.set_edit_time() returns trigger language plpgsql set search_path=''
as $$
begin
  if new.edited_at is not distinct from old.edited_at then new.edited_at := clock_timestamp(); end if;
  return new;
end
$$;
revoke all on function private.set_edit_time() from public, anon, authenticated;
create trigger priority_edit_time before update on public.weekly_priorities
  for each row execute function private.set_edit_time();
create trigger todo_edit_time before update on public.daily_todos
  for each row execute function private.set_edit_time();

create or replace function private.track_priority() returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if tg_op='UPDATE' and (old.title,old.status,old.blocker,old.monthly_goal_id) is distinct from
                            (new.title,new.status,new.blocker,new.monthly_goal_id) then
    insert into public.priority_history(workspace_id,priority_id,title,status,blocker,monthly_goal_id,edit_time)
      values(old.workspace_id,old.id,old.title,old.status,old.blocker,old.monthly_goal_id,old.edited_at);
  end if;
  return new;
end
$$;

create function private.sync_workspace_edit(mutation jsonb) returns boolean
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
  select * into actor from public.workspace_members where user_id=auth.uid();
  if not found then raise exception 'Workspace membership required'; end if;
  if operation is null or actual_time is null then raise exception 'Missing edit identity'; end if;

  insert into private.offline_receipts(owner_id,id) values(actor.user_id,operation) on conflict do nothing;
  if not found then return true; end if;
  effective_time := case when action='restore' then clock_timestamp() else least(actual_time,clock_timestamp()) end;

  if action in ('priority','restore') then
    select * into task from public.weekly_priorities where id=target and owner_id=actor.user_id and slot is not null for update;
    if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
    if action='restore' then
      select * into prior from public.priority_history where id=(edits->>'version')::uuid and priority_id=task.id;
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
    select * into todo from public.daily_todos where id=target and owner_id=actor.user_id for update;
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
revoke all on function private.sync_workspace_edit(jsonb) from public,anon,authenticated;
grant execute on function private.sync_workspace_edit(jsonb) to authenticated;

create function public.sync_workspace_edit(mutation jsonb) returns boolean language sql security invoker set search_path=''
as $$ select private.sync_workspace_edit(mutation); $$;
revoke all on function public.sync_workspace_edit(jsonb) from public,anon,authenticated;
grant execute on function public.sync_workspace_edit(jsonb) to authenticated;

commit;
