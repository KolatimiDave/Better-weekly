begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  position smallint not null check (position in (1, 2)),
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 254),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  unique (workspace_id, position)
);

alter table public.workspace_invites enable row level security;
revoke all on public.workspace_invites from public, anon, authenticated, service_role;
grant select on public.workspace_invites to service_role;

-- Only Auth admin can supply this app metadata. Public Auth signup cannot use it.
create function private.redeem_workspace_invite()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  invite_id uuid;
  invitation public.workspace_invites%rowtype;
  display_name text;
begin
  if not (coalesce(new.raw_app_meta_data, '{}'::jsonb) ? 'better_weekly_invite_id') then
    return new;
  end if;

  invite_id := (new.raw_app_meta_data ->> 'better_weekly_invite_id')::uuid;
  display_name := btrim(new.raw_user_meta_data ->> 'display_name');

  update public.workspace_invites
  set redeemed_at = now()
  where id = invite_id and redeemed_at is null and expires_at > now()
    and email = lower(btrim(new.email))
  returning * into invitation;

  if not found then
    raise exception 'Better Weekly invitation is unavailable';
  end if;

  insert into public.workspace_members (workspace_id, user_id, position, display_name)
  values (invitation.workspace_id, new.id, invitation.position, display_name);

  return new;
end;
$$;

revoke all on function private.redeem_workspace_invite() from public, anon, authenticated;
create trigger on_auth_user_created_redeem_workspace_invite
after insert on auth.users for each row execute function private.redeem_workspace_invite();

commit;
