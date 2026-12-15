-- STAGED ONLY: do not apply to hosted production until all workspace-aware RPC,
-- RLS, offline, calendar, auth and client migrations are complete and tested.
begin;

alter table public.workspaces add column label text not null default 'Accountability'
 check(length(btrim(label)) between 1 and 80);
alter table public.workspaces add column created_by uuid references auth.users(id);
alter table public.workspaces add column created_at timestamptz not null default now();
update public.workspaces w set created_by=m.user_id
 from public.workspace_members m where m.workspace_id=w.id and m.position=1;

alter table public.workspace_members drop constraint workspace_members_user_id_key;
create index bw_member_by_user on public.workspace_members(user_id,workspace_id);
alter table public.workspace_change_signals drop constraint workspace_change_signals_pkey;
alter table public.workspace_change_signals add primary key(owner_id,workspace_id);
create or replace function private.bump_workspace_signal() returns trigger
language plpgsql security definer set search_path='' as $$
declare rec jsonb; target uuid; w uuid;
begin
 rec:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
 w:=(rec->>'workspace_id')::uuid;
 if tg_nargs>0 then
   target:=(rec->>tg_argv[0])::uuid;
   if target is null then return null; end if;
 end if;
 insert into public.workspace_change_signals(owner_id,workspace_id,revision)
 select user_id,workspace_id,1 from public.workspace_members
 where workspace_id=w and (target is null or user_id=target)
 order by user_id
 on conflict(owner_id,workspace_id) do update set revision=public.workspace_change_signals.revision+1;
 return null;
end $$;

create table private.accountability_invites (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id),
 created_by uuid not null,
 email text not null check(email=lower(btrim(email)) and length(email) between 3 and 254),
 digest text not null unique check(digest ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '7 days'),
 revoked_at timestamptz,
 redeemed_at timestamptz,
 redeemed_by uuid references auth.users(id),
 foreign key(workspace_id,created_by) references public.workspace_members(workspace_id,user_id),
 check((redeemed_at is null)=(redeemed_by is null)),
 check(revoked_at is null or redeemed_at is null)
);
create unique index bw_one_pending_invite on private.accountability_invites(workspace_id)
 where revoked_at is null and redeemed_at is null;
create index bw_invite_issuer on private.accountability_invites(created_by,created_at);
alter table private.accountability_invites enable row level security;
revoke all on private.accountability_invites from public,anon,authenticated,service_role;

create table private.accountability_rate (
 actor uuid not null references auth.users(id) on delete cascade,
 action text not null check(action in ('issue','redeem')),
 window_at timestamptz not null default now(),
 attempts integer not null check(attempts>0),
 primary key(actor,action)
);
alter table private.accountability_rate enable row level security;
revoke all on private.accountability_rate from public,anon,authenticated,service_role;

-- All failures during redemption return a status instead of throwing so failed
-- guesses commit their throttle counters. The service must validate the JWT.
create function private.accountability_rate_take(p_actor uuid,p_action text,p_limit integer,p_window interval)
returns boolean language sql security definer set search_path='' as $$
 insert into private.accountability_rate(actor,action,attempts)
 values(p_actor,p_action,1)
 on conflict(actor,action) do update set
 attempts=case when private.accountability_rate.window_at<=now()-p_window then 1
 else least(private.accountability_rate.attempts+1,p_limit+1) end,
 window_at=case when private.accountability_rate.window_at<=now()-p_window then now()
 else private.accountability_rate.window_at end
 returning attempts<=p_limit;
$$;
revoke all on function private.accountability_rate_take(uuid,text,integer,interval) from public,anon,authenticated,service_role;

create function private.accountability_verified_email(p_actor uuid) returns text
language sql stable security definer set search_path='' as $$
 select lower(btrim(email)) from auth.users where id=p_actor and email_confirmed_at is not null and email is not null
$$;
revoke all on function private.accountability_verified_email(uuid) from public,anon,authenticated,service_role;

create function private.accountability_issue(p_actor uuid,p_workspace uuid,p_label text,p_name text,p_email text,p_digest text)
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
  where w.id=p_workspace and m.user_id=p_actor and m.position=1 for update of w;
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
revoke all on function private.accountability_issue(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function private.accountability_issue(uuid,uuid,text,text,text,text) to service_role;

create function private.accountability_redeem(p_actor uuid,p_name text,p_digest text)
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
 perform 1 from public.workspaces where id=ws for update;
 select * into candidate from private.accountability_invites where id=candidate.id
 and email=own_email and digest=p_digest and redeemed_at is null and revoked_at is null and expires_at>now() for update;
 if not found or exists(select 1 from public.workspace_members where workspace_id=ws and position=2)
 or not exists(select 1 from public.workspace_members where workspace_id=ws and user_id=inviter and position=1)
 then return jsonb_build_object('error','invalid_invite'); end if;
 if exists(select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id=b.workspace_id
  where a.user_id=p_actor and b.user_id=inviter) then return jsonb_build_object('error','already_connected'); end if;
 insert into public.workspace_members(workspace_id,user_id,position,display_name) values(ws,p_actor,2,btrim(p_name));
 update private.accountability_invites set redeemed_at=now(),redeemed_by=p_actor where id=candidate.id;
 return jsonb_build_object('workspace_id',ws,'joined',true);
end $$;
revoke all on function private.accountability_redeem(uuid,text,text) from public,anon,authenticated;
grant execute on function private.accountability_redeem(uuid,text,text) to service_role;

create function private.accountability_revoke(p_actor uuid,p_workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if private.accountability_verified_email(p_actor) is null then return jsonb_build_object('error','verification_required'); end if;
 perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
 where w.id=p_workspace and m.user_id=p_actor and m.position=1 for update of w;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 update private.accountability_invites set revoked_at=now()
 where workspace_id=p_workspace and revoked_at is null and redeemed_at is null;
 return jsonb_build_object('revoked',found);
end $$;
revoke all on function private.accountability_revoke(uuid,uuid) from public,anon,authenticated;
grant execute on function private.accountability_revoke(uuid,uuid) to service_role;

create function private.accountability_list(p_actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when private.accountability_verified_email(p_actor) is null then jsonb_build_object('error','verification_required')
 else jsonb_build_object('workspaces',coalesce(jsonb_agg(jsonb_build_object(
 'id',w.id,'label',w.label,'position',m.position,'display_name',m.display_name,
 'partner_name',p.display_name,
 'invite_pending',exists(select 1 from private.accountability_invites i where i.workspace_id=w.id
   and i.created_by=p_actor and i.revoked_at is null and i.redeemed_at is null and i.expires_at>now())
 ) order by w.created_at,w.id),'[]'::jsonb)) end
 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
 left join public.workspace_members p on p.workspace_id=m.workspace_id and p.user_id<>m.user_id
 where m.user_id=p_actor
$$;
revoke all on function private.accountability_list(uuid) from public,anon,authenticated;
grant execute on function private.accountability_list(uuid) to service_role;

-- Service-only invoker wrappers are the API boundary. No browser role can call them.
grant usage on schema private to service_role;
create function public.accountability_issue(p_actor uuid,p_workspace uuid,p_label text,p_name text,p_email text,p_digest text) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_issue(p_actor,p_workspace,p_label,p_name,p_email,p_digest)$$;
create function public.accountability_redeem(p_actor uuid,p_name text,p_digest text) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_redeem(p_actor,p_name,p_digest)$$;
create function public.accountability_revoke(p_actor uuid,p_workspace uuid) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_revoke(p_actor,p_workspace)$$;
create function public.accountability_list(p_actor uuid) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_list(p_actor)$$;
revoke all on function public.accountability_issue(uuid,uuid,text,text,text,text),public.accountability_redeem(uuid,text,text),public.accountability_revoke(uuid,uuid),public.accountability_list(uuid) from public,anon,authenticated;
grant execute on function public.accountability_issue(uuid,uuid,text,text,text,text),public.accountability_redeem(uuid,text,text),public.accountability_revoke(uuid,uuid),public.accountability_list(uuid) to service_role;
commit;
