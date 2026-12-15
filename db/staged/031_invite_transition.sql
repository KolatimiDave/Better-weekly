-- STAGED ONLY. Preserve existing valid reserved invitations until explicitly rotated.
begin;
alter table private.accountability_rate drop constraint accountability_rate_action_check;
alter table private.accountability_rate add constraint accountability_rate_action_check check(action in ('issue','redeem','preview'));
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
  -- An explicitly requested rotation retires the reserved legacy code below.
 end if;
 if not private.accountability_rate_take(p_actor,'issue',10,interval '24 hours') then return jsonb_build_object('error','rate_limited'); end if;
 if ws is null then
  insert into public.workspaces(label,created_by) values(btrim(p_label),p_actor) returning id into ws;
  insert into public.workspace_members(workspace_id,user_id,position,display_name) values(ws,p_actor,1,btrim(p_name));
 end if;
 update public.workspace_invites set expires_at=least(expires_at,now()) where workspace_id=ws and position=2 and redeemed_at is null;
 update private.accountability_invites set revoked_at=now()
 where workspace_id=ws and redeemed_at is null and revoked_at is null;
 insert into private.accountability_invites(workspace_id,created_by,email,digest)
 values(ws,p_actor,p_email,p_digest) returning id,expires_at into invite_id,expiry;
 return jsonb_build_object('workspace_id',ws,'invite_id',invite_id,'expires_at',expiry);
end $$;


create or replace function private.accountability_list(p_actor uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when private.accountability_verified_email(p_actor) is null then jsonb_build_object('error','verification_required')
 else jsonb_build_object('workspaces',coalesce(jsonb_agg(jsonb_build_object(
 'id',w.id,'label',w.label,'position',m.position,'display_name',m.display_name,
 'partner_name',case when w.ended_at is null then p.display_name else null end,
 'archived_at',m.archived_at,'ended_at',w.ended_at,'blocked',exists(select 1 from private.accountability_blocks b where b.blocker=p_actor and b.blocked=p.user_id),
 'invite_pending',w.ended_at is null and (exists(select 1 from private.accountability_invites i where i.workspace_id=w.id
   and i.created_by=p_actor and i.revoked_at is null and i.redeemed_at is null and i.expires_at>now()) or (m.position=1 and exists(select 1 from public.workspace_invites i where i.workspace_id=w.id and i.position=2 and i.redeemed_at is null and i.expires_at>now())))
 ) order by w.created_at,w.id),'[]'::jsonb)) end
 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
 left join public.workspace_members p on p.workspace_id=m.workspace_id and p.user_id<>m.user_id
 where m.user_id=p_actor
$$;


create or replace function public.reserve_partner_invite_email(actor uuid, invite_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare row_inv public.workspace_invites%rowtype; ws uuid; h text;
begin
 if invite_code is null or invite_code !~ '^[A-Z]{2}-[0-9]{4}$' then raise exception 'Invalid code'; end if;
 if (select count(*) from public.workspace_members where user_id=actor and position=1 and private.workspace_open(workspace_id))<>1 then return jsonb_build_object('error','unavailable'); end if;
 select workspace_id into ws from public.workspace_members where user_id=actor and position=1 and private.workspace_open(workspace_id);
 perform 1 from public.workspaces where id=ws for update;
 if exists(select 1 from private.accountability_invites where workspace_id=ws and redeemed_at is null and revoked_at is null) then return jsonb_build_object('error','unavailable'); end if;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 select * into row_inv from public.workspace_invites where workspace_id=ws and position=2 and redeemed_at is null for update;
 if not found or exists(select 1 from public.workspace_members where workspace_id=ws and position=2) then
   return jsonb_build_object('error','unavailable'); end if;
 if row_inv.last_email_at>now()-interval '1 minute' or
    (row_inv.email_window_at>now()-interval '24 hours' and row_inv.email_attempts>=5) then
   return jsonb_build_object('error','rate_limited'); end if;
 h:=encode(sha256(convert_to(row_inv.email||':'||invite_code,'UTF8')),'hex');
 update public.workspace_invites set code_hash=h,expires_at=now()+interval '7 days',
 attempt_count=0,attempt_window_at=null,last_email_at=now(),email_status='sending',
 email_attempts=case when row_inv.email_window_at>now()-interval '24 hours' then row_inv.email_attempts+1 else 1 end,
 email_window_at=case when row_inv.email_window_at>now()-interval '24 hours' then row_inv.email_window_at else now() end
 where id=row_inv.id returning * into row_inv;
 return jsonb_build_object('id',row_inv.id,'email',row_inv.email,'hash',h,'expires_at',row_inv.expires_at);
end $$;


-- Resolve a preview only for the intended verified email. No arbitrary
-- workspace or user discovery; raw invitation codes never enter the database.
create function private.accountability_preview(p_actor uuid,p_digest text,p_legacy_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare address text; ws uuid; inviter uuid; expiry timestamptz; result jsonb;
begin
 address:=private.accountability_verified_email(p_actor);
 if address is null then return jsonb_build_object('error','verification_required'); end if;
 if not private.accountability_rate_take(p_actor,'preview',5,interval '1 hour') then return jsonb_build_object('error','rate_limited'); end if;
 select i.workspace_id,i.created_by,i.expires_at into ws,inviter,expiry
 from private.accountability_invites i where i.email=address and i.digest=p_digest and i.revoked_at is null and i.redeemed_at is null and i.expires_at>now();
 if not found then
  select i.workspace_id,m.user_id,i.expires_at into ws,inviter,expiry
  from public.workspace_invites i join public.workspace_members m on m.workspace_id=i.workspace_id and m.position=1
  where i.email=address and i.code_hash=p_legacy_hash and i.position=2 and i.redeemed_at is null and i.expires_at>now();
 end if;
 if ws is null or inviter=p_actor or not private.workspace_open(ws)
 or exists(select 1 from public.workspace_members where workspace_id=ws and position=2)
 or exists(select 1 from private.accountability_blocks where (blocker=p_actor and blocked=inviter) or (blocker=inviter and blocked=p_actor))
 then return jsonb_build_object('error','invalid_invite'); end if;
 select jsonb_build_object('workspace_id',w.id,'label',w.label,'inviter_name',m.display_name,'expires_at',expiry) into result
 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id and m.user_id=inviter where w.id=ws;
 return coalesce(result,jsonb_build_object('error','invalid_invite'));
end $$;
revoke all on function private.accountability_preview(uuid,text,text) from public,anon,authenticated;
grant execute on function private.accountability_preview(uuid,text,text) to service_role;
create function public.accountability_preview(p_actor uuid,p_digest text,p_legacy_hash text) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_preview(p_actor,p_digest,p_legacy_hash)$$;
revoke all on function public.accountability_preview(uuid,text,text) from public,anon,authenticated;
grant execute on function public.accountability_preview(uuid,text,text) to service_role;

create function private.accountability_join_confirmed(p_actor uuid,p_name text,p_digest text,p_legacy_hash text,p_workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare address text; inv public.workspace_invites%rowtype; inviter uuid;
begin
 address:=private.accountability_verified_email(p_actor);
 if address is null then return jsonb_build_object('error','verification_required'); end if;
 if p_workspace is null or p_name is null or length(btrim(p_name)) not between 1 and 60 then return jsonb_build_object('error','invalid_input'); end if;
 -- Modern code is bound to the workspace confirmed in the preview. Digest
 -- uniqueness ensures the code cannot switch to a different workspace.
 if exists(select 1 from private.accountability_invites i where i.workspace_id=p_workspace and i.email=address and i.digest=p_digest) then
  return private.accountability_redeem(p_actor,p_name,p_digest);
 end if;
 if not private.accountability_rate_take(p_actor,'redeem',5,interval '1 hour') then return jsonb_build_object('error','rate_limited'); end if;
 select user_id into inviter from public.workspace_members where workspace_id=p_workspace and position=1;
 if inviter is null or inviter=p_actor then return jsonb_build_object('error','invalid_invite'); end if;
 perform pg_advisory_xact_lock(hashtextextended(least(p_actor::text,inviter::text)||':'||greatest(p_actor::text,inviter::text),0));
 perform 1 from public.workspaces where id=p_workspace and ended_at is null for update;
 if not found then return jsonb_build_object('error','invalid_invite'); end if;
 select * into inv from public.workspace_invites where workspace_id=p_workspace and position=2 and email=address
 and code_hash=p_legacy_hash and redeemed_at is null and expires_at>now() for update;
 if not found or exists(select 1 from public.workspace_members where workspace_id=p_workspace and position=2)
 or exists(select 1 from private.accountability_blocks where (blocker=p_actor and blocked=inviter) or (blocker=inviter and blocked=p_actor))
 then return jsonb_build_object('error','invalid_invite'); end if;
 if exists(select 1 from public.workspace_members a join public.workspace_members b on a.workspace_id=b.workspace_id
 join public.workspaces w on w.id=a.workspace_id and w.ended_at is null where a.user_id=p_actor and b.user_id=inviter)
 then return jsonb_build_object('error','already_connected'); end if;
 insert into public.workspace_members(workspace_id,user_id,position,display_name) values(p_workspace,p_actor,2,btrim(p_name));
 update public.workspace_invites set redeemed_at=now() where id=inv.id;
 return jsonb_build_object('workspace_id',p_workspace,'joined',true);
end $$;
revoke all on function private.accountability_join_confirmed(uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function private.accountability_join_confirmed(uuid,text,text,text,uuid) to service_role;
create function public.accountability_join_confirmed(p_actor uuid,p_name text,p_digest text,p_legacy_hash text,p_workspace uuid) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_join_confirmed(p_actor,p_name,p_digest,p_legacy_hash,p_workspace)$$;
revoke all on function public.accountability_join_confirmed(uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.accountability_join_confirmed(uuid,text,text,text,uuid) to service_role;
commit;
