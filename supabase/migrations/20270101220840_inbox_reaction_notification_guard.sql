create or replace function private.notify_notice_reaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.reaction is null
     or old.reaction is not distinct from new.reaction
     or old.related_notice_id is not null
     or old.sender_id is null
     or new.recipient_id = old.sender_id then
    return new;
  end if;

  insert into public.workspace_notices (
    workspace_id, recipient_id, sender_id, title, body,
    destination, show_in_app, related_notice_id
  )
  values (
    new.workspace_id, old.sender_id, new.recipient_id,
    'Your inbox message got a reaction',
    format('%s reacted to "%s"', new.reaction, left(new.title, 160)),
    'inbox', true, new.id
  )
  on conflict (related_notice_id) where related_notice_id is not null
  do update set
    sender_id = excluded.sender_id,
    title = excluded.title,
    body = excluded.body,
    destination = excluded.destination,
    show_in_app = true,
    read_at = null,
    created_at = now();

  return new;
end
$function$;

revoke all on function private.notify_notice_reaction() from public, anon, authenticated;
