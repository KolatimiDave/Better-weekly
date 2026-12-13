const prefix = 'better-weekly-offline:';
export const activeOfflineKey = prefix + 'active';

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; }
  catch { return fallback; }
}
function write(key,value) {
  localStorage.setItem(prefix + key,JSON.stringify(value));
}

export const offlineUser = () => read('active',null);
function editsIn(bucket,user) {
  try {
    const group = bucket + ':' + user + ':';
    return Object.keys(localStorage).filter(key=>key.startsWith(prefix+group))
      .map(key=>read(key.slice(prefix.length),null)).filter(Boolean)
      .sort((a,b)=>a.editedAt.localeCompare(b.editedAt) || a.id.localeCompare(b.id));
  } catch { return []; }
}
export const queuedEdits = user => editsIn('queue',user);
export const failedEdits = user => editsIn('failed',user);
export const clearFailedEdit = (user,id) => localStorage.removeItem(prefix+'failed:'+user+':'+id);
const weekKey = (id, week) => 'week:' + id + ':' + week;

export function rememberWorkspace(user,week,data) {
  try {
    const previous = offlineUser();
    if (previous && previous.id !== user.id) clearWorkspace(previous.id);
    write('active',{id:user.id});
    write(weekKey(user.id,week),data);
  } catch {}
}

export function clearWorkspace(id) {
  if (!id) return;
  try {
    for (const item of Object.keys(localStorage)) {
      if (item.startsWith(prefix + 'week:' + id + ':') || item.startsWith(prefix + 'queue:' + id + ':') || item.startsWith(prefix + 'failed:' + id + ':')) localStorage.removeItem(item);
    }
    if (offlineUser()?.id === id) localStorage.removeItem(activeOfflineKey);
  } catch {}
}

export function cachedWorkspace(id,week,priorityId) {
  const stored = read(weekKey(id,week),null);
  if (!stored) return null;
  if (priorityId && priorityId !== stored.detail?.id) {
    stored.detail = stored.priorities.find(row => row.id === priorityId) ?? null;
    stored.history = [];
  }
  return projectEdits(stored,queuedEdits(id));
}

export function projectEdits(data,edits) {
  if (!data) return data;
  for (const edit of edits) {
    if (edit.action === 'priority') {
      for (const item of data.priorities) if (item.id === edit.target) Object.assign(item,edit.values);
      if (data.detail?.id === edit.target) Object.assign(data.detail,edit.values);
      continue;
    }
    if (edit.action === 'todo-add' && data.todos && !data.todos.some(item => item.id === edit.target)) {
      data.todos.push({id:edit.target,title:edit.values.title,created_at:edit.editedAt,completed_at:null});
      continue;
    }
    const item = data.todos?.find(row => row.id === edit.target);
    if (item) Object.assign(item,edit.values);
  }
  return data;
}

export function queueEdit(user,action,target,values) {
  const edit = { id:crypto.randomUUID(), action, target:target || crypto.randomUUID(), values,
    editedAt:new Date(Math.max(Date.now(),Date.parse(queuedEdits(user).at(-1)?.editedAt ?? '1970-01-01')+1)).toISOString() };
  write('queue:' + user + ':' + edit.id,edit);
  return edit;
}

export async function flushEdits(client,user) {
  let rejected = 0;
  for (const edit of queuedEdits(user)) {
    const { data, error } = await client.rpc('sync_workspace_edit',{mutation:edit});
    if (error && !['23503','23514','22007','22P02'].includes(error.code)) throw error;
    if (!data) {
      write('failed:' + user + ':' + edit.id,edit);
      rejected++;
    }
    localStorage.removeItem(prefix+'queue:'+user+':'+edit.id);
  }
  return rejected;
}

export async function restoreVersion(client,target,version) {
  const { data,error } = await client.rpc('sync_workspace_edit',{ mutation:{
    id:crypto.randomUUID(),action:'restore',target,values:{version},editedAt:new Date().toISOString(),
  }});
  if (error || !data) throw error ?? new Error('Version unavailable');
}
