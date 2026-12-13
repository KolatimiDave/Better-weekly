begin;

alter table public.workspace_notices add column request_id uuid references public.priority_links(id);

create function private.priority_link_action(action text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor public.workspace_members%rowtype;
  partner public.workspace_members%rowtype;
  source public.weekly_priorities%rowtype;
  target public.weekly_priorities%rowtype;
  request public.priority_links%rowtype;
  request_key uuid;
begin
  select * into actor from public.workspace_members where user_id=auth.uid();
  if not found then raise exception 'Workspace membership required'; end if;
  if action='flag_link' then
    select * into partner from public.workspace_members where workspace_id=actor.workspace_id and user_id<>actor.user_id;
    if partner.user_id is null then raise exception 'Your partner must join first'; end if;
    select * into source from public.weekly_priorities where workspace_id=actor.workspace_id and id=(payload->>'id')::uuid;
    select * into target from public.weekly_priorities where workspace_id=actor.workspace_id and id=(payload->>'target')::uuid;
    if source.id is null or target.id is null or source.id=target.id then raise exception 'Choose a different priority'; end if;
    perform pg_advisory_xact_lock(hashtextextended(least(source.id,target.id)::text||greatest(source.id,target.id)::text,0));
    if exists(select 1 from public.priority_links where (source_id,target_id) in ((source.id,target.id),(target.id,source.id))
      and status<>'declined') then raise exception 'A link already exists for these priorities'; end if;
    insert into public.priority_links(workspace_id,owner_id,source_id,target_id)
      values(actor.workspace_id,actor.user_id,source.id,target.id)
      on conflict(source_id,target_id) do update set status='pending',owner_id=excluded.owner_id
      returning id into request_key;
    insert into public.workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination,request_id)
      values(actor.workspace_id,partner.user_id,actor.user_id,'Confirm a suggested priority link',
        source.title||' · '||target.title,'priority/'||source.id,request_key);
  elsif action in ('confirm_link','decline_link') then
    select * into request from public.priority_links where id=(payload->>'id')::uuid and workspace_id=actor.workspace_id
      and status='pending' and owner_id<>actor.user_id for update;
    if not found then raise exception 'Link request unavailable'; end if;
    update public.priority_links set status=case when action='confirm_link' then 'confirmed' else 'declined' end
      where id=request.id;
    update public.workspace_notices set show_in_app=false,read_at=now()
      where recipient_id=actor.user_id and request_id=request.id;
  else raise exception 'Unsupported priority link action';
  end if;
  return '{}'::jsonb;
end
$$;
revoke all on function private.priority_link_action(text,jsonb) from public,anon,authenticated;
grant execute on function private.priority_link_action(text,jsonb) to authenticated;

create or replace function public.workspace_action(action text,payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select case when action in ('flag_link','confirm_link','decline_link') then private.priority_link_action(action,payload)
    else private.workspace_action(action,payload) end;
$$;

commit;
