begin;

-- Hosted-only configuration. No secret value is committed or returned.
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists(select 1 from vault.secrets where name='better_weekly_runner') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'better_weekly_runner');
  end if;
end $$;

-- The worker generates its own VAPID key pair inside the Edge runtime. Store it once.
create function public.initialize_push_keys(public_key text, private_key text) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if public_key !~ '^[A-Za-z0-9_-]{87}$' or private_key !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Invalid push key';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(15984273);
  if not exists(select 1 from vault.secrets where name='better_weekly_vapid_public') then
    perform vault.create_secret(public_key,'better_weekly_vapid_public');
    perform vault.create_secret(private_key,'better_weekly_vapid_private');
  end if;
end $$;
-- Service role cannot read the Vault directly; a narrow, restricted definer is required.
alter function public.initialize_push_keys(text,text) security definer;
revoke all on function public.initialize_push_keys(text,text) from public,anon,authenticated;
grant execute on function public.initialize_push_keys(text,text) to service_role;

-- Only a signed-in workspace member can obtain the public VAPID key.
create function private.push_application_key() returns text
language sql security definer set search_path='' as $$
  select decrypted_secret from vault.decrypted_secrets
  where name='better_weekly_vapid_public' and exists
    (select 1 from public.workspace_members where user_id=(select auth.uid()));
$$;
revoke all on function private.push_application_key() from public,anon,authenticated;
grant execute on function private.push_application_key() to authenticated;
create or replace function public.push_application_key() returns text
language sql security invoker set search_path='' as $$
  select private.push_application_key();
$$;

-- Leave pending email jobs untouched while email is disabled.
create or replace function private.claim_delivery_jobs() returns jsonb
language sql security definer set search_path='' as $$
  with selected as (
    select d.id from private.delivery_jobs d where d.sent_at is null and d.next_at<=now()
      and d.attempts<5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes')
      and (d.channel='push' or (
        exists(select 1 from vault.secrets where name='better_weekly_email_key') and
        exists(select 1 from vault.secrets where name='better_weekly_email_from')))
    order by d.next_at limit 25 for update skip locked
  ), claim as (
    update private.delivery_jobs d set claim_at=now(),attempts=d.attempts+1
    where d.id in (select id from selected) returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'channel',c.channel,'device',c.device_id,'email',c.email,
    'title',n.title,'body',n.body,'destination',n.destination,'subscription',s.subscription)), '[]'::jsonb)
  from claim c join public.workspace_notices n on n.id=c.notice_id
  left join public.push_devices s on s.id=c.device_id;
$$;

-- A test notification is only for the signed-in member's own registered device.
create function private.test_phone_push(device_endpoint text) returns void
language plpgsql security definer set search_path='' as $$
declare device public.push_devices%rowtype; notice uuid;
begin
  select * into device from public.push_devices where owner_id=(select auth.uid()) and endpoint=device_endpoint;
  if not found then raise exception 'Enable phone push first'; end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtext(device.owner_id::text));
  if exists(select 1 from public.workspace_notices where recipient_id=device.owner_id
    and title='Better Weekly test notification' and created_at>now()-interval '1 minute') then
    raise exception 'Wait a minute before sending another test';
  end if;
  insert into public.workspace_notices(workspace_id,recipient_id,title,body,destination,show_in_app)
    values(device.workspace_id,device.owner_id,'Better Weekly test notification','Your phone is connected to Better Weekly.','week',false)
    returning id into notice;
  insert into private.delivery_jobs(notice_id,channel,device_id) values(notice,'push',device.id);
end $$;
revoke all on function private.test_phone_push(text) from public,anon,authenticated;
grant execute on function private.test_phone_push(text) to authenticated;
create function public.test_phone_push(device_endpoint text) returns void
language sql security invoker set search_path='' as $$ select private.test_phone_push(device_endpoint); $$;
revoke all on function public.test_phone_push(text) from public,anon,authenticated;
grant execute on function public.test_phone_push(text) to authenticated;

-- The dedicated runner token is never passed to the browser or stored in source.
revoke all on net.http_request_queue from public,anon,authenticated;
revoke all on net._http_response from public,anon,authenticated;

commit;
