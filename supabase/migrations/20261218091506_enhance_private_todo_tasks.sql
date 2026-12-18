-- Backward-compatible personal task metadata. Existing rows remain intact.
alter table public.daily_todos
 add column due_date date,
 add column due_time time,
 add column priority text not null default 'normal' check(priority in ('normal','low','medium','high')),
 add column list_name text check(list_name is null or char_length(btrim(list_name)) between 1 and 60),
 add column notes text not null default '' check(char_length(notes)<=4000),
 add column steps jsonb not null default '[]'::jsonb,
 add column my_day date,
 add column repeat_rule text not null default 'none' check(repeat_rule in ('none','daily','weekdays','weekly','monthly')),
 add column repeated_from uuid unique,
 add constraint todo_time_requires_date check(due_time is null or due_date is not null),
 add constraint todo_repeat_requires_date check(repeat_rule='none' or due_date is not null);
create or replace function private.valid_todo_steps(value jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare element jsonb;
begin
 if jsonb_typeof(value)<>'array' then return false; end if;
 if jsonb_array_length(value)>50 then return false; end if;
 for element in select * from jsonb_array_elements(value) loop
  if jsonb_typeof(element)<>'object' or not (element ? 'title' and element ? 'done')
   or jsonb_typeof(element->'title')<>'string' or char_length(btrim(element->>'title')) not between 1 and 160
   or jsonb_typeof(element->'done')<>'boolean' then return false; end if;
 end loop;
 return true;
end $$;
alter table public.daily_todos add constraint todo_steps_valid check(private.valid_todo_steps(steps));
create index daily_todos_owner_due_idx on public.daily_todos(owner_id,due_date) where completed_at is null;
create or replace function public.personal_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('profile',to_jsonb(p),'revision',coalesce((select revision from public.account_change_signals where owner_id=(select auth.uid())),0),
 'todos',coalesce((select jsonb_agg(to_jsonb(a)-'owner_id'-'workspace_id'-'edited_at' order by a.id) from public.daily_todos a where a.owner_id=(select auth.uid())),'[]'::jsonb))
 from public.account_profiles p where p.user_id=(select auth.uid())
$$;
CREATE OR REPLACE FUNCTION private.sync_personal_edit(mutation jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  insert into public.daily_todos(id,owner_id,title,created_at,edited_at,due_date,due_time,priority,list_name,notes,steps,my_day,repeat_rule) values(target,actor,edits->>'title',effective_time,effective_time,coalesce((edits->>'due_date')::date,null),coalesce((edits->>'due_time')::time,null),coalesce((edits->>'priority')::text,'normal'),coalesce((edits->>'list_name')::text,null),coalesce((edits->>'notes')::text,''),coalesce(edits->'steps','[]'::jsonb),coalesce((edits->>'my_day')::date,null),coalesce((edits->>'repeat_rule')::text,'none')) on conflict do nothing;
  return true;
 end if;
 select * into item from public.daily_todos where id=target and owner_id=actor for update;
 if not found then raise exception 'Record unavailable' using errcode='23514'; end if;
 if effective_time>=item.edited_at then
  update public.daily_todos set title=coalesce(edits->>'title',item.title),
   completed_at=case when edits ? 'completed_at' then (edits->>'completed_at')::timestamptz else item.completed_at end,
   due_date=case when edits ? 'due_date' then (edits->>'due_date')::date else item.due_date end,
   due_time=case when edits ? 'due_time' then (edits->>'due_time')::time else item.due_time end,
   priority=case when edits ? 'priority' then (edits->>'priority')::text else item.priority end,
   list_name=case when edits ? 'list_name' then (edits->>'list_name')::text else item.list_name end,
   notes=case when edits ? 'notes' then (edits->>'notes')::text else item.notes end,
   steps=case when edits ? 'steps' then edits->'steps' else item.steps end,
   my_day=case when edits ? 'my_day' then (edits->>'my_day')::date else item.my_day end,
   repeat_rule=case when edits ? 'repeat_rule' then (edits->>'repeat_rule')::text else item.repeat_rule end,
   edited_at=effective_time where id=target and owner_id=actor;
 end if;
 return true;
end $function$
;
-- Completing a recurring occurrence creates the next occurrence once. All history is retained.
create or replace function private.repeat_personal_todo() returns trigger language plpgsql security invoker set search_path='' as $$
declare next_date date; base_date date;
begin
 if new.completed_at is null or old.completed_at is not null or new.repeat_rule='none' then return new; end if;
 base_date:=greatest(new.due_date,(new.completed_at at time zone 'Africa/Lagos')::date);
 next_date:=case new.repeat_rule when 'daily' then base_date+1 when 'weekdays' then base_date+1 when 'weekly' then base_date+7 when 'monthly' then (base_date+interval '1 month')::date end;
 if new.repeat_rule='weekdays' then
  while extract(isodow from next_date)>5 loop next_date:=next_date+1; end loop;
 end if;
 insert into public.daily_todos(owner_id,workspace_id,title,due_date,due_time,priority,list_name,notes,steps,repeat_rule,repeated_from)
 values(new.owner_id,new.workspace_id,new.title,next_date,new.due_time,new.priority,new.list_name,new.notes,
 coalesce((select jsonb_agg(jsonb_build_object('title',x->>'title','done',false) order by n) from jsonb_array_elements(new.steps) with ordinality as s(x,n)),'[]'::jsonb),
 new.repeat_rule,new.id) on conflict(repeated_from) do nothing;
 return new;
end $$;
create trigger repeat_personal_todo after update of completed_at on public.daily_todos for each row execute function private.repeat_personal_todo();