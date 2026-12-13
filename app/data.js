import { createClient } from '@supabase/supabase-js';
import { moveWeek } from './week.js';

const config = import.meta.env;
export const supabase = config.VITE_SUPABASE_URL && config.VITE_SUPABASE_PUBLISHABLE_KEY
  ? createClient(config.VITE_SUPABASE_URL, config.VITE_SUPABASE_PUBLISHABLE_KEY)
  : null;

function requireData(response) {
  if (response.error) throw response.error;
  return response.data;
}

export async function loadWeek(client, userId, start) {
  const membership = requireData(await client.from('workspace_members')
    .select('workspace_id, display_name').eq('user_id', userId).maybeSingle());
  if (!membership) return null;
  const workspace = membership.workspace_id;
  const records = table => client.from(table).select('*').eq('workspace_id', workspace);
  const [annual, monthly, priorities, checkins, todos] = (await Promise.all([
    records('annual_goals').order('year', { ascending: false }).order('title'),
    records('monthly_goals').order('month', { ascending: false }).order('title'),
    records('weekly_priorities').gte('week_start', moveWeek(start, -3)).lte('week_start', start).order('slot'),
    records('checkins').eq('week_start', start),
    loadTodos(client, workspace, userId).then(data => ({ data }), () => ({ data: null })),
  ])).map(requireData);
  const responses = checkins.length ? requireData(await records('checkin_responses')
    .in('checkin_id', checkins.map(item => item.id)).order('created_at')) : [];
  return { membership, annual, monthly, priorities, checkins, responses, todos };
}

async function loadTodos(client, workspace, owner) {
  const items = [];
  const pageSize = 250;
  let cursor = null;
  for (;;) {
    let query = client.from('daily_todos').select('id, title, completed_at, created_at')
      .eq('workspace_id', workspace).eq('owner_id', owner).order('id').limit(pageSize);
    if (cursor) query = query.gt('id', cursor);
    const page = requireData(await query);
    items.push(...page);
    if (page.length < pageSize) return items;
    cursor = page.at(-1).id;
  }
}

export async function removeTodo(client, id) {
  return requireData(await client.from('daily_todos').delete().eq('id', id).select('id').single());
}

export async function saveRecord(client, table, values, id) {
  const query = id
    ? client.from(table).update(values).eq('id', id)
    : client.from(table).insert(values);
  return requireData(await query.select('id').single());
}

export async function redeemInvite(client, signup) {
  const { data, error } = await client.functions.invoke('redeem-invite', { body: signup });
  if (data?.created) return;
  const response = await error?.context?.json?.().catch(() => null);
  throw Object.assign(new Error('Invite signup failed'), { code: response?.code });
}
