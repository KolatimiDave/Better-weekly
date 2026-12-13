begin;
-- Quarterly planning retired. Do not silently delete any historical data.
-- Validated constraint prevents new quarterly plans, including from stale clients.
alter table public.shared_plans add constraint bw_weekly_activities_only check (timeline='weekly');
commit;