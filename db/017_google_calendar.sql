begin;
-- Only the backend service role may access OAuth state and encrypted tokens.
create table public.google_calendar_links (
  owner_id uuid primary key,
  workspace_id uuid not null,
  calendar_id text,
  refresh_cipher text not null,
  event_types text[] not null default array['wednesday','friday','sunday','activities','quarter'],
  reminder_minutes integer not null default 10 check(reminder_minutes between 0 and 1440),
  last_sync_at timestamptz,
  next_sync_at timestamptz not null default now(),
  sync_error text,
  lease_id uuid,
  lease_until timestamptz,
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id) on delete cascade,
  check(event_types <@ array['wednesday','friday','sunday','activities','quarter']::text[])
);
create table public.google_calendar_oauth_states (
  digest text primary key check(length(digest)=64),
  owner_id uuid not null,
  workspace_id uuid not null,
  verifier text not null,
  expires_at timestamptz not null,
  foreign key(workspace_id,owner_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
alter table public.google_calendar_links enable row level security;
alter table public.google_calendar_oauth_states enable row level security;
revoke all on public.google_calendar_links,public.google_calendar_oauth_states from public,anon,authenticated;
grant select,insert,update,delete on public.google_calendar_links,public.google_calendar_oauth_states to service_role;
commit;