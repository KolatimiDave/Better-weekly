begin;

alter table public.checkins
  add column tracking_status text not null default 'on_track'
    check(tracking_status in ('on_track','blocked')),
  add column help_needed text not null default '' check(length(help_needed)<=1000);
grant update(tracking_status,help_needed) on public.checkins to authenticated;

create table public.goal_decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  owner_id uuid not null,
  period date not null,
  goal_id uuid not null,
  earlier_title text not null,
  new_title text not null,
  note text not null default '' check(length(note)<=1000),
  created_at timestamptz not null default now(),
  foreign key(workspace_id,owner_id,goal_id) references public.annual_goals(workspace_id,owner_id,id)
);
alter table public.goal_decisions enable row level security;
revoke all on public.goal_decisions from public,anon,authenticated;
grant select on public.goal_decisions to authenticated;
create policy shared_goal_decision on public.goal_decisions for select to authenticated
  using(workspace_id in(select workspace_id from public.workspace_members));

create function private.commit_goal_decision(goal uuid,quarter date,revised_title text,reason text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  item public.annual_goals%rowtype;
  entry uuid;
begin
  if quarter is null or extract(day from quarter)<>1 or extract(month from quarter) not in (1,4,7,10)
    or length(btrim(revised_title)) not between 1 and 160 then raise exception 'Invalid goal decision'; end if;
  select * into item from public.annual_goals where id=goal and owner_id=auth.uid() for update;
  if not found then raise exception 'Choose one of your own goals'; end if;
  if item.title=btrim(revised_title) then raise exception 'Enter a revised goal title'; end if;
  insert into public.goal_decisions(workspace_id,owner_id,period,goal_id,earlier_title,new_title,note)
    values(item.workspace_id,item.owner_id,quarter,item.id,item.title,btrim(revised_title),coalesce(btrim(reason),''))
    returning id into entry;
  update public.annual_goals set title=btrim(revised_title) where id=item.id;
  return entry;
end
$$;
revoke all on function private.commit_goal_decision(uuid,date,text,text) from public,anon,authenticated;
grant execute on function private.commit_goal_decision(uuid,date,text,text) to authenticated;

create function public.commit_goal_decision(goal uuid,quarter date,revised_title text,reason text default '') returns uuid
language sql security invoker set search_path='' as $$
  select private.commit_goal_decision(goal,quarter,revised_title,reason);
$$;
revoke all on function public.commit_goal_decision(uuid,date,text,text) from public,anon,authenticated;
grant execute on function public.commit_goal_decision(uuid,date,text,text) to authenticated;

commit;
