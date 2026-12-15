-- STAGED ONLY. Owner-authored export; do not include credentials, partner
-- private information, tokens, invitation hashes, device endpoints or logs.
begin;
create function private.accountability_export(p_actor uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare address text; profile jsonb;
begin
 address:=private.accountability_verified_email(p_actor);
 if address is null then return jsonb_build_object('error','verification_required'); end if;
 select jsonb_build_object('user_id',p.user_id,'display_name',p.display_name,'created_at',p.created_at,'email',address)
 into profile from public.account_profiles p where p.user_id=p_actor;
 if profile is null then return jsonb_build_object('error','unavailable'); end if;
 return jsonb_build_object(
  'exported_at',now(),'schema_version',1,'profile',profile,
  'scope','Your account, memberships and authored records, including ended relationships. Collaborative records and other people’s private data are excluded.',
  'memberships',coalesce((select jsonb_agg(jsonb_build_object('workspace_id',m.workspace_id,'label',w.label,'position',m.position,'archived_at',m.archived_at,'ended_at',w.ended_at)) from public.workspace_members m join public.workspaces w on w.id=m.workspace_id where m.user_id=p_actor),'[]'::jsonb),
  'annual_goals',coalesce((select jsonb_agg(to_jsonb(x)) from public.annual_goals x where x.owner_id=p_actor),'[]'::jsonb),
  'monthly_goals',coalesce((select jsonb_agg(to_jsonb(x)) from public.monthly_goals x where x.owner_id=p_actor),'[]'::jsonb),
  'weekly_priorities',coalesce((select jsonb_agg(to_jsonb(x)) from public.weekly_priorities x where x.owner_id=p_actor),'[]'::jsonb),
  'priority_history',coalesce((select jsonb_agg(to_jsonb(h)) from public.priority_history h join public.weekly_priorities p on p.workspace_id=h.workspace_id and p.id=h.priority_id where p.owner_id=p_actor),'[]'::jsonb),
  'checkins',coalesce((select jsonb_agg(to_jsonb(x)) from public.checkins x where x.owner_id=p_actor),'[]'::jsonb),
  'responses',coalesce((select jsonb_agg(to_jsonb(x)) from public.checkin_responses x where x.author_id=p_actor),'[]'::jsonb),
  'habits',coalesce((select jsonb_agg(to_jsonb(x)) from public.weekly_habits x where x.owner_id=p_actor),'[]'::jsonb),
  'schedule_overrides',coalesce((select jsonb_agg(to_jsonb(x)) from public.schedule_overrides x where x.owner_id=p_actor),'[]'::jsonb),
  'quarter_reviews',coalesce((select jsonb_agg(to_jsonb(x)) from public.quarter_reviews x where x.owner_id=p_actor),'[]'::jsonb),
  'goal_decisions',coalesce((select jsonb_agg(to_jsonb(x)) from public.goal_decisions x where x.owner_id=p_actor),'[]'::jsonb),
  'daily_todos',coalesce((select jsonb_agg(to_jsonb(x)) from public.daily_todos x where x.owner_id=p_actor),'[]'::jsonb),
  'preferences',coalesce((select jsonb_agg(to_jsonb(x)-'whatsapp') from public.workspace_preferences x where x.owner_id=p_actor),'[]'::jsonb),
  'sent_notes',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'workspace_id',x.workspace_id,'title',x.title,'body',x.body,'created_at',x.created_at)) from public.workspace_notices x where x.sender_id=p_actor),'[]'::jsonb),
  'calendar_preferences',(select jsonb_build_object('event_types',event_types,'reminder_minutes',reminder_minutes,'last_sync_at',last_sync_at) from public.google_calendar_links where owner_id=p_actor)
 );
end $$;
revoke all on function private.accountability_export(uuid) from public,anon,authenticated;
grant execute on function private.accountability_export(uuid) to service_role;
create function public.accountability_export(p_actor uuid) returns jsonb
language sql stable security invoker set search_path='' as $$select private.accountability_export(p_actor)$$;
revoke all on function public.accountability_export(uuid) from public,anon,authenticated;
grant execute on function public.accountability_export(uuid) to service_role;

-- Membership changes notify the account hub as well as active workspace clients.
create function private.bump_membership_accounts() returns trigger
language plpgsql security definer set search_path='' as $$
declare w uuid;
begin
 w:=case when tg_op='DELETE' then old.workspace_id else new.workspace_id end;
 insert into public.account_change_signals(owner_id,revision)
 select user_id,1 from public.workspace_members where workspace_id=w order by user_id
 on conflict(owner_id) do update set revision=public.account_change_signals.revision+1;
 return null;
end $$;
revoke all on function private.bump_membership_accounts() from public,anon,authenticated,service_role;
create trigger bw_account_membership_signal after insert or update or delete on public.workspace_members
 for each row execute function private.bump_membership_accounts();
do $$
begin
 if exists(select 1 from pg_catalog.pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='account_change_signals') then
  alter publication supabase_realtime add table public.account_change_signals;
 end if;
end $$;
commit;
