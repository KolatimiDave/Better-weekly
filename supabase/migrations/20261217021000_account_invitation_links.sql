-- Account-based invitations: additive, preserves all members and legacy email invites.
-- Existing private invitations with an email automatically participate in discovery.
alter table private.accountability_invites alter column email drop not null;
alter table private.accountability_invites add column if not exists declined_at timestamptz;
alter table private.accountability_invites add constraint bw_declined_invite_state
 check (declined_at is null or (revoked_at is not null and redeemed_at is null));
create index if not exists bw_invite_email_discovery on private.accountability_invites(email)
 where redeemed_at is null and revoked_at is null;

-- Only the authenticated Edge Function's service role may invoke this API.
create or replace function private.accountability_invitation_v3(
 p_actor uuid,p_action text,p_workspace uuid,p_invite uuid,p_email text,p_digest text,p_label text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare own_email text; own_name text; ws uuid; inviter uuid; inv private.accountability_invites%rowtype;
 result jsonb; incoming jsonb; outgoing jsonb; expiry timestamptz; new_id uuid;
begin
 own_email:=private.accountability_verified_email(p_actor);
 if own_email is null then return jsonb_build_object('error','verification_required'); end if;
 select display_name into own_name from public.account_profiles where user_id=p_actor;
 if own_name is null then return jsonb_build_object('error','unavailable'); end if;
 if p_action='list' then
  result:=private.accountability_list(p_actor);
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'workspace_id',i.workspace_id,
   'label',w.label,'inviter_name',m.display_name,'expires_at',i.expires_at,
   'kind',case when i.email is null then 'link' else 'email' end) order by i.created_at desc),'[]'::jsonb)
  into incoming
  from private.accountability_invites i join public.workspaces w on w.id=i.workspace_id
   join public.workspace_members m on m.workspace_id=i.workspace_id and m.user_id=i.created_by and m.position=1
  where ((i.email=own_email) or (i.email is null and i.digest=p_digest))
   and i.created_by<>p_actor and i.redeemed_at is null and i.revoked_at is null and i.expires_at>now()
   and w.ended_at is null and m.archived_at is null
   and not exists(select 1 from public.workspace_members x where x.workspace_id=w.id and x.position=2)
   and not exists(select 1 from private.accountability_blocks b where (b.blocker=p_actor and b.blocked=i.created_by) or (b.blocker=i.created_by and b.blocked=p_actor))
   and not exists(select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id=b.workspace_id
    join public.workspaces z on z.id=a.workspace_id and z.ended_at is null where a.user_id=p_actor and b.user_id=i.created_by);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into outgoing from (
   select distinct on(i.workspace_id) i.id,i.workspace_id,i.email,i.expires_at,i.email_status,
    case when i.redeemed_at is not null then 'accepted' when i.declined_at is not null then 'declined'
     when i.revoked_at is not null then 'revoked' when i.expires_at<=now() then 'expired' else 'pending' end as status,
    case when i.email is null then 'link' else 'email' end as kind
   from private.accountability_invites i join public.workspaces w on w.id=i.workspace_id
   join public.workspace_members m on m.workspace_id=w.id and m.user_id=p_actor and m.archived_at is null
   where i.created_by=p_actor and w.ended_at is null
   order by i.workspace_id,i.created_at desc,i.id desc
  ) x;
  return result||jsonb_build_object('invitations',incoming,'outgoing',outgoing,
   'link_found',exists(select 1 from jsonb_array_elements(incoming) e where e->>'kind'='link'));
 elsif p_action='create' then
  if p_label is null or length(btrim(p_label)) not between 1 and 80 then return jsonb_build_object('error','invalid_input'); end if;
  if not private.accountability_rate_take(p_actor,'issue',10,interval '24 hours') then return jsonb_build_object('error','rate_limited'); end if;
  insert into public.workspaces(label,created_by) values(btrim(p_label),p_actor) returning id into ws;
  insert into public.workspace_members(workspace_id,user_id,position,display_name) values(ws,p_actor,1,own_name);
  return jsonb_build_object('workspace_id',ws);
 elsif p_action in ('issue-email','issue-link') then
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then return jsonb_build_object('error','invalid_input'); end if;
  if p_action='issue-email' then
   p_email:=lower(btrim(p_email));
   if p_email is null or p_email=own_email or length(p_email)>254 or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   then return jsonb_build_object('error','invalid_input'); end if;
  else p_email:=null; end if;
  select w.id into ws from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
   where w.id=p_workspace and w.ended_at is null and m.user_id=p_actor and m.position=1 and m.archived_at is null for update of w;
  if not found or exists(select 1 from public.workspace_members where workspace_id=ws and position=2) then return jsonb_build_object('error','unavailable'); end if;
  if not private.accountability_rate_take(p_actor,'issue',10,interval '24 hours') then return jsonb_build_object('error','rate_limited'); end if;
  update private.accountability_invites set revoked_at=now() where workspace_id=ws and redeemed_at is null and revoked_at is null;
  update public.workspace_invites set expires_at=least(expires_at,now()) where workspace_id=ws and position=2 and redeemed_at is null;
  insert into private.accountability_invites(workspace_id,created_by,email,digest)
   values(ws,p_actor,p_email,p_digest) returning id,expires_at into new_id,expiry;
  -- Wake the invited account if it already exists; do not reveal its existence.
  insert into public.account_change_signals(owner_id,revision)
   select u.id,1 from auth.users u where lower(btrim(u.email))=p_email and u.email_confirmed_at is not null
   on conflict(owner_id) do update set revision=public.account_change_signals.revision+1;
  return jsonb_build_object('workspace_id',ws,'invite_id',new_id,'expires_at',expiry);
 elsif p_action in ('accept','decline') then
  if p_invite is null then return jsonb_build_object('error','invalid_invite'); end if;
  if not private.accountability_rate_take(p_actor,'redeem',20,interval '1 hour') then return jsonb_build_object('error','rate_limited'); end if;
  select * into inv from private.accountability_invites i where i.id=p_invite
   and (i.email=own_email or (i.email is null and i.digest=p_digest));
  if not found or inv.created_by=p_actor then return jsonb_build_object('error','invalid_invite'); end if;
  ws:=inv.workspace_id; inviter:=inv.created_by;
  -- Same lock order as the existing confirmed-join / relationship-end functions.
  perform pg_advisory_xact_lock(hashtextextended(least(p_actor::text,inviter::text)||':'||greatest(p_actor::text,inviter::text),0));
  perform 1 from public.workspaces where id=ws and ended_at is null for update;
  if not found then return jsonb_build_object('error','invalid_invite'); end if;
  select * into inv from private.accountability_invites i where i.id=p_invite
   and (i.email=own_email or (i.email is null and i.digest=p_digest))
   and i.redeemed_at is null and i.revoked_at is null and i.expires_at>now() for update;
  if not found or exists(select 1 from public.workspace_members where workspace_id=ws and position=2)
   or not exists(select 1 from public.workspace_members where workspace_id=ws and user_id=inviter and position=1 and archived_at is null)
   or exists(select 1 from private.accountability_blocks b where (b.blocker=p_actor and b.blocked=inviter) or (b.blocker=inviter and b.blocked=p_actor))
   then return jsonb_build_object('error','invalid_invite'); end if;
  if p_action='decline' then
   -- A recipient can decline a targeted invitation, never cancel an open link for everyone.
   if inv.email is null then return jsonb_build_object('error','invalid_input'); end if;
   update private.accountability_invites set revoked_at=now(),declined_at=now() where id=inv.id;
   insert into public.workspace_notices(workspace_id,recipient_id,title,body,destination)
    values(ws,inviter,'Invitation declined','Your invitation was declined. You can invite another partner.','workspace-settings');
  else
   if exists(select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id=b.workspace_id
    join public.workspaces w on w.id=a.workspace_id and w.ended_at is null where a.user_id=p_actor and b.user_id=inviter)
    then return jsonb_build_object('error','already_connected'); end if;
   insert into public.workspace_members(workspace_id,user_id,position,display_name) values(ws,p_actor,2,own_name);
   update private.accountability_invites set redeemed_at=now(),redeemed_by=p_actor where id=inv.id;
   update private.accountability_invites set revoked_at=now() where workspace_id=ws and id<>inv.id and redeemed_at is null and revoked_at is null;
   update public.workspace_invites set expires_at=least(expires_at,now()) where workspace_id=ws and redeemed_at is null;
   insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination)
    values(ws,inviter,p_actor,'Partner joined',own_name||' accepted your invitation.','week');
  end if;
  insert into public.account_change_signals(owner_id,revision) values(inviter,1),(p_actor,1)
   on conflict(owner_id) do update set revision=public.account_change_signals.revision+1;
  return jsonb_build_object('workspace_id',ws,'joined',p_action='accept','declined',p_action='decline');
 end if;
 return jsonb_build_object('error','invalid_input');
end $$;

create or replace function public.accountability_invitation_v3(
 p_actor uuid,p_action text,p_workspace uuid default null,p_invite uuid default null,
 p_email text default null,p_digest text default null,p_label text default null
) returns jsonb language sql set search_path='' as $$
 select private.accountability_invitation_v3(p_actor,p_action,p_workspace,p_invite,p_email,p_digest,p_label)
$$;
revoke all on function private.accountability_invitation_v3(uuid,text,uuid,uuid,text,text,text) from public,anon,authenticated;
revoke all on function public.accountability_invitation_v3(uuid,text,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function private.accountability_invitation_v3(uuid,text,uuid,uuid,text,text,text) to service_role;
grant execute on function public.accountability_invitation_v3(uuid,text,uuid,uuid,text,text,text) to service_role;

-- Wake the owner and any verified recipient when a pending invitation is revoked,
-- replaced or expires by an explicit operation, including the legacy revoke path.
create or replace function private.bw_invitation_account_signal() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.account_change_signals(owner_id,revision)
 select distinct x.id,1 from (
  select new.created_by as id union
  select u.id from auth.users u where new.email is not null and lower(btrim(u.email))=new.email and u.email_confirmed_at is not null
 ) x on conflict(owner_id) do update set revision=public.account_change_signals.revision+1;
 return new;
end $$;
revoke all on function private.bw_invitation_account_signal() from public,anon,authenticated;
create trigger bw_invitation_account_signal after insert or update of revoked_at,redeemed_at,declined_at on private.accountability_invites
 for each row execute function private.bw_invitation_account_signal();
