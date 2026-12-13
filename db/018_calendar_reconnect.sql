begin;
-- Retain only the dedicated calendar ID and settings when disconnected.
alter table public.google_calendar_links alter column refresh_cipher drop not null;
commit;