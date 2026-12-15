-- STAGED ONLY: release with the workspace-aware frontend and workers.
begin;
-- A device is registered once per account. Its original workspace is a legacy
-- anchor; deliveries use the recipient account, not that anchor.
create or replace function private.enqueue_delivery(notice uuid, push boolean, email boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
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


create function private.test_email_delivery_v2(p_workspace uuid) returns void
language plpgsql security definer set search_path='' as $$
declare member public.workspace_members%rowtype; notice uuid; address text;
begin
  select * into member from private.resolve_workspace(p_workspace);
  if member.workspace_id is null then raise exception 'Workspace membership required'; end if;
  if coalesce((private.email_delivery_status()->>'ready')::boolean,false) is not true then
    raise exception 'Email delivery is not configured';
  end if;
  select email into address from auth.users where id=member.user_id and email_confirmed_at is not null;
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

revoke all on function private.test_email_delivery_v2(uuid) from public,anon,authenticated;
grant execute on function private.test_email_delivery_v2(uuid) to authenticated;
create function public.test_email_delivery_v2(p_workspace uuid) returns void
language sql security invoker set search_path='' as $$select private.test_email_delivery_v2(p_workspace)$$;
revoke all on function public.test_email_delivery_v2(uuid) from public,anon,authenticated;
grant execute on function public.test_email_delivery_v2(uuid) to authenticated;
create or replace function private.test_email_delivery() returns void
language sql security definer set search_path='' as $$select private.test_email_delivery_v2(null)$$;
commit;
