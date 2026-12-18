grant insert (due_date,due_time,priority,list_name,notes,steps,my_day,repeat_rule), update (due_date,due_time,priority,list_name,notes,steps,my_day,repeat_rule) on public.daily_todos to authenticated;
alter function private.repeat_personal_todo() security definer;
revoke execute on function private.repeat_personal_todo() from public,anon,authenticated;
