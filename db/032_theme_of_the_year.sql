-- Theme of the Year fields used by the browser fixture and local schema.
alter table public.workspace_preferences
  add column theme_of_year text check (theme_of_year is null or length(btrim(theme_of_year)) between 1 and 120),
  add column theme_year integer check (theme_year is null or theme_year between 2000 and 2200),
  add constraint workspace_preferences_theme_pair check ((theme_of_year is null) = (theme_year is null));
grant insert on public.workspace_preferences to authenticated;
grant update(theme_of_year,theme_year) on public.workspace_preferences to authenticated;
