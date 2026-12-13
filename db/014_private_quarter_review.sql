begin;

-- Personal quarterly reflection is private, as in the approved prototype.
-- Goal decisions and shared-activity proposals remain visible to both members.
drop policy partner_read on public.quarter_reviews;
create policy owner_read_quarter_review on public.quarter_reviews for select to authenticated
  using (owner_id=(select auth.uid()) and workspace_id in(select workspace_id from public.workspace_members));

commit;
