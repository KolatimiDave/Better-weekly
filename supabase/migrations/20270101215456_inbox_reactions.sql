alter table public.workspace_notices
  add column reaction text
  constraint workspace_notices_reaction_check
  check (reaction is null or reaction in ('❤️', '👍', '😂', '🎉', '🙏', '👀'));

grant select (reaction), update (reaction)
  on table public.workspace_notices to authenticated;
