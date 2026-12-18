import {connectionTimeout} from './connection.js';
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
const belongs=(edit,workspace)=>edit.action.startsWith('todo-')||edit.workspace_id===workspace;
export const queuedEdits = (user,workspace=undefined) => editsIn('queue',user).filter(e=>workspace===undefined||belongs(e,workspace));
export const failedEdits = (user,workspace=undefined) => editsIn('failed',user).filter(e=>workspace===undefined||belongs(e,workspace));
export const clearFailedEdit = (user,id) => localStorage.removeItem(prefix+'failed:'+user+':'+id);
const weekKey = (id, week,workspace) => 'week:' + id + ':' + (workspace?workspace+':':'') + week;

export function rememberWorkspace(user,week,data,workspace=null) {
  if(workspace&&data?.membership?.workspace_id!==workspace)return;
  try {
    const previous = offlineUser();
    if (previous && previous.id !== user.id) clearWorkspace(previous.id);
    write('active',{id:user.id});
    write(weekKey(user.id,week,workspace),data);
  } catch {}
}

export function clearWorkspace(id) {
  if (!id) return;
  try {
    for (const item of Object.keys(localStorage)) {
      if (item.startsWith(prefix + 'week:' + id + ':') || item.startsWith(prefix + 'queue:' + id + ':') || item.startsWith(prefix + 'failed:' + id + ':')) localStorage.removeItem(item);
    }
    localStorage.removeItem(prefix+'personal:'+id);
    localStorage.removeItem('better-weekly-directory:'+id);
    if (offlineUser()?.id === id) localStorage.removeItem(activeOfflineKey);
  } catch {}
}

export function cachedWorkspace(id,week,priorityId,workspace=null) {
  let stored = read(weekKey(id,week,workspace),null);
  if(!stored&&workspace){const legacy=read(weekKey(id,week),null);if(legacy?.membership?.workspace_id===workspace)stored=legacy;}
  if(workspace&&stored?.membership?.workspace_id!==workspace)return null;
  if (!stored) return null;
  if (priorityId && priorityId !== stored.detail?.id) {
    stored.detail = stored.priorities.find(row => row.id === priorityId) ?? null;
    stored.history = [];
  }
  return projectEdits(stored,queuedEdits(id,workspace??undefined));
}

export function projectEdits(data,edits) {
  if (!data) return data;
  for (const edit of edits) {
    if (edit.action === 'priority') {
      for (const item of data.priorities??[]) if (item.id === edit.target) Object.assign(item,edit.values);
      if (data.detail?.id === edit.target) Object.assign(data.detail,edit.values);
      continue;
    }
    if (edit.action === 'todo-add' && data.todos && !data.todos.some(item => item.id === edit.target)) {
      data.todos.push({...edit.values,id:edit.target,created_at:edit.editedAt,completed_at:null});
      continue;
    }
    const item = data.todos?.find(row => row.id === edit.target);
    if (item) Object.assign(item,edit.values);
  }
  return data;
}

export function queueEdit(user,action,target,values,workspace=null) {
  const edit = { id:crypto.randomUUID(), action, target:target || crypto.randomUUID(), values,
    editedAt:new Date(Math.max(Date.now(),Date.parse(queuedEdits(user).at(-1)?.editedAt ?? '1970-01-01')+1)).toISOString() };
  if(workspace&&!action.startsWith('todo-'))edit.workspace_id=workspace;
  write('queue:' + user + ':' + edit.id,edit);
  return edit;
}

export async function flushEdits(client,user,{signal}={}) {
  let rejected = 0;
  for (const edit of queuedEdits(user)) {
    if(signal?.aborted)throw connectionTimeout();
    let request=client.rpc('sync_workspace_edit',{mutation:edit});if(signal&&typeof request.abortSignal==='function')request=request.abortSignal(signal);
    const { data, error } = await request;
    if(signal?.aborted)throw connectionTimeout();
    if (error && !['23503','23514','22007','22P02','42501'].includes(error.code)) throw error;
    if (!data) {
      write('failed:' + user + ':' + edit.id,{...edit,recoveryReason:({'23503':'The original linked record no longer exists.','23514':'This edit conflicts with the current record or a workspace rule.','22007':'The recorded date is no longer valid.','22P02':'The saved value is invalid.','42501':'You no longer have permission to change this record.'})[error?.code]??'The server did not accept the edit. Copy the text before reapplying it.'});
      rejected++;
    }
    localStorage.removeItem(prefix+'queue:'+user+':'+edit.id);
  }
  return rejected;
}

export async function restoreVersion(client,target,version,workspace=null) {
  const { data,error } = await client.rpc('sync_workspace_edit',{ mutation:{
    id:crypto.randomUUID(),action:'restore',target,values:{version},editedAt:new Date().toISOString(),...(workspace?{workspace_id:workspace}:{}),
  }});
  if (error || !data) throw error ?? new Error('Version unavailable');
}

// Upgrade legacy pending priority edits only when the cached record proves the
// original workspace. Never assign an unscoped edit to the active workspace.
export function adoptLegacyEdits(user,verifiedWorkspaces){
 const allowed=new Set(verifiedWorkspaces);
 const cached=[];
 try{for(const item of Object.keys(localStorage)){const base=prefix+'week:'+user+':';if(!item.startsWith(base))continue;const row=read(item.slice(prefix.length),null);if(row?.membership?.workspace_id)cached.push(row);}}catch{}
 let adopted=0,quarantined=0;
 for(const edit of queuedEdits(user)){
  if(edit.workspace_id||edit.action.startsWith('todo-'))continue;
  const candidates=new Set(cached.filter(data=>data.detail?.id===edit.target||data.priorities?.some(row=>row.id===edit.target)||data.quarterPriorities?.some(row=>row.id===edit.target)).map(data=>data.membership.workspace_id));
  if(candidates.size===1&&allowed.has([...candidates][0])){edit.workspace_id=[...candidates][0];write('queue:'+user+':'+edit.id,edit);adopted++;}
  else{write('failed:'+user+':'+edit.id,{...edit,recoveryReason:'Original workspace could not be verified'});localStorage.removeItem(prefix+'queue:'+user+':'+edit.id);quarantined++;}
 }
 return {adopted,quarantined};
}
export function clearScopedWorkspace(user,workspace){
 try{for(const item of Object.keys(localStorage)){const base=prefix+'week:'+user+':';if(!item.startsWith(base))continue;const data=read(item.slice(prefix.length),null);if(data?.membership?.workspace_id===workspace)localStorage.removeItem(item);}}catch{}
}
export function rememberPersonal(user,data){if(data?.profile?.user_id!==user)return;try{const previous=offlineUser();if(previous&&previous.id!==user)clearWorkspace(previous.id);write('active',{id:user});write('personal:'+user,data);}catch{}}
export function cachedPersonal(user){const data=read('personal:'+user,null);return data?.profile?.user_id===user?projectEdits(data,queuedEdits(user).filter(e=>e.action.startsWith('todo-'))):null;}

// Drop inaccessible shared snapshots while preserving the author's pending text
// in recovery, never replaying it in a different relationship.
export function purgeInaccessibleWorkspaces(user,active,ended=[]){
 const allowed=new Set(active),closed=new Set(ended);
 try{for(const item of Object.keys(localStorage)){
  const base=prefix+'week:'+user+':';if(!item.startsWith(base))continue;
  const data=read(item.slice(prefix.length),null),id=data?.membership?.workspace_id;
  if(id&&!allowed.has(id))localStorage.removeItem(item);
 }}catch{}
 let count=0;
 for(const edit of queuedEdits(user)){
  if(edit.action.startsWith('todo-')||!edit.workspace_id||!closed.has(edit.workspace_id))continue;
  write('failed:'+user+':'+edit.id,{...edit,recoveryReason:'Relationship ended; original workspace unavailable'});
  localStorage.removeItem(prefix+'queue:'+user+':'+edit.id);count++;
 }
 return count;
}
