begin;
alter table public.workspace_invites add column last_email_at timestamptz,
 add column email_window_at timestamptz,
 add column email_attempts integer not null default 0 check(email_attempts between 0 and 5),
 add column email_status text check(email_status in ('sending','accepted','failed'));
create function private.partner_invite_status() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('available',true,'expires_at',i.expires_at,
 'email_status',case when i.email_status='sending' and i.last_email_at<now()-interval '2 minutes' then 'failed' else i.email_status end,
 'last_email_at',i.last_email_at)
 from public.workspace_members m join public.workspace_invites i on i.workspace_id=m.workspace_id and i.position=2
 where m.user_id=(select auth.uid()) and m.position=1 and i.redeemed_at is null
 and not exists(select 1 from public.workspace_members p where p.workspace_id=m.workspace_id and p.position=2);
$$;
revoke all on function private.partner_invite_status() from public,anon,authenticated;
grant execute on function private.partner_invite_status() to authenticated;
create function public.partner_invite_status() returns jsonb
language sql stable security invoker set search_path='' as $$ select private.partner_invite_status(); $$;
revoke all on function public.partner_invite_status() from public,anon,authenticated;
grant execute on function public.partner_invite_status() to authenticated;
create function public.reserve_partner_invite_email(actor uuid, invite_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare row_inv public.workspace_invites%rowtype; ws uuid; h text;
begin
 if invite_code is null or invite_code !~ '^[A-Z]{2}-[0-9]{4}$' then raise exception 'Invalid code'; end if;
 select workspace_id into ws from public.workspace_members where user_id=actor and position=1;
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
revoke all on function public.reserve_partner_invite_email(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_partner_invite_email(uuid,text) to service_role;
create function public.finish_partner_invite_email(invite_id uuid, expected_hash text, accepted boolean) returns void
language sql security definer set search_path='' as $$
 update public.workspace_invites set email_status=case when accepted then 'accepted' else 'failed' end
 where id=invite_id and code_hash=expected_hash and email_status='sending';
$$;
revoke all on function public.finish_partner_invite_email(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.finish_partner_invite_email(uuid,text,boolean) to service_role;
commit;