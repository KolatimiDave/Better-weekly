create or replace function private.reject_future_habit_ticks()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare allowed_days integer;
begin
  allowed_days := greatest(0,least(7,(now() at time zone 'Africa/Lagos')::date-new.week_start+1));
  if (new.ticks::integer & ~((1 << allowed_days)-1)) <> 0 then
    raise exception using errcode='23514',message='You can only tick today or past days.';
  end if;
  return new;
end;
$$;
revoke all on function private.reject_future_habit_ticks() from public;
create trigger bw_reject_future_habit_ticks before insert or update of ticks,week_start on public.weekly_habits
for each row execute function private.reject_future_habit_ticks();
