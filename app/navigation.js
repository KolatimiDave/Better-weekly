const nav = {
  week: ['Week','<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M3 10h18"/>'],
  todos: ['To-do','<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/>'],
  goals: ['Goals','<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>'],
  progress: ['Reviews','<path d="M5 15v4m7-14v14m7-11v11"/>'],
  inbox: ['Inbox','<rect x="3" y="5" width="18" height="14" rx="4"/><path d="m5 8 7 6 7-6"/>'],
};
const parent = { checkins:'week', activity:'week', priority:'week', quarter:'progress', wrapped:'progress' };

export function navigation(current, unread) {
  return Object.entries(nav).map(([id,[label,icon]]) => '<a href="#'+id+'"' +
    (id==='inbox'&&unread?' aria-description="'+unread+' unread messages"':'') + (id === (parent[current] ?? current) ? ' aria-current="page"' : '') +
    '><span class="nav-glyph"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    icon + '</svg>' + (id === 'inbox' && unread ? '<span class="nav-dot" aria-hidden="true"></span>' : '') +
    '</span><span>'+label+'</span></a>').join('');
}
