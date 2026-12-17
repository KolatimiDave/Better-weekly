-- Extend existing own-account status without exposing job payloads or credentials.
create or replace function private.email_delivery_status() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('ready',
 exists(select 1 from vault.secrets where name='better_weekly_email_key') and
 exists(select 1 from vault.secrets where name='better_weekly_email_from'),
 'test_status',t.status,'test_at',t.created_at)
 from (select auth.uid() as id) a
 left join lateral (
 select n.created_at,case when d.sent_at is not null then 'accepted'
 when d.attempts>=5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes') then 'failed'
 else 'pending' end status
 from private.delivery_jobs d join public.workspace_notices n on n.id=d.notice_id
 where n.recipient_id=a.id and n.title='Better Weekly test email' and d.channel='email'
 order by n.created_at desc limit 1) t on true
 where exists(select 1 from public.workspace_members where user_id=a.id);
$$;
create function private.push_test_status(device_endpoint text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('test_status',t.status,'test_at',t.created_at)
 from public.push_devices p
 left join lateral (
 select n.created_at,case when d.sent_at is not null then 'accepted'
 when d.attempts>=5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes') then 'failed'
 else 'pending' end status
 from private.delivery_jobs d join public.workspace_notices n on n.id=d.notice_id
 where d.device_id=p.id and d.channel='push' and n.recipient_id=p.owner_id
 and n.title='Better Weekly test notification'
 order by n.created_at desc limit 1) t on true
 where p.owner_id=(select auth.uid()) and p.endpoint=device_endpoint;
$$;
create function public.push_test_status(device_endpoint text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.push_test_status(device_endpoint);
$$;
revoke all on function private.push_test_status(text) from public,anon,authenticated;
revoke all on function public.push_test_status(text) from public,anon,authenticated;
grant execute on function private.push_test_status(text) to authenticated;
grant execute on function public.push_test_status(text) to authenticated;
