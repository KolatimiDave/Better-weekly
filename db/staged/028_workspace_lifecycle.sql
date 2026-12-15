-- STAGED ONLY. Relationship lifecycle retains historical rows and foreign keys.
begin;
alter table public.workspaces add column ended_at timestamptz;
alter table public.workspaces add column ended_by uuid references auth.users(id);
alter table public.workspaces add constraint bw_end_state check((ended_at is null)=(ended_by is null));
alter table public.workspace_members add column archived_at timestamptz;
create table private.accountability_blocks(
 blocker uuid not null references auth.users(id) on delete cascade,
 blocked uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(blocker,blocked),check(blocker<>blocked)
);
alter table private.accountability_blocks enable row level security;
revoke all on private.accountability_blocks from public,anon,authenticated,service_role;

-- This helper is not exposed to browser roles. The policy helper below binds
-- the lookup to auth.uid() to prevent membership or workspace enumeration.
create function private.workspace_open(p_workspace uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.workspaces where id=p_workspace and ended_at is null)
$$;
revoke all on function private.workspace_open(uuid) from public,anon,authenticated,service_role;
create function private.active_membership(p_workspace uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select private.workspace_open(p_workspace) and exists(
  select 1 from public.workspace_members where workspace_id=p_workspace and user_id=auth.uid())
$$;
revoke all on function private.active_membership(uuid) from public,anon,authenticated,service_role;
grant execute on function private.active_membership(uuid) to authenticated;
-- Even existing owner-only policies must not reveal a relationship after it ends.
do $$
declare t text;
begin
 foreach t in array array['workspace_members','annual_goals','monthly_goals','weekly_priorities','checkins','checkin_responses','weekly_habits','schedule_overrides','shared_plans','quarter_reviews','priority_links','goal_decisions','workspace_events','priority_history','workspace_preferences','workspace_notices']
 loop
  execute format('create policy bw_open_membership on public.%I as restrictive for all to authenticated using(private.active_membership(workspace_id)) with check(private.active_membership(workspace_id))',t);
 end loop;
end $$;
-- Direct writes and legacy SECURITY DEFINER RPCs cannot mutate ended records.
-- FOR SHARE serializes writes with the lifecycle transaction.
create function private.require_open_workspace() returns trigger
language plpgsql security definer set search_path='' as $$
declare w uuid;
begin
 w:=case when tg_op='DELETE' then old.workspace_id else new.workspace_id end;
 perform 1 from public.workspaces where id=w and ended_at is null for share;
 if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke all on function private.require_open_workspace() from public,anon,authenticated,service_role;
do $$
declare t text;
begin
 foreach t in array array['annual_goals','monthly_goals','weekly_priorities','checkins','checkin_responses','weekly_habits','schedule_overrides','shared_plans','quarter_reviews','priority_links','goal_decisions','workspace_events','priority_history','workspace_preferences','workspace_notices']
 loop
  execute format('create trigger bw_require_open before insert or update or delete on public.%I for each row execute function private.require_open_workspace()',t);
 end loop;
 create trigger bw_require_open before insert on public.workspace_members for each row execute function private.require_open_workspace();
end $$;
create or replace function private.resolve_workspace(p_workspace uuid) returns public.workspace_members
language plpgsql stable security definer set search_path='' as $$
declare m public.workspace_members%rowtype;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_workspace is null then
   if (select count(*) from public.workspace_members where user_id=auth.uid() and private.workspace_open(workspace_id))>1 then
     raise exception 'Explicit workspace required' using errcode='42501'; end if;
   select * into m from public.workspace_members where user_id=auth.uid() and private.workspace_open(workspace_id);
 else
   select * into m from public.workspace_members where user_id=auth.uid() and workspace_id=p_workspace and private.workspace_open(workspace_id);
   if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
 end if;
 return m;
end $$;

create or replace function private.accountability_list(p_actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when private.accountability_verified_email(p_actor) is null then jsonb_build_object('error','verification_required')
 else jsonb_build_object('workspaces',coalesce(jsonb_agg(jsonb_build_object(
 'id',w.id,'label',w.label,'position',m.position,'display_name',m.display_name,
 'partner_name',case when w.ended_at is null then p.display_name else null end,
 'archived_at',m.archived_at,'ended_at',w.ended_at,'blocked',exists(select 1 from private.accountability_blocks b where b.blocker=p_actor and b.blocked=p.user_id),
 'invite_pending',w.ended_at is null and exists(select 1 from private.accountability_invites i where i.workspace_id=w.id
   and i.created_by=p_actor and i.revoked_at is null and i.redeemed_at is null and i.expires_at>now())
 ) order by w.created_at,w.id),'[]'::jsonb)) end
 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
 left join public.workspace_members p on p.workspace_id=m.workspace_id and p.user_id<>m.user_id
 where m.user_id=p_actor
$$;

create or replace function private.accountability_issue(p_actor uuid,p_workspace uuid,p_label text,p_name text,p_email text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare own_email text; ws uuid; invite_id uuid; expiry timestamptz;
begin
 own_email:=private.accountability_verified_email(p_actor);
 if own_email is null then return jsonb_build_object('error','verification_required'); end if;
 p_email:=lower(btrim(p_email));
 if p_email is null or p_email=own_email or length(p_email)>254 or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
 or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
  return jsonb_build_object('error','invalid_input'); end if;
 if p_workspace is null then
  if p_label is null or length(btrim(p_label)) not between 1 and 80 or p_name is null or length(btrim(p_name)) not between 1 and 60 then
   return jsonb_build_object('error','invalid_input'); end if;
 else
  select w.id into ws from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
  where w.id=p_workspace and w.ended_at is null and m.user_id=p_actor and m.position=1 and m.archived_at is null for update of w;
  if not found or exists(select 1 from public.workspace_members where workspace_id=ws and position=2) then
   return jsonb_build_object('error','unavailable'); end if;
  -- Old reserved invitations are not silently replaced by the staged flow.
  if exists(select 1 from public.workspace_invites where workspace_id=ws and position=2 and redeemed_at is null) then
   return jsonb_build_object('error','legacy_invitation'); end if;
 end if;
 if not private.accountability_rate_take(p_actor,'issue',10,interval '24 hours') then return jsonb_build_object('error','rate_limited'); end if;
 if ws is null then
  insert into public.workspaces(label,created_by) values(btrim(p_label),p_actor) returning id into ws;
  insert into public.workspace_members(workspace_id,user_id,position,display_name) values(ws,p_actor,1,btrim(p_name));
 end if;
 update private.accountability_invites set revoked_at=now()
 where workspace_id=ws and redeemed_at is null and revoked_at is null;
 insert into private.accountability_invites(workspace_id,created_by,email,digest)
 values(ws,p_actor,p_email,p_digest) returning id,expires_at into invite_id,expiry;
 return jsonb_build_object('workspace_id',ws,'invite_id',invite_id,'expires_at',expiry);
end $$;

create or replace function private.accountability_redeem(p_actor uuid,p_name text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare own_email text; candidate private.accountability_invites%rowtype; ws uuid; inviter uuid;
begin
 own_email:=private.accountability_verified_email(p_actor);
 if own_email is null then return jsonb_build_object('error','verification_required'); end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 60 or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
  return jsonb_build_object('error','invalid_input'); end if;
 if not private.accountability_rate_take(p_actor,'redeem',5,interval '1 hour') then return jsonb_build_object('error','rate_limited'); end if;
 select * into candidate from private.accountability_invites
 where digest=p_digest and email=own_email and redeemed_at is null and revoked_at is null and expires_at>now();
 if not found or candidate.created_by=p_actor then return jsonb_build_object('error','invalid_invite'); end if;
 ws:=candidate.workspace_id; inviter:=candidate.created_by;
 -- Serialize a pair in either direction, including two independently issued invites.
 perform pg_advisory_xact_lock(hashtextextended(least(p_actor::text,inviter::text)||':'||greatest(p_actor::text,inviter::text),0));
 perform 1 from public.workspaces where id=ws and ended_at is null for update;
 if not found then return jsonb_build_object('error','invalid_invite'); end if;
 if exists(select 1 from private.accountability_blocks where (blocker=p_actor and blocked=inviter) or (blocker=inviter and blocked=p_actor)) then return jsonb_build_object('error','invalid_invite'); end if;
 select * into candidate from private.accountability_invites where id=candidate.id
 and email=own_email and digest=p_digest and redeemed_at is null and revoked_at is null and expires_at>now() for update;
 if not found or exists(select 1 from public.workspace_members where workspace_id=ws and position=2)
 or not exists(select 1 from public.workspace_members where workspace_id=ws and user_id=inviter and position=1)
 then return jsonb_build_object('error','invalid_invite'); end if;
 if exists(select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id=b.workspace_id
  join public.workspaces w on w.id=a.workspace_id and w.ended_at is null
  where a.user_id=p_actor and b.user_id=inviter) then return jsonb_build_object('error','already_connected'); end if;
 insert into public.workspace_members(workspace_id,user_id,position,display_name) values(ws,p_actor,2,btrim(p_name));
 update private.accountability_invites set redeemed_at=now(),redeemed_by=p_actor where id=candidate.id;
 return jsonb_build_object('workspace_id',ws,'joined',true);
end $$;

create or replace function private.enqueue_delivery(notice uuid, push boolean, email boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.workspace_notices n join public.workspace_members m on m.workspace_id=n.workspace_id and m.user_id=n.recipient_id where n.id=notice and m.archived_at is null and private.workspace_open(n.workspace_id)) then return; end if;
  if push then
    insert into private.delivery_jobs(notice_id,channel,device_id)
      select n.id,'push',d.id from public.workspace_notices n join public.push_devices d
        on d.owner_id=n.recipient_id where n.id=notice
      on conflict do nothing;
  end if;
  if email then
    insert into private.delivery_jobs(notice_id,channel,email)
      select n.id,'email',u.email from public.workspace_notices n join auth.users u on u.id=n.recipient_id
        where n.id=notice and u.email is not null and u.email_confirmed_at is not null on conflict do nothing;
  end if;
end
$$;



create or replace function private.claim_delivery_jobs() returns jsonb
language sql security definer set search_path='' as $$
  with selected as (
    select d.id from private.delivery_jobs d where d.sent_at is null and d.next_at<=now()
      and d.attempts<5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes')
      and exists(select 1 from public.workspace_notices n join public.workspace_members m on m.workspace_id=n.workspace_id and m.user_id=n.recipient_id where n.id=d.notice_id and m.archived_at is null and private.workspace_open(n.workspace_id))
      and (d.channel='push' or (
        exists(select 1 from vault.secrets where name='better_weekly_email_key') and
        exists(select 1 from vault.secrets where name='better_weekly_email_from')))
    order by d.next_at limit 25 for update skip locked
  ), claim as (
    update private.delivery_jobs d set claim_at=now(),attempts=d.attempts+1
    where d.id in (select id from selected) returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'channel',c.channel,'device',c.device_id,'email',c.email,
    'title',n.title,'body',n.body,'destination','w/'||n.workspace_id||'/'||n.destination,'subscription',s.subscription)), '[]'::jsonb)
  from claim c join public.workspace_notices n on n.id=c.notice_id
  left join public.push_devices s on s.id=c.device_id;
$$;



create or replace function private.plan_reminders(clock_time timestamptz) returns integer
language plpgsql security definer set search_path='' as $$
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
        case when jsonb_typeof(event->'channels')='array' then event->'channels' else coalesce(to_jsonb(channels),'["in_app"]'::jsonb) end as active_channels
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
$$;

create function private.accountability_manage(p_actor uuid,p_workspace uuid,p_action text,p_label text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare w public.workspaces%rowtype; m public.workspace_members%rowtype; other_id uuid; locked_other uuid;
begin
 if private.accountability_verified_email(p_actor) is null then return jsonb_build_object('error','verification_required'); end if;
 select * into m from public.workspace_members where user_id=p_actor and workspace_id=p_workspace;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 select user_id into locked_other from public.workspace_members where workspace_id=p_workspace and user_id<>p_actor;
 if locked_other is not null and p_action in ('end','block','unblock') then
  perform pg_advisory_xact_lock(hashtextextended(least(p_actor::text,locked_other::text)||':'||greatest(p_actor::text,locked_other::text),0));
 end if;
 select * into w from public.workspaces where id=p_workspace for update;
 select user_id into other_id from public.workspace_members where workspace_id=p_workspace and user_id<>p_actor;
 if p_action in ('end','block','unblock') and other_id is distinct from locked_other then return jsonb_build_object('error','retry'); end if;
 if p_action='unblock' then
  if other_id is null then return jsonb_build_object('error','unavailable'); end if;
  delete from private.accountability_blocks where blocker=p_actor and blocked=other_id;
 elsif w.ended_at is not null then
  return jsonb_build_object('error','unavailable');
 elsif p_action='rename' then
  if p_label is null or length(btrim(p_label)) not between 1 and 80 then return jsonb_build_object('error','invalid_input'); end if;
  update public.workspaces set label=btrim(p_label) where id=p_workspace;
 elsif p_action in ('archive','restore') then
  update public.workspace_members set archived_at=case when p_action='archive' then now() else null end where workspace_id=p_workspace and user_id=p_actor;
 elsif p_action in ('end','block') then
  if p_action='block' and other_id is null then return jsonb_build_object('error','unavailable'); end if;
  if p_action='block' then
   insert into private.accountability_blocks(blocker,blocked) values(p_actor,other_id) on conflict do nothing;
  end if;
  update public.workspaces set ended_at=now(),ended_by=p_actor where id=p_workspace;
  update private.accountability_invites set revoked_at=now() where workspace_id=p_workspace and redeemed_at is null and revoked_at is null;
  update public.workspace_invites set expires_at=least(expires_at,now()) where workspace_id=p_workspace and redeemed_at is null;
  -- Already claimed external deliveries cannot be recalled; suppress future attempts.
  update private.delivery_jobs d set attempts=5 where d.sent_at is null and exists(select 1 from public.workspace_notices n where n.id=d.notice_id and n.workspace_id=p_workspace);
 else return jsonb_build_object('error','invalid_input');
 end if;
 update public.workspace_change_signals set revision=revision+1 where workspace_id=p_workspace;
 insert into public.account_change_signals(owner_id,revision)
 select user_id,1 from public.workspace_members where workspace_id=p_workspace
 on conflict(owner_id) do update set revision=public.account_change_signals.revision+1;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function private.accountability_manage(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function private.accountability_manage(uuid,uuid,text,text) to service_role;
create function public.accountability_manage(p_actor uuid,p_workspace uuid,p_action text,p_label text) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_manage(p_actor,p_workspace,p_action,p_label)$$;
revoke all on function public.accountability_manage(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.accountability_manage(uuid,uuid,text,text) to service_role;
commit;
