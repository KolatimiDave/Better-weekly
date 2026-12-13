begin;
-- Expose only readiness and own test delivery status, never credential values.
create function private.email_delivery_status() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ready',
    exists(select 1 from vault.secrets where name='better_weekly_email_key') and
    exists(select 1 from vault.secrets where name='better_weekly_email_from'),
    'test_status',(
      select case when d.sent_at is not null then 'accepted'
        when d.attempts>=5 and (d.claim_at is null or d.claim_at<now()-interval '3 minutes') then 'failed'
        else 'pending' end
      from private.delivery_jobs d join public.workspace_notices n on n.id=d.notice_id
      where n.recipient_id=(select auth.uid()) and n.title='Better Weekly test email' and d.channel='email'
      order by n.created_at desc limit 1))
  where exists(select 1 from public.workspace_members where user_id=(select auth.uid()));
$$;
revoke all on function private.email_delivery_status() from public,anon,authenticated;
grant execute on function private.email_delivery_status() to authenticated;
create function public.email_delivery_status() returns jsonb
language sql stable security invoker set search_path='' as $$ select private.email_delivery_status(); $$;
revoke all on function public.email_delivery_status() from public,anon,authenticated;
grant execute on function public.email_delivery_status() to authenticated;

-- Self-test only. Recipient is resolved from Auth, never supplied by a browser.
create function private.test_email_delivery() returns void
language plpgsql security definer set search_path='' as $$
declare member public.workspace_members%rowtype; notice uuid; address text;
begin
  select * into member from public.workspace_members where user_id=(select auth.uid());
  if not found then raise exception 'Workspace membership required'; end if;
  if coalesce((private.email_delivery_status()->>'ready')::boolean,false) is not true then
    raise exception 'Email delivery is not configured';
  end if;
  select email into address from auth.users where id=member.user_id;
  if address is null or btrim(address)='' then raise exception 'Account email unavailable'; end if;
  perform pg_catalog.pg_advisory_xact_lock(hashtext('better-weekly-email-test:'||member.user_id::text));
  if exists(select 1 from public.workspace_notices where recipient_id=member.user_id
    and title='Better Weekly test email' and created_at>now()-interval '1 minute')
    or (select count(*) from public.workspace_notices where recipient_id=member.user_id
      and title='Better Weekly test email' and created_at>now()-interval '24 hours')>=5 then
    raise exception 'Test email limit reached';
  end if;
  insert into public.workspace_notices(workspace_id,recipient_id,title,body,destination,show_in_app)
    values(member.workspace_id,member.user_id,'Better Weekly test email',
      'Your Better Weekly email reminder connection is working. You can select email in your reminder preferences.','settings',false)
    returning id into notice;
  insert into private.delivery_jobs(notice_id,channel,email) values(notice,'email',address);
end $$;
revoke all on function private.test_email_delivery() from public,anon,authenticated;
grant execute on function private.test_email_delivery() to authenticated;
create function public.test_email_delivery() returns void
language sql security invoker set search_path='' as $$ select private.test_email_delivery(); $$;
revoke all on function public.test_email_delivery() from public,anon,authenticated;
grant execute on function public.test_email_delivery() to authenticated;
commit;