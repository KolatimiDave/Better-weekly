-- STAGED ONLY. Email is optional; manual code sharing must not depend on it.
begin;
alter table private.accountability_rate drop constraint accountability_rate_action_check;
alter table private.accountability_rate add constraint accountability_rate_action_check check(action in ('issue','redeem','preview','email'));
alter table private.accountability_invites add column email_attempt_at timestamptz;
alter table private.accountability_invites add column email_attempt_id uuid;
alter table private.accountability_invites add column email_status text check(email_status in ('sending','accepted','failed'));

create or replace function private.accountability_revoke(p_actor uuid,p_workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare modern integer; legacy integer;
begin
 if private.accountability_verified_email(p_actor) is null then return jsonb_build_object('error','verification_required'); end if;
 perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
 where w.id=p_workspace and w.ended_at is null and m.user_id=p_actor and m.position=1 for update of w;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 update private.accountability_invites set revoked_at=now()
 where workspace_id=p_workspace and revoked_at is null and redeemed_at is null;
 get diagnostics modern=row_count;
 update public.workspace_invites set expires_at=now()
 where workspace_id=p_workspace and position=2 and redeemed_at is null and expires_at>now();
 get diagnostics legacy=row_count;
 return jsonb_build_object('revoked',modern+legacy>0);
end $$;

create function private.accountability_reserve_email(p_actor uuid,p_workspace uuid,p_digest text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare inv private.accountability_invites%rowtype; attempt uuid:=gen_random_uuid();
begin
 if private.accountability_verified_email(p_actor) is null then return jsonb_build_object('error','verification_required'); end if;
 -- Serialize email sends for the same account across workspaces.
 perform pg_advisory_xact_lock(hashtextextended('bw-invite-email:'||p_actor::text,0));
 perform 1 from public.workspaces w join public.workspace_members m on m.workspace_id=w.id
 where w.id=p_workspace and w.ended_at is null and m.user_id=p_actor and m.position=1 and m.archived_at is null for update of w;
 if not found then return jsonb_build_object('error','unavailable'); end if;
 select * into inv from private.accountability_invites where workspace_id=p_workspace and created_by=p_actor
 and digest=p_digest and redeemed_at is null and revoked_at is null and expires_at>now() for update;
 if not found or exists(select 1 from public.workspace_members where workspace_id=p_workspace and position=2) then return jsonb_build_object('error','unavailable'); end if;
 if inv.email_status='accepted' then return jsonb_build_object('accepted',true,'already_accepted',true); end if;
 if exists(select 1 from private.accountability_invites where created_by=p_actor and email_attempt_at>now()-interval '1 minute') then return jsonb_build_object('error','rate_limited'); end if;
 if not private.accountability_rate_take(p_actor,'email',5,interval '24 hours') then return jsonb_build_object('error','rate_limited'); end if;
 update private.accountability_invites set email_attempt_at=now(),email_attempt_id=attempt,email_status='sending' where id=inv.id;
 return jsonb_build_object('id',inv.id,'attempt_id',attempt,'email',inv.email,'expires_at',inv.expires_at);
end $$;
revoke all on function private.accountability_reserve_email(uuid,uuid,text) from public,anon,authenticated;
grant execute on function private.accountability_reserve_email(uuid,uuid,text) to service_role;
create function public.accountability_reserve_email(p_actor uuid,p_workspace uuid,p_digest text) returns jsonb
language sql security invoker set search_path='' as $$select private.accountability_reserve_email(p_actor,p_workspace,p_digest)$$;
revoke all on function public.accountability_reserve_email(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.accountability_reserve_email(uuid,uuid,text) to service_role;

create function private.accountability_finish_email(p_id uuid,p_attempt uuid,p_accepted boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 update private.accountability_invites set email_status=case when p_accepted then 'accepted' else 'failed' end
 where id=p_id and email_attempt_id=p_attempt and email_status='sending';
 return found;
end $$;
revoke all on function private.accountability_finish_email(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.accountability_finish_email(uuid,uuid,boolean) to service_role;
create function public.accountability_finish_email(p_id uuid,p_attempt uuid,p_accepted boolean) returns boolean
language sql security invoker set search_path='' as $$select private.accountability_finish_email(p_id,p_attempt,p_accepted)$$;
revoke all on function public.accountability_finish_email(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.accountability_finish_email(uuid,uuid,boolean) to service_role;
commit;
