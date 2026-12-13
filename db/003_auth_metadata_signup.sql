begin;

create or replace function private.redeem_workspace_invite()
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
  if tg_op = 'UPDATE' then
    if old.raw_app_meta_data ->> 'better_weekly_invite_id' = invite_id::text then
      return new;
    end if;
  end if;
  display_name := btrim(coalesce(
    new.raw_app_meta_data ->> 'better_weekly_display_name',
    new.raw_user_meta_data ->> 'display_name'
  ));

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

create trigger on_auth_user_metadata_redeem_workspace_invite
after update of raw_app_meta_data on auth.users
for each row execute function private.redeem_workspace_invite();

commit;
