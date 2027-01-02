begin;

select cron.unschedule(jobid)
from cron.job
where jobname = 'better-weekly-theme-notifications';

drop function if exists private.plan_theme_notifications(timestamptz);
drop table if exists public.theme_of_year;

commit;