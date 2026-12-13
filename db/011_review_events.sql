begin;

create table public.workspace_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  entity_id uuid not null,
  subject text not null check(subject in ('priority','weekly_activity','quarterly_activity')),
  event_type text not null check(event_type in ('created','renamed','status_changed','blocker_resolved',
    'carried','dropped','broken_down','revised','agreed','completed','reopened','suggested')),
  owner_id uuid not null,
  period date not null,
  revision integer,
  happened_at timestamptz not null default now(),
  unique(workspace_id,entity_id,event_type,revision)
);
create index workspace_events_period_idx on public.workspace_events(workspace_id,period,happened_at);
alter table public.workspace_events enable row level security;
revoke all on public.workspace_events from public,anon,authenticated;
grant select on public.workspace_events to authenticated;
create policy read_shared_events on public.workspace_events for select to authenticated
  using(workspace_id in(select workspace_id from public.workspace_members));

create function private.capture_review_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  event text;
  classification text;
begin
  if tg_table_name='weekly_priorities' then
    if tg_op='INSERT' then event:='created';
    elsif new.status is distinct from old.status then
      event:=case
        when new.status='done' then 'completed'
        when old.status='done' then 'reopened'
        when old.status='blocked' and new.status='on_track' then 'blocker_resolved'
        when new.status in ('carried','dropped','broken_down') then new.status
        else 'status_changed' end;
    elsif new.title is distinct from old.title then event:='renamed';
    end if;
    if event is not null then
      insert into public.workspace_events(workspace_id,entity_id,subject,event_type,owner_id,period)
        values(new.workspace_id,new.id,'priority',event,new.owner_id,new.week_start);
    end if;
  else
    classification:=case new.timeline when 'weekly' then 'weekly_activity' else 'quarterly_activity' end;
    if tg_op='INSERT' then event:='created';
    elsif new.state='agreed' and old.state='completed' then event:='reopened';
    elsif new.state in ('agreed','completed','suggested') then event:=new.state;
    elsif new.state='pending' then event:='revised';
    end if;
    if event is not null then
      insert into public.workspace_events(workspace_id,entity_id,subject,event_type,owner_id,period,revision)
        values(new.workspace_id,new.id,classification,event,new.proposer,new.period,new.revision) on conflict do nothing;
    end if;
  end if;
  return new;
end
$$;
revoke all on function private.capture_review_event() from public,anon,authenticated;
create trigger priority_review_event after insert or update of title,status on public.weekly_priorities
  for each row execute function private.capture_review_event();
create trigger plan_review_event after insert or update of revision on public.shared_plans
  for each row execute function private.capture_review_event();

commit;
