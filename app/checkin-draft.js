const storageKey = 'better-weekly-checkin-drafts';

function readDrafts() {
  try { return JSON.parse(sessionStorage.getItem(storageKey) ?? '{}'); }
  catch { return {}; }
}

const draftKey = ({ user, week,workspaceId }) => user.id + ':' + (workspaceId?workspaceId+':':'') + week;

function writeDrafts(drafts) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(drafts)); }
  catch {}
}

export function readCheckinForm(state) {
  const page = readDrafts()[draftKey(state)] ?? { kind: 'wednesday', edits: {} };
  const kind = state.routeKind ?? page.kind;
  const saved = state.data.checkins.find(item => item.owner_id === state.user.id && item.kind === kind);
  return {
    kind,
    body: page.edits[kind]?.body ?? saved?.body ?? '',
    priorityId:page.edits[kind]?.priorityId ?? saved?.priority_id ?? '',
    tracking:page.edits[kind]?.tracking ?? saved?.tracking_status ?? 'on_track',
    help:page.edits[kind]?.help ?? saved?.help_needed ?? '',
  };
}

export function saveCheckinDraft(state, kind, values) {
  const drafts = readDrafts();
  const key = draftKey(state);
  const page = drafts[key] ?? { edits: {} };
  page.kind = kind;
  if (values) page.edits[kind] = values;
  drafts[key] = page;
  writeDrafts(drafts);
}

export function clearCheckinDraft(state, kind) {
  const drafts = readDrafts();
  const page = drafts[draftKey(state)];
  if (!page) return;
  delete page.edits[kind];
  writeDrafts(drafts);
}

export function clearAccountDrafts(userId) {
  const drafts = readDrafts();
  for (const key of Object.keys(drafts)) {
    if (key.startsWith(userId + ':')) delete drafts[key];
  }
  writeDrafts(drafts);
}

// Only transfer old drafts when the caller has established the original scope.
export function adoptLegacyDrafts(user,workspace){
 const drafts=readDrafts();for(const key of Object.keys(drafts)){
  const m=key.match(/^([^:]+):(\d{4}-\d{2}-\d{2})$/);if(!m||m[1]!==user)continue;
  const target=user+':'+workspace+':'+m[2];if(!drafts[target])drafts[target]=drafts[key];delete drafts[key];
 }writeDrafts(drafts);
}
export function clearScopedDrafts(user,workspace){const drafts=readDrafts();for(const key of Object.keys(drafts))if(key.startsWith(user+':'+workspace+':'))delete drafts[key];writeDrafts(drafts);}
