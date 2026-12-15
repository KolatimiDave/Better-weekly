-- STAGED ONLY. Personal account data must not depend on the selected workspace.
begin;
create table public.account_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null check(length(btrim(display_name)) between 1 and 60),
 created_at timestamptz not null default now()
);
alter table public.account_profiles enable row level security;
revoke all on public.account_profiles from public,anon,authenticated;
grant select on public.account_profiles to authenticated;
grant update(display_name) on public.account_profiles to authenticated;
create policy own_profile_read on public.account_profiles for select to authenticated using(user_id=(select auth.uid()));
create policy own_profile_update on public.account_profiles for update to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
insert into public.account_profiles(user_id,display_name)
select u.id,coalesce(
 (select m.display_name from public.workspace_members m join public.workspaces w on w.id=m.workspace_id where m.user_id=u.id order by w.created_at,w.id limit 1),
 case when length(btrim(u.raw_user_meta_data->>'display_name')) between 1 and 60 then btrim(u.raw_user_meta_data->>'display_name') else 'Member' end)
from auth.users u;
create function private.create_account_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.account_profiles(user_id,display_name) values(new.id,
 case when length(btrim(new.raw_user_meta_data->>'display_name')) between 1 and 60 then btrim(new.raw_user_meta_data->>'display_name') else 'Member' end)
 on conflict(user_id) do nothing;
 return new;
end $$;
revoke all on function private.create_account_profile() from public,anon,authenticated;
create trigger bw_create_account_profile after insert on auth.users for each row execute function private.create_account_profile();

-- Preserve all to-do IDs and existing origin workspace values. New personal
-- items need no membership. Owners retain private items after leaving a workspace.
alter table public.daily_todos drop constraint daily_todos_workspace_id_owner_id_fkey;
alter table public.daily_todos add foreign key(owner_id) references auth.users(id);
alter table public.daily_todos alter column workspace_id drop not null;
drop policy own_todos on public.daily_todos;
create policy personal_todo_read on public.daily_todos for select to authenticated using(owner_id=(select auth.uid()));
create policy personal_todo_add on public.daily_todos for insert to authenticated with check(owner_id=(select auth.uid()) and (workspace_id is null or workspace_id in(select workspace_id from public.workspace_members)));
create policy personal_todo_edit on public.daily_todos for update to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
create policy personal_todo_remove on public.daily_todos for delete to authenticated using(owner_id=(select auth.uid()));

create table public.account_change_signals (
 owner_id uuid primary key references auth.users(id) on delete cascade,
 revision bigint not null default 0
);
alter table public.account_change_signals enable row level security;
revoke all on public.account_change_signals from public,anon,authenticated;
grant select on public.account_change_signals to authenticated;
create policy own_account_signal on public.account_change_signals for select to authenticated using(owner_id=(select auth.uid()));
insert into public.account_change_signals(owner_id) select user_id from public.account_profiles;
create function private.bump_personal_signal() returns trigger language plpgsql security definer set search_path='' as $$
declare record_data jsonb; actor uuid;
begin
 record_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 actor:=(record_data->>tg_argv[0])::uuid;
 if actor is null then return null; end if;
 insert into public.account_change_signals(owner_id,revision) values(actor,1)
 on conflict(owner_id) do update set revision=public.account_change_signals.revision+1;
 -- Existing single-workspace clients still receive only their own revision.
 update public.workspace_change_signals set revision=revision+1 where owner_id=actor;
 return null;
end $$;
revoke all on function private.bump_personal_signal() from public,anon,authenticated;
drop trigger bw_change_signal on public.daily_todos;
create trigger bw_personal_todo_signal after insert or update or delete on public.daily_todos for each row execute function private.bump_personal_signal('owner_id');
create trigger bw_profile_signal after insert or update on public.account_profiles for each row execute function private.bump_personal_signal('user_id');
create function private.sync_profile_name() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.display_name is distinct from old.display_name then
  update public.workspace_members set display_name=new.display_name where user_id=new.user_id;
 end if;
 return new;
end $$;
revoke all on function private.sync_profile_name() from public,anon,authenticated;
create trigger bw_sync_profile_name after update of display_name on public.account_profiles for each row execute function private.sync_profile_name();
create function public.personal_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('profile',to_jsonb(p),'revision',coalesce((select revision from public.account_change_signals where owner_id=(select auth.uid())),0),
 'todos',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'completed_at',a.completed_at,'created_at',a.created_at) order by a.id) from public.daily_todos a where a.owner_id=(select auth.uid())),'[]'::jsonb))
 from public.account_profiles p where p.user_id=(select auth.uid())
$$;
revoke all on function public.personal_snapshot() from public,anon,authenticated;
grant execute on function public.personal_snapshot() to authenticated;

alter table private.offline_receipts add column operation_kind text;
alter table private.offline_receipts add column target_id uuid;
create function private.sync_personal_edit(mutation jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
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
  insert into public.daily_todos(id,owner_id,title,created_at,edited_at) values(target,actor,edits->>'title',effective_time,effective_time) on conflict do nothing;
  return true;
 end if;
 select * into item from public.daily_todos where id=target and owner_id=actor for update;
 if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
 if effective_time>=item.edited_at then
  update public.daily_todos set title=coalesce(edits->>'title',item.title),
   completed_at=case when edits ? 'completed_at' then (edits->>'completed_at')::timestamptz else item.completed_at end,
   edited_at=effective_time where id=target and owner_id=actor;
 end if;
 return true;
end $$;
revoke all on function private.sync_personal_edit(jsonb) from public,anon,authenticated;
create or replace function private.sync_workspace_edit(mutation jsonb) returns boolean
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
  if action in ('todo-add','todo-edit','todo-complete') then return private.sync_personal_edit(mutation); end if;
  select * into actor from private.resolve_workspace((mutation->>'workspace_id')::uuid);
  if actor.workspace_id is null then raise exception 'Workspace membership required'; end if;
  if operation is null or actual_time is null then raise exception 'Missing edit identity'; end if;

  insert into private.offline_receipts(owner_id,id,workspace_id,operation_kind,target_id) values(actor.user_id,operation,actor.workspace_id,action,target) on conflict do nothing;
  if not found then
    if not exists(select 1 from private.offline_receipts where owner_id=actor.user_id and id=operation and workspace_id=actor.workspace_id and (operation_kind is null or (operation_kind=action and target_id=target))) then raise exception 'Edit identity belongs to another workspace' using errcode='23514'; end if;
    return true;
  end if;
  effective_time := case when action='restore' then clock_timestamp() else least(actual_time,clock_timestamp()) end;

  if action in ('priority','restore') then
    select * into task from public.weekly_priorities where id=target and workspace_id=actor.workspace_id and owner_id=actor.user_id and slot is not null for update;
    if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
    if action='restore' then
      select * into prior from public.priority_history where id=(edits->>'version')::uuid and priority_id=task.id and workspace_id=actor.workspace_id;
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

  raise exception 'Unsupported edit';
end
$$;


create or replace function public.workspace_snapshot_v2(p_workspace uuid,p_week date,p_priority uuid default null,p_quarter date default null,p_full_quarter boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
with member as (
  select workspace_id,display_name from private.resolve_workspace(p_workspace) where workspace_id is not null
), period as (
  select coalesce(p_quarter,date_trunc('quarter',p_week)::date) q
)
select jsonb_build_object(
  'membership',to_jsonb(m),
  'revision',coalesce((select revision from public.workspace_change_signals where owner_id=(select auth.uid()) and workspace_id=m.workspace_id),0),
  'annual',coalesce((select jsonb_agg(to_jsonb(a) order by a.year desc,a.title) from public.annual_goals a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'monthly',coalesce((select jsonb_agg(to_jsonb(a) order by a.month desc,a.title) from public.monthly_goals a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'priorities',coalesce((select jsonb_agg(to_jsonb(a) order by a.slot) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.week_start between p_week-21 and p_week),'[]'::jsonb),
  'checkins',coalesce((select jsonb_agg(to_jsonb(a)) from public.checkins a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
  'responses',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.checkin_responses a join public.checkins c on c.id=a.checkin_id where a.workspace_id=m.workspace_id and c.week_start=p_week),'[]'::jsonb),
  'todos',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'completed_at',a.completed_at,'created_at',a.created_at) order by a.id) from public.daily_todos a where a.owner_id=(select auth.uid())),'[]'::jsonb),
  'partner',public.workspace_action('partner',jsonb_build_object('workspace_id',m.workspace_id)),
  'habits',coalesce((select jsonb_agg(to_jsonb(a)) from public.weekly_habits a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
  'schedule',coalesce((select jsonb_agg(to_jsonb(a)) from public.schedule_overrides a where a.workspace_id=m.workspace_id and a.week_start=p_week),'[]'::jsonb),
  'plans',coalesce((select jsonb_agg(to_jsonb(a)) from public.shared_plans a where a.workspace_id=m.workspace_id and a.period between least(p_week-21,p.q) and greatest(p_week,(p.q+interval '3 months')::date)),'[]'::jsonb),
  'reviews',coalesce((select jsonb_agg(to_jsonb(a)) from public.quarter_reviews a where a.workspace_id=m.workspace_id and a.period=p.q),'[]'::jsonb),
  'preferences',(select to_jsonb(a) from public.workspace_preferences a where a.workspace_id=m.workspace_id and a.owner_id=(select auth.uid()) limit 1),
  'notices',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from (select * from public.workspace_notices where workspace_id=m.workspace_id and show_in_app=true and recipient_id=(select auth.uid()) order by created_at desc limit 100) a),'[]'::jsonb),
  'links',coalesce((select jsonb_agg(to_jsonb(a)) from public.priority_links a where a.workspace_id=m.workspace_id),'[]'::jsonb),
  'detail',(select to_jsonb(a) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.id=p_priority),
  'history',coalesce((select jsonb_agg(to_jsonb(a) order by a.recorded_at desc) from public.priority_history a where a.workspace_id=m.workspace_id and a.priority_id=p_priority),'[]'::jsonb),
  'decisions',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from public.goal_decisions a where a.workspace_id=m.workspace_id and a.period=p.q),'[]'::jsonb),
  'eventRows',coalesce((select jsonb_agg(to_jsonb(a) order by a.happened_at desc) from (select * from public.workspace_events where workspace_id=m.workspace_id and period between p.q and p_week order by happened_at desc limit 400) a),'[]'::jsonb),
  'quarterPriorities',case when p_full_quarter then coalesce((select jsonb_agg(to_jsonb(a) order by a.week_start desc) from public.weekly_priorities a where a.workspace_id=m.workspace_id and a.week_start>=p.q and a.week_start<(p.q+interval '3 months')::date),'[]'::jsonb) else null end
)
from member m cross join period p;
$$;


commit;
