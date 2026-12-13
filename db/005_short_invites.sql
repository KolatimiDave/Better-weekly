begin;

alter table public.workspace_invites
  add column attempt_count smallint not null default 0 check (attempt_count between 0 and 5),
  add column attempt_window_at timestamptz;

grant update (attempt_count, attempt_window_at) on public.workspace_invites to service_role;

-- The update locks the matching invite and counts guesses before returning a match.
create function public.check_workspace_invite(candidate_email text, candidate_hash text)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  with attempt as (
    update public.workspace_invites as invite
    set attempt_count = case
          when attempt_window_at > statement_timestamp() - interval '1 hour'
          then attempt_count + 1 else 1 end,
        attempt_window_at = case
          when attempt_window_at > statement_timestamp() - interval '1 hour'
          then attempt_window_at else statement_timestamp() end
    where invite.email = candidate_email
      and redeemed_at is null and expires_at > statement_timestamp()
      and (attempt_window_at is null
        or attempt_window_at <= statement_timestamp() - interval '1 hour'
        or attempt_count < 5)
    returning invite.id, invite.code_hash
  )
  select id from attempt where code_hash = candidate_hash;
$$;

revoke all on function public.check_workspace_invite(text, text) from public, anon, authenticated;
grant execute on function public.check_workspace_invite(text, text) to service_role;

commit;
