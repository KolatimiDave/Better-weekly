begin;
-- Published check-ins must always be shared. The constraint deliberately
-- fails if any legacy private check-ins exist rather than exposing them silently.
alter table public.checkins add constraint published_checkins_shared check (shared is true);
-- Published quarter reviews are visible to both members, still editable only by owner.
drop policy owner_read_quarter_review on public.quarter_reviews;
create policy partner_read on public.quarter_reviews for select to authenticated
using (workspace_id in (select workspace_id from public.workspace_members));
commit;