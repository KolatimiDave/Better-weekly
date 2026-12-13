begin;

create extension if not exists pg_cron;

create function public.reminder_delivery_config() returns jsonb
language sql security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(replace(name,'better_weekly_',''),decrypted_secret),'{}'::jsonb)
  from vault.decrypted_secrets where name in ('better_weekly_runner','better_weekly_vapid_public',
    'better_weekly_vapid_private','better_weekly_email_key','better_weekly_email_from');
$$;
revoke all on function public.reminder_delivery_config() from public,anon,authenticated;
grant execute on function public.reminder_delivery_config() to service_role;

create function public.push_application_key() returns text
language sql security definer set search_path='' as $$
  select decrypted_secret from vault.decrypted_secrets where name='better_weekly_vapid_public' and auth.uid() is not null;
$$;
revoke all on function public.push_application_key() from public,anon,authenticated;
grant execute on function public.push_application_key() to authenticated;

select cron.schedule('better-weekly-reminders','* * * * *','select private.plan_reminders(now())');

commit;
