import { createClient } from '@supabase/supabase-js';
import { moveDays, moveWeek, quarterStart } from './week.js';

const config = import.meta.env;
export const supabase = config.VITE_SUPABASE_URL && config.VITE_SUPABASE_PUBLISHABLE_KEY
  ? createClient(config.VITE_SUPABASE_URL, config.VITE_SUPABASE_PUBLISHABLE_KEY)
  : null;

export const authStorageKey = supabase ? 'sb-' +
  new URL(config.VITE_SUPABASE_URL).hostname.split('.')[0] + '-auth-token' : null;

function requireData(response) {
  if (response.error) throw Object.assign(new Error(response.error.message),response.error,{status:response.status??response.error.status});
  return response.data;
}

async function attachThemeOfYear(client, snapshot, userId, workspaceId) {
  if (!snapshot || !workspaceId) return snapshot;
  const { data, error } = await client.from('theme_of_year')
    .select('id, workspace_id, owner_id, phrase')
    .eq('workspace_id', workspaceId).eq('owner_id', userId).maybeSingle();
  if (error) throw error;
  snapshot.themeOfYear = data;
  return snapshot;
}

export async function loadWeek(client, userId, start, priorityId, reviewPeriod = null, workspaceId = null, wrapped=false) {
  if(workspaceId){
    const snapshot=requireData(await client.rpc('workspace_snapshot_v2',{p_workspace:workspaceId,p_week:start,p_priority:priorityId??null,p_quarter:reviewPeriod??null,p_full_quarter:Boolean(reviewPeriod)}));
    if(snapshot?.membership?.workspace_id!==workspaceId)throw Object.assign(new Error('Workspace unavailable'),{code:'42501'});
    if(wrapped){const recap=requireData(await client.rpc('workspace_wrapped',{p_workspace:workspaceId,p_quarter:reviewPeriod??quarterStart(start)}));snapshot.wrappedSummary=recap;}
    return attachThemeOfYear(client, snapshot, userId, workspaceId);
  }
  const snapshot=await client.rpc('workspace_snapshot',{p_week:start,p_priority:priorityId??null,p_quarter:reviewPeriod??null,p_full_quarter:Boolean(reviewPeriod)});
  if(!snapshot.error)return attachThemeOfYear(client, snapshot.data, userId, snapshot.data?.membership?.workspace_id);
  if(!['PGRST202','42883'].includes(snapshot.error.code))throw snapshot.error;
  // Compatibility during rollout only; authorization failures never fall back.
  const quarterView=Boolean(reviewPeriod);
  reviewPeriod ??= quarterStart(start);
  const membership = requireData(await client.from('workspace_members')
    .select('workspace_id, display_name').eq('user_id', userId).maybeSingle());
  if (!membership) return null;
  const workspace = membership.workspace_id;
  const records = table => client.from(table).select('*').eq('workspace_id', workspace);
  const primary = Promise.all([
    records('annual_goals').order('year', { ascending: false }).order('title'),
    records('monthly_goals').order('month', { ascending: false }).order('title'),
    records('weekly_priorities').gte('week_start', moveWeek(start, -3)).lte('week_start', start).order('slot'),
    records('checkins').eq('week_start', start),
    loadTodos(client, workspace, userId).then(data => ({ data }), () => ({ data: null })),
  ]).then(rows=>rows.map(requireData));
  const secondary = Promise.all([
    workspaceAction(client, 'partner'),
    records('weekly_habits').eq('week_start', start).then(requireData),
    records('schedule_overrides').eq('week_start', start).then(requireData),
    records('shared_plans').gte('period', [moveWeek(start, -3), reviewPeriod].sort()[0])
      .lte('period', [start,quarterStart(moveDays(reviewPeriod,100))].sort().at(-1)).then(requireData),
    records('quarter_reviews').eq('period', reviewPeriod).then(requireData),
    records('workspace_preferences').maybeSingle().then(requireData),
    records('workspace_notices').eq('show_in_app',true).order('created_at', { ascending: false }).limit(100).then(requireData),
    records('priority_links').then(requireData),
    priorityId ? records('weekly_priorities').eq('id', priorityId).maybeSingle().then(requireData) : null,
    priorityId ? records('priority_history').eq('priority_id', priorityId).order('recorded_at', { ascending: false }).then(requireData) : [],
    records('goal_decisions').eq('period',reviewPeriod).order('created_at',{ascending:false}).then(requireData),
    records('workspace_events').gte('period',reviewPeriod).lte('period',start).order('happened_at',{ascending:false}).limit(400).then(requireData),
    quarterView ? records('weekly_priorities').gte('week_start',reviewPeriod).lte('week_start',moveDays(quarterStart(moveDays(reviewPeriod,100)),-1)).order('week_start',{ascending:false}).then(requireData) : null,
  ]);
  const [[annual, monthly, priorities, checkins, todos], extra] = await Promise.all([primary,secondary]);
  const responses = checkins.length ? requireData(await records('checkin_responses')
    .in('checkin_id', checkins.map(item => item.id)).order('created_at')) : [];
  const [partner, habits, schedule, plans, reviews, preferences, notices, links, detail, history, decisions, eventRows, quarterPriorities] = extra;
  const result = { membership, annual, monthly, priorities, checkins, responses, todos, partner, habits, schedule,
    plans, reviews, preferences, notices, links, detail, history, decisions, eventRows, quarterPriorities };
  return attachThemeOfYear(client, result, userId, workspace);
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

export async function saveRecord(client, table, values, id, workspaceId = null) {
  if(workspaceId&&table!=='daily_todos'&&!id&&values.workspace_id!==workspaceId)throw new Error('Workspace mismatch');
  let query = id
    ? client.from(table).update(values).eq('id', id)
    : client.from(table).insert(values);
  if(id&&workspaceId&&table!=='daily_todos')query=query.eq('workspace_id',workspaceId);
  return requireData(await query.select('id').single());
}

export async function redeemInvite(client, signup) {
  const { data, error } = await client.functions.invoke('redeem-invite', { body: signup });
  if (data?.created) return;
  const response = await error?.context?.json?.().catch(() => null);
  throw Object.assign(new Error('Invite signup failed'), { code: response?.code });
}

export async function workspaceAction(client, action, payload = {},workspaceId=null) {
  return requireData(await client.rpc('workspace_action', { action, payload:workspaceId?{...payload,workspace_id:workspaceId}:payload }));
}

export async function commitGoalDecision(client, values) {
  return requireData(await client.rpc('commit_goal_decision',values));
}

export async function loadPersonal(client){return requireData(await client.rpc('personal_snapshot'));}
export async function accountabilityAction(client,action,payload={}){
 const {data,error}=await client.functions.invoke('accountability',{body:{...payload,action}});
 if(error){const result=await error.context?.json?.().catch(()=>null);throw Object.assign(new Error('Accountability request failed'),{code:error.name==='FunctionsFetchError'?'NETWORK_ERROR':result?.error??'service_unavailable',status:error.context?.status});}
 if(data?.error)throw Object.assign(new Error('Accountability request failed'),{code:data.error});
 return data;
}
