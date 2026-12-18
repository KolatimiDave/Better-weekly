import { failedEdits, queuedEdits } from './offline.js';
import { channelNames, currentPush, preferencesFor, defaultReminderChannels } from './reminders.js';
import { navigation } from './navigation.js';
import { completedTodos, sortOptions, todoSort, taskToday, taskCounts, taskLists, visibleTasks, taskSortOptions, priorityLabels, repeatLabels } from './todo.js';
import { readCheckinForm } from './checkin-draft.js';
import { moveDays, moveWeek, proposerPosition, quarterStart, summarize, weekLabel, lagosWeek, weeklyAgenda, weekFocus, habitDayStatus } from './week.js';

const statusLabels = { on_track: 'On track', blocked: 'Blocked', done: 'Done', carried: 'Carried forward', dropped: 'Dropped', broken_down: 'Broken down' };
const checkinKinds = { wednesday: 'Wednesday · Midweek', friday: 'Friday · Review', sunday: 'Sunday · Reflection' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const dateTime=value=>{const d=new Date(value);return value&&Number.isFinite(d.getTime())?d.toLocaleString('en-GB',{timeZone:'Africa/Lagos',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})+' WAT':'';};
const monthName=value=>new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(value.slice(0,7)+'-01T00:00:00Z'));
const ratio=(n,d)=>d?n+' / '+d:'No data recorded';
const deliveryStatus=(data,kind)=>{const status=data?.test_status??'none',isEmail=kind==='email';const labels={none:'No test recorded',pending:'Delivery pending',accepted:isEmail?'Accepted by email provider':'Accepted by push service',failed:'Delivery failed'};
 const detail={none:'Send a test to check delivery.',pending:'Queued for processing. Status checks automatically while this page is open.',accepted:isEmail?'Accepted for delivery. Check your inbox or spam folder. Receipt is not confirmed.':'Accepted for delivery. Check your device notification centre. Display is not confirmed.',failed:'Could not deliver the test. Check your connection or contact the administrator before retrying.'};
 return '<div class="delivery-status '+(status==='accepted'?'accepted':status==='failed'?'failed':status==='pending'?'pending':'')+'" role="status"><strong>'+escape(labels[status]??'Status unavailable')+'</strong><p>'+escape(detail[status]??'Check status again.')+'</p>'+(data?.test_at?'<p class="caption">Last test: '+escape(dateTime(data.test_at))+'</p>':'')+'</div>';
};
const caption = text => '<p class="caption">' + escape(text) + '</p>';
const panel = (title, body, extra = '') => '<section class="panel '+extra+'"><h2>' + escape(title) + '</h2>' + body + '</section>';
const heading = (title, subtitle) => '<header class="heading"><h1>' + title + '</h1>' + caption(subtitle) + '</header>';
const brand = '<span class="mark" aria-hidden="true"></span><span>Better Weekly</span>';
const button = (label, attributes = '', style = '') => '<button type="button" class="btn ' + style + '" ' + attributes + '>' + escape(label) + '</button>';
const legalLinks = '<nav aria-label="Legal information" class="legal-links"><a href="/about.html">About Better Weekly</a><span aria-hidden="true"> · </span><a href="/privacy.html">Privacy Policy</a><span aria-hidden="true"> · </span><a href="/terms.html">Terms of Service</a></nav>';
const installButton = button('Install app', 'data-install-app', 'quiet install-app');
const submit = label => '<button type="submit" class="btn">' + escape(label) + '</button>';
const option = (value, label, selected = false) => '<option value="' + escape(value) + '"' +
  (selected ? ' selected' : '') + '>' + escape(label) + '</option>';
const field = (label, control) => '<label>' + escape(label) + control + '</label>';
const form = (name, fields, buttonLabel) => '<form data-form="' + name + '">' + fields + submit(buttonLabel) + '</form>';
const titleInput = '<input name="title" required maxlength="160">';
const statusClass = { on_track: '', blocked: 'warm', done: 'green' };
const badge = (text, style = '') => '<span class="badge ' + style + '">' + escape(text) + '</span>';
const partnerName = state => state.data?.partner?.name || 'Partner';
const who = (state, item) => item.owner_id === state.user.id ? 'You' : partnerName(state);
const link = (label, route, style = 'quiet') => '<a class="btn ' + style + '" href="#' + escape(route) + '">' + escape(label) + '</a>';
const hidden = (name, value) => '<input type="hidden" name="' + name + '" value="' + escape(value) + '">';
const countUnread = state => state.data?.notices?.filter(item => !item.read_at).length ?? 0;
const thisWeek = ({ data, week }) => data.priorities.filter(item => item.week_start === week);

export function authFrame(title,subtitle,content,{install=false,actions=''}={}){
  return '<main class="start auth-screen" tabindex="-1"><section class="panel auth-card" aria-labelledby="auth-title"><div class="brand">' + brand + '</div>'+
    '<header class="auth-heading"><h1 id="auth-title">'+escape(title)+'</h1>'+(subtitle?caption(subtitle):'')+'</header>'+
    content+(actions?'<div class="auth-actions">'+actions+'</div>':'')+
    (install?'<div class="install-entry auth-install">'+button('Install app','data-install-app','text install-app')+'</div>':'')+
    '</section><footer class="auth-footer">'+legalLinks+'</footer></main>';
}

export function signIn(text = 'A private workspace for you and your partner.', enabled = true, showLegacySignup = true, options = {}) {
  const fields = field('Email', '<input name="email" type="email" autocomplete="username" required>') +
    field('Password', '<input name="password" type="password" autocomplete="current-password" required>');
  const actions=(options.recovery?'<a href="#recover">Forgot your password?</a>':'')+
    (options.publicSignup?'<a href="#signup">Create account</a>':showLegacySignup?'<a href="#signup">Create an account</a>':'');
  return authFrame(enabled?'Sign in':'Workspace setup',text,enabled?form('signin',fields,'Sign in'):'',{install:enabled,actions:enabled?actions:''});
}

export function signUp() {
  const fields = field('Your name', '<input name="name" autocomplete="given-name" required maxlength="60">') +
    field('Email', '<input name="email" type="email" autocomplete="username" required maxlength="254">') +
    field('Password', '<input name="password" type="password" autocomplete="new-password" minlength="12" required aria-describedby="password-help">') +
    '<p id="password-help" class="caption auth-hint">Use at least 12 characters.</p>' +
    field('Invite code', '<input name="code" required autocomplete="off" autocapitalize="characters" spellcheck="false" pattern="[A-Za-z]{2}-[0-9]{4}" maxlength="7" placeholder="OD-1839">');
  return authFrame('Create an account','Use the invite code and email assigned to you.',form('signup',fields,'Create account'),{install:true,actions:'<a class="auth-back" href="#week"><span aria-hidden="true">←</span> Back to sign in</a>'});
}

export function shell(state, current, content, dateLabel = weekLabel) {
  const nav = navigation(current, countUnread(state));
  return '<div class="layout"><aside class="sidebar"><a class="brand" href="#week">' + brand +
    '</a><nav aria-label="Main navigation">' + nav + '</nav></aside><div class="workspace"><header class="topbar">' +
    '<a class="brand mobile-brand" href="#week">' + brand + '</a><span class="desktop-date">' + escape(dateLabel(state.week)) +
    '</span><details class="profile"><summary aria-label="Account menu for ' + escape(state.data?.membership.display_name ?? 'Account') + '"><span class="avatar" aria-hidden="true">' +
    escape(state.data?.membership.display_name?.[0] ?? 'A') + '</span><span class="account-name">' +
    escape(state.data?.membership.display_name ?? 'Account') + '</span><svg class="profile-chevron" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></summary><div class="profile-menu">' +
    (state.workspaceId?link('Profile','profile','text')+button('Welcome guide','data-action="welcome-guide"','text'):'') + link('Settings', 'settings', 'text') + link('Sync and recovery','sync','text') + installButton + button('Sign out', 'data-action="signout"', 'text') +
    '</div></details></header><main id="content" tabindex="-1"><div id="live-banners"></div>' + content + '</main></div></div>';
}

const refreshIcon=(label='Refresh week')=>'<button type="button" class="btn text week-refresh" data-action="refresh" aria-label="'+escape(label)+'" title="'+escape(label)+'"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.2 7a7 7 0 0 1 11.5-1L20 9M4 15l2.3 3A7 7 0 0 0 17.8 17"/></svg></button>';
const refreshHeading=(title,subtitle,label)=>'<header class="heading week-heading"><div class="week-heading-row"><h1>'+title+'</h1>'+refreshIcon(label)+'</div>'+caption(subtitle)+'</header>';
function weekControls(showRefresh=true) {
  return '<div class="week-controls'+(showRefresh?'':' week-navigation')+'"'+(showRefresh?'':' role="group" aria-label="Choose week"')+'>' +
    button('‹ Previous', 'data-action="week" data-value="-1" aria-label="Previous week"', 'text') +
    button('This week', 'data-action="current-week"', 'text') + (showRefresh?button('Refresh', 'data-action="refresh"', 'text'):'') +
    button('Next ›', 'data-action="week" data-value="1" aria-label="Next week"', 'text') + '</div>';
}

const emptyState=(title,detail,cta='')=>'<div class="empty-state"><div class="empty-mark" aria-hidden="true">◇</div><strong>'+escape(title)+'</strong>'+caption(detail)+cta+'</div>';
export function loadingView(screen){
  const names={week:'Week',todos:'Daily to-do',goals:'Goals',checkins:'Check-ins',progress:'Reviews',settings:'Settings','workspace-settings':'Workspace settings',activity:'Shared activity',quarter:'Quarterly review',wrapped:'Review Wrapped',inbox:'Inbox',priority:'Priority',sync:'Sync and recovery'};
  const bars='<span class="skeleton-line"></span><span class="skeleton-line short"></span><span class="skeleton-line"></span>';
  return '<section class="loading-view" aria-busy="true" aria-label="Loading '+escape(names[screen]??'workspace')+'"><div class="heading"><h1>'+escape(names[screen]??'Workspace')+'</h1><p class="caption" role="status">Loading your workspace…</p></div><div class="skeleton-grid" aria-hidden="true">'+Array.from({length:4},()=>'<div class="panel skeleton-card">'+bars+'</div>').join('')+'</div></section>';
}

function taskList(state, tasks) {
  if (!tasks.length) return emptyState('No priorities this week.',state.weekScope==='partner'?'Your partner’s priorities appear here once added.':'Start with a monthly goal, then choose up to three priorities.');
  return '<ul class="task-list">' + tasks.map(item => {
    const goal = state.data.monthly.find(goal => goal.id === item.monthly_goal_id);
    const actionAttrs = 'data-action="status" data-id="' + escape(item.id) + '" data-value="';
    const action = who(state, item) === 'You' && item.slot != null ? '<div class="actions">' +
      (item.status === 'done' ? button('Reopen', actionAttrs + 'on_track"', 'text') :
        button('Mark done', actionAttrs + 'done"', 'quiet') +
        button(item.status === 'blocked' ? 'Unblock' : 'Mark blocked',
          actionAttrs + (item.status === 'blocked' ? 'on_track' : 'blocked') + '"', 'text')) + '</div>' : '';
    return '<li class="priority-row"><div class="priority-copy"><a class="priority-title" href="#priority/' + escape(item.id) + '"><strong>' + escape(item.title) + '</strong></a>' +
      caption(goal?.title ?? '') + '</div>' + badge(statusLabels[item.status], statusClass[item.status]) + action + '</li>';
  }).join('') + '</ul>';
}

export function weekPage(state) {
  const tasks = thisWeek(state);
  const own = tasks.filter(item => item.owner_id === state.user.id && item.slot != null);
  const monthly = state.data.monthly.filter(item => item.owner_id === state.user.id &&
    [state.week.slice(0, 7), moveDays(state.week, 6).slice(0, 7)].includes(item.month.slice(0, 7)));
  let add = caption('All three priority slots are used.');
  if (own.length < 3) {
    add = monthly.length ? '<details id="add-priority"><summary>Add a priority</summary>' + form('priority',
      field('Priority', titleInput) +
      field('Monthly goal', '<select name="monthly" required>' + monthly.map(item => option(item.id, item.title)).join('') + '</select>'),
      'Add priority') + '</details>' : '<a class="btn quiet" href="#goals">Set a monthly goal</a>';
  }
  const plan = findPlan(state, 'weekly', state.week);
  const tabs = scopeTabs(state,'week-scope',state.weekScope ?? 'own',false);
  const showOwn = state.weekScope !== 'partner';
  const visible = tasks.filter(item => (item.owner_id === state.user.id) === showOwn && item.slot != null);
  const ordered = [...visible].sort((a,b)=>['blocked','on_track','done'].indexOf(a.status)-['blocked','on_track','done'].indexOf(b.status));
  const archived = tasks.filter(item => item.slot == null && (item.owner_id === state.user.id) === showOwn);
  const agenda = weeklyAgenda(state.week,state.data.schedule,state.data.checkins,state.user.id);
  const focus = weekFocus(agenda,tasks,state.week,state.user.id);
  const labels = {wednesday:'Midweek check-in',friday:'Friday review',sunday:'Sunday reflection'};
  const openLabel = count => count + (count===1?' priority still open':' priorities still open');
  const info = focus.type==='plan' ? ['Your priorities','Plan your week','Choose up to three priorities that support your goals.',
      monthly.length ? button('Plan priorities','data-action="plan-priority"','focus-action') : link('Set a monthly goal','goals','focus-action')] :
    focus.type==='checkin' ? ['Your next step',labels[focus.kind],focus.status+' · '+formatDate(focus.date)+(focus.kind==='friday'?' · '+openLabel(focus.open):''),
      link('Open '+labels[focus.kind].toLowerCase(),'checkins/'+state.week+'/'+focus.kind,'focus-action')] :
    focus.type==='decisions' ? ['Your next step','Review unfinished priorities',openLabel(focus.open),
      link('Review priorities','checkins/'+state.week+'/friday','focus-action')] :
      ['Your week','You’re caught up','Your weekly check-ins and priority decisions are complete.',
        link('See next week','week/'+moveWeek(state.week,1),'focus-action')];
  const focusCard = '<section class="focus-card" aria-labelledby="week-focus-title"><div><p class="eyebrow">'+escape(info[0])+
    '</p><h2 id="week-focus-title">'+escape(info[1])+'</h2><p class="focus-detail">'+escape(info[2])+'</p></div>'+info[3]+'</section>';
  const schedule = '<details class="panel week-disclosure"><summary><span>Weekly schedule</span><span aria-hidden="true" class="disclosure-arrow">›</span></summary>'+
    '<nav aria-label="Weekly schedule">'+agenda.map(item=>'<a class="agenda-link" href="#checkins/'+state.week+'/'+item.kind+'"><span><strong>'+
      escape(checkinKinds[item.kind])+'</strong>'+caption(formatDate(item.date))+'</span>'+badge(item.status,item.complete?'green':item.status==='Overdue'?'warm':'')+'</a>').join('')+'</nav></details>';
  return '<header class="heading week-heading"><div class="week-heading-row"><h1>'+(state.week===lagosWeek()?'This week':'Weekly plan')+'</h1>'+refreshIcon()+'</div>'+caption(weekLabel(state.week))+'</header>' + weekControls(false) + focusCard +
    '<div class="week-layout"><section class="panel priority-panel" id="weekly-priorities"><h2>Priorities</h2>' + tabs +
    (visible.length ? '<p class="caption priority-count">'+visible.filter(item=>item.status==='done').length+' of '+visible.length+' complete'+(showOwn&&own.length===3?' · 3 slots used':'')+'</p>' : '') +
    taskList(state,ordered) + (showOwn ? add : '') +
    (archived.length ? '<details class="week-archive"><summary>Priority history · '+archived.length+'</summary>' + taskList(state, archived) + '</details>' : '') +
    '</section><div class="week-side"><section class="panel soft-card"><h2>Together</h2><a class="schedule-link" href="#activity/' + state.week +
      '"><strong>' + escape(plan?.title || 'Shared activity') + '</strong>' + caption(plan ? planStatus(state, plan) : proposerText(state)) + '<span class="feature-arrow" aria-hidden="true">›</span></a>' +
    (state.data.partner?.name?'<details id="quick-nudge" class="quick-nudge"><summary><span><strong>Quick nudge</strong><span class="caption">Send '+escape(partnerName(state))+' a short encouragement or reminder</span></span><span class="nudge-arrow" aria-hidden="true">›</span></summary>'+caption('Your note goes directly to your partner’s Inbox. Use it anytime, without waiting for a scheduled check-in.')+actionForm('nudge',field('Note',textArea('note','',500,true)),'Send nudge')+'</details>':'')+'</section>' +
    panel('Weekly habits', habitCard(state)) + schedule + link('Open check-ins','checkins/' + state.week,'text') + '</div></div>';
}

export function goals(state) {
  const annual = state.data.annual.filter(item => item.owner_id === state.user.id);
  const scope = state.goalScope === 'partner' ? 'partner' : 'own';
  const scoped = state.data.annual.filter(item => (scope === 'own') === (item.owner_id === state.user.id));
  return heading('Goals', 'Annual goals and the monthly steps toward them') + scopeTabs(state,'goal-scope',scope,false) +
    '<p class="goal-scope-note caption">' + escape(scope==='partner'?'View your partner’s annual and monthly goals. Only they can make changes.':'Manage your annual goals and the monthly steps toward them.') + '</p>' +
    '<div class="split">' +
    panel('Goal path', scoped.map(item => '<div class="goal"><strong>' + escape(item.title) +
      '</strong> ' + badge(who(state, item)) + caption(item.year) + '<ul>' +
      state.data.monthly.filter(goal => goal.annual_goal_id === item.id)
        .map(goal => '<li>' + escape(goal.title) + ' <span class="caption">' + escape(monthName(goal.month)) + '</span></li>').join('') +
      '</ul></div>').join('') || emptyState(scope==='partner'?'Your partner hasn’t added an annual goal yet.':'Start with an annual goal',scope==='partner'?'Their goals will appear here automatically.':'Add your first annual goal to get started.',scope==='own'?button('Create a goal','data-action="focus-annual"','quiet'):'')) +
    (scope === 'own' ? panel('Add an annual goal', form('annual', field('Goal', titleInput) +
      field('Year', '<input type="number" name="year" required min="2000" max="2200" value="' + escape(state.week.slice(0, 4)) + '">'), 'Add annual goal')) +
    panel('Add a monthly goal', annual.length ? form('monthly',
      field('Goal', titleInput) + field('Month', '<input type="month" name="month" required value="' + escape(state.week.slice(0, 7)) + '">') +
      field('Annual goal', '<select name="annual" required>' + annual.map(item => option(item.id, item.title)).join('') + '</select>'),
      'Add monthly goal') : caption('Add an annual goal first.')) + (annual.length ? panel('Manage annual goals',goalDecisionCard(state)) : '') : '') + '</div>';
}

function listCheckins(state) {
  const items = state.data.checkins;
  if (!items.length) return emptyState('No check-ins have been saved this week.','Share a short update with your partner to begin the conversation.',button('Write a check-in','data-action="focus-checkin"','quiet'));
  return items.map(entry => {
    const replies = state.data.responses.filter(item => item.checkin_id === entry.id);
    return '<article class="saved-checkin"><div class="row"><h3>' + escape(checkinKinds[entry.kind]) + '</h3>' +
      badge(who(state, entry)) + '</div>' +
      '<p class="preserve">' + escape(entry.body) + '</p>' +
      (entry.tracking_status === 'blocked' ? badge('Blocked','warm') : '') +
      (entry.help_needed ? caption('Help needed · ' + entry.help_needed) : '') +
      (entry.priority_id ? link('Open linked priority','priority/' + entry.priority_id,'text') : '') +
      replies.map(reply => '<div class="reply">' + caption(reply.author_id === state.user.id ? 'Your response' : 'Partner response') +
        '<p class="preserve">' + escape(reply.body) + '</p></div>').join('') +
      (entry.owner_id !== state.user.id ? form('response',
        '<input type="hidden" name="checkin" value="' + escape(entry.id) + '">' +
        field('Response', '<textarea name="body" maxlength="1000" required></textarea>'), 'Send response') : '') + '</article>';
  }).join('');
}

export function checkins(state) {
  const draft = readCheckinForm(state);
  const fields = field('Check-in', '<select id="checkin-kind" name="kind">' +
    Object.entries(checkinKinds).map(([id, label]) => option(id, label, id === draft.kind)).join('') + '</select>') +
    (draft.kind === 'wednesday' ? field('How are you tracking?','<select name="tracking_status">' +
      option('on_track','On track',draft.tracking === 'on_track') + option('blocked','Blocked',draft.tracking === 'blocked') + '</select>') +
      field('Help needed',textArea('help_needed',draft.help)) : '') +
    field('Related priority','<select name="priority_id">' + option('','None') +
      thisWeek(state).map(item=>option(item.id,item.title,item.id===draft.priorityId)).join('') + '</select>') +
    field('How did it go?', '<textarea name="body" required maxlength="2000">' + escape(draft.body) + '</textarea>') +
    caption('Both partners can read this check-in once you save it. Unsaved drafts stay in this browser tab until you close it.');
  const kind = draft.kind;
  const whatsapp = state.data.preferences?.whatsapp;
  const handoff = whatsapp ? '<a class="btn quiet" href="https://wa.me/' + escape(whatsapp) +
    '" target="_blank" rel="noopener noreferrer">Discuss on WhatsApp</a>' : link('Add a WhatsApp number','settings','text');
  const dates = form('schedule',hidden('kind',kind) + field('Move this week only',
    '<input type="date" name="date" min="' + state.week + '" max="' + moveDays(state.week,6) +
    '" value="' + checkinDate(state,kind) + '" required>'),'Save date');
  return heading('Check-ins', weekLabel(state.week)) + weekControls() + '<div class="split">' +
    panel('Your check-in', form('checkin', fields, 'Save check-in')) +
    panel('Saved check-ins', listCheckins(state)) + panel('Weekly discussion',handoff +
      (kind === 'sunday' ? link('Plan the next week','week/' + moveWeek(state.week,1),'text') : '') +
      (kind === 'friday' && thisWeek(state).some(item => item.owner_id === state.user.id && ['on_track','blocked'].includes(item.status))
        ? '<div class="inbox-row">' + caption('Choose what to do with your unfinished priorities.') +
          thisWeek(state).filter(item => item.owner_id === state.user.id && ['on_track','blocked'].includes(item.status))
            .map(item => link(item.title,'priority/' + item.id,'text')).join('') + '</div>' : '')) +
    panel('Calendar',link(state.calendar?.connected?'Manage Google Calendar':'Connect Google Calendar','settings','quiet')+caption('Automatic sync is managed in Settings. You can also download an individual event.')+button('Download .ics','data-action="calendar" data-value="' + kind +
      '" data-date="' + checkinDate(state,kind) + '"','quiet')) +
    panel('One-off schedule change',dates) + '</div>';
}

export function progress(state) {
  const labels = { own: 'You', partner: partnerName(state) };
  const scope = state.scope === 'partner' ? 'partner' : 'own';
  const current = summarize(thisWeek(state), state.user.id, scope);
  const scopes = '<div class="segment" role="group" aria-label="Whose progress">' +
    Object.entries(labels).map(([id, label]) => button(label,
      'data-action="scope" data-value="' + id + '" aria-pressed="' + (scope === id) + '"', 'quiet')).join('') + '</div>';
  const history = Array.from({length: 4}, (_, index) => moveWeek(state.week, index - 3)).map(start => {
    const stats = summarize(state.data.priorities.filter(item => item.week_start === start), state.user.id, scope);
    return '<div class="history-row"><span>' + escape(weekLabel(start)) + '</span>' +
      (stats.count ? '<progress aria-label="Priorities completed" max="' + stats.count + '" value="' + stats.complete + '"></progress>' : '<span></span>') +
      '<strong>' + escape(ratio(stats.complete,stats.count)) + '</strong></div>';
  }).join('');
  const scoped = thisWeek(state).filter(item=>item.status!=='dropped'&&(scope==='own')===(item.owner_id===state.user.id));
  const moved = scoped.filter(item=>item.status==='carried').length;
  const metric = '<div class="review-metrics"><div><p class="metric">'+(current.count?current.complete+' of '+current.count:'No data recorded')+'</p>'+caption('Priorities completed')+'</div>'+
    '<div><p class="metric">'+moved+'</p>'+caption('Moved to next week')+'</div></div>';
  const open = current.blocked.map(item=>'<a class="schedule-link" href="#priority/'+escape(item.id)+'">'+escape(item.title)+caption(item.blocker||'No details added')+'</a>').join('')||caption('No open blockers in this view.');
  return refreshHeading('Progress and blockers',weekLabel(state.week),'Refresh progress and blockers') + reviewNav(state,'progress') + scopes + weekControls(false) +
    '<section class="panel review-overview"><div class="row"><h2>This week</h2>'+badge(labels[scope])+'</div>'+metric+'</section>'+
    '<div class="split review-grid"><section class="panel"><h2>Blockers</h2><h3>Open blockers</h3>'+open+'<h3>Recurring blockers</h3>'+blockers({...state,scope})+'</section>'+
    panel('Weekly follow-through',caption('Up to four weeks of recorded priorities. Dropped priorities are excluded.')+history)+'</div>';
}

const completedDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric',
});


function todoItem(item,lists=[]) {
  const complete = Boolean(item.completed_at);
  const title = escape(item.title);
  const hiddenId = '<input type="hidden" name="id" value="' + escape(item.id) + '">';
  const select=(name,options,value)=>'<select name="'+name+'">'+Object.entries(options).map(([id,label])=>option(id,label,id===value)).join('')+'</select>';
  const steps=Array.isArray(item.steps)?item.steps:[];
  const stepChecks=steps.length?'<div class="todo-step-checks">'+steps.map((s,i)=>'<label class="checkbox"><input type="checkbox" name="step_done_'+i+'"'+(s.done?' checked':'')+'>'+escape(s.title)+'</label>').join('')+'</div>':'';
  const metadata=[item.due_date?(item.due_date<taskToday()&&!complete?'Overdue · ':'')+item.due_date+(item.due_time?' · '+item.due_time.slice(0,5):''):'',item.list_name,item.priority&&item.priority!=='normal'?priorityLabels[item.priority]+' priority':'',steps.length?steps.filter(s=>s.done).length+'/'+steps.length+' steps':'',item.repeat_rule&&item.repeat_rule!=='none'?repeatLabels[item.repeat_rule]:''].filter(Boolean);
  const editor = '<details class="todo-editor"><summary>Edit<span class="sr-only"> ' + title + '</span></summary>' +
    form('todo-edit', hiddenId + field('Title', '<input name="title" value="' + title + '" maxlength="160" required>') +
      '<div class="todo-fields">'+field('Due date','<input type="date" name="due_date" value="'+escape(item.due_date)+'">')+
      field('Time','<input type="time" name="due_time" value="'+escape(item.due_time?.slice(0,5))+'">')+
      field('Priority',select('priority',priorityLabels,item.priority??'normal'))+
      field('Repeat',select('repeat_rule',repeatLabels,item.repeat_rule??'none'))+'</div>'+
      field('List','<input name="list_name" list="todo-lists" maxlength="60" placeholder="Type or choose a list" value="'+escape(item.list_name)+'">')+
      '<label class="checkbox"><input type="checkbox" name="my_day"'+(item.my_day===taskToday()?' checked':'')+'>Add to My Day</label>'+
      field('Notes','<textarea name="notes" maxlength="4000" placeholder="Add details…">'+escape(item.notes)+'</textarea>')+
      field('Steps (one per line)','<textarea name="steps" maxlength="8100" placeholder="Add a step…">'+escape(steps.map(s=>s.title).join('\n'))+'</textarea>')+stepChecks,
      'Save title') + '<div class="todo-detail-actions">'+(item.due_date?button('Add to calendar','data-action="todo-calendar" data-id="'+escape(item.id)+'"','quiet'):'')+
    (!complete?button('Move to tomorrow','data-action="todo-tomorrow" data-id="'+escape(item.id)+'"','quiet'):'')+'</div>'+
    '<details class="todo-remove"><summary>Remove to-do</summary>' +
    form('todo-remove', hiddenId + caption('Remove this item from your list and history?'), 'Remove to-do permanently') +
    '</details></details>';
  return '<li class="todo-item"><label class="todo-check"><input type="checkbox" data-todo-id="' +
    escape(item.id) + '" aria-label="' + (complete ? 'Reopen ' : 'Complete ') + title + '"' +
    (complete ? ' checked' : '') + '></label><div class="todo-title">' +
    (complete ? '<del>' + title + '</del>' + caption('Completed ' + completedDate.format(new Date(item.completed_at))) :
      '<strong>' + title + '</strong>') + (metadata.length?caption(metadata.join(' · ')):'') + '</div>' + editor + '</li>';
}

const todoItems = items => '<ul class="task-list todo-list">' + items.map(item=>todoItem(item)).join('') + '</ul>';

export function todoHistory(state) {
  const entries = completedTodos(state.data.todos, state.todoSearch, todoSort(state.user.id));
  if (entries.length) return todoItems(entries);
  return emptyState(state.todoSearch.trim()?'No matching completed to-dos.':'No completed to-dos yet.',state.todoSearch.trim()?'Try a different search.':'Completed items will appear here automatically.');
}

export function todoOpen(state){
 const open=visibleTasks(state.data.todos,state.todoView??'all',state.todoActiveSearch??'',state.todoActiveSort??'newest');
 return open.length?todoItems(open):emptyState(state.todoView&&state.todoView!=='all'?'No tasks in this view.':'No open to-dos.','Add something to remember or tackle next.',button('Add a to-do','data-action="focus-todo"','quiet'));
}
export function todos(state) {
  if (!state.data.todos) {
    return heading('Daily to-do', 'Only visible to you') +
      panel('Couldn’t load your to-dos', button('Try again', 'data-action="refresh"'));
  }
  const items=state.data.todos,counts=taskCounts(items),lists=taskLists(items),view=state.todoView??'all';
  const smart=[['all','All tasks'],['today','My Day'],['overdue','Overdue'],['upcoming','Upcoming'],['important','Important']];
  const tabs='<div class="todo-smart" role="group" aria-label="Task views">'+smart.map(([key,label])=>
   '<button type="button" class="todo-smart-tile" data-action="todo-view" data-value="'+key+'" aria-pressed="'+(view===key)+'"><span>'+label+'</span><strong>'+counts[key]+'</strong></button>').join('')+'</div>';
  const options=[['all','All lists'],...lists.map(list=>['list:'+list,list])];
  const listControls='<div class="todo-list-picker">'+field('My lists','<select id="todo-list-filter">'+options.map(([id,label])=>option(id,label,id===view)).join('')+'</select>')+'</div>';
  const capture = form('todo-add', field('New to-do',
    '<input name="title" id="new-todo" maxlength="160" placeholder="What do you need to do?" required>')+
    '<p class="caption">Tip: “Call John tomorrow at 4pm” sets a due date and time.</p>', 'Add');
  const sort = todoSort(state.user.id);
  const controls = '<div class="todo-controls">' +
    field('Search history', '<input id="todo-search" type="search" value="' + escape(state.todoSearch) + '">') +
    field('Sort history', '<select id="todo-sort">' + Object.entries(sortOptions)
      .map(([id, label]) => option(id, label, id === sort)).join('') + '</select>') + '</div>';
  const activeControls='<div class="todo-controls">'+field('Search active tasks','<input id="todo-active-search" type="search" value="'+escape(state.todoActiveSearch)+'">')+
    field('Sort tasks','<select id="todo-active-sort">'+Object.entries(taskSortOptions).map(([id,label])=>option(id,label,id===(state.todoActiveSort??'newest'))).join('')+'</select>')+'</div>';
  return heading('Daily to-do', 'Only visible to you') +tabs+listControls+'<datalist id="todo-lists">'+lists.map(l=>'<option value="'+escape(l)+'"></option>').join('')+'</datalist><div class="split todo-layout">' +
    panel('Open', capture + activeControls+'<div id="todo-open">'+todoOpen(state)+'</div>') +
    panel('History', controls + '<div id="todo-history">' + todoHistory(state) + '</div>') + '</div>';
}

function scopeTabs(state, action, scope, combined) {
  const choices = [['own','You'],['partner',partnerName(state)],['together','Together']];
  return '<div class="segment" role="group" aria-label="Whose items">' + choices.slice(0,combined ? 3 : 2)
    .map(([id,label]) => button(label,'data-action="' + action + '" data-value="' + id + '" aria-pressed="' +
      (scope === id) + '"','quiet')).join('') + '</div>';
}

const formatDate = value => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',weekday:'short',timeZone:'UTC'})
  .format(new Date(value + 'T00:00:00Z'));
const findPlan = (state, timeline, period) => state.data.plans.find(item => item.timeline === timeline && item.period === period);
const checkinDate = (state, kind) => state.data.schedule.find(item => item.kind === kind)?.scheduled_for ??
  moveDays(state.week,{wednesday:2,friday:4,sunday:6}[kind]);
const nextQuarter = value => quarterStart(moveDays(value, 100));
const stage = (state, item) => item.proposer === state.user.id ? 'You' : partnerName(state);
const proposerText = state => state.data.partner.position === proposerPosition(state.week) ?
  'Your turn to propose' : partnerName(state) + ' proposes';
const actionForm = (action, fields, label) => form('workspace-action',hidden('action',action) + fields,label);
const textArea = (name, value, max=1000, required=false) => '<textarea name="' + name + '" maxlength="' + max + '"' +
  (required ? ' required' : '') + '>' + escape(value) + '</textarea>';

function planStatus(state, plan) {
  if (plan.state === 'completed') return 'Completed together';
  if (plan.state === 'agreed') return 'Agreed by both';
  if (plan.state === 'suggested') return plan.proposer === state.user.id ? 'Review the suggested change' : 'Waiting for ' + partnerName(state);
  return plan.proposer === state.user.id ? 'Waiting for ' + partnerName(state) : 'Your response is needed';
}

function planCard(state, timeline, period) {
  const plan = findPlan(state,timeline,period);
  const context = hidden('timeline',timeline) + hidden('period',period) + hidden('revision',plan?.revision ?? 0);
  const isProposer = plan ? plan.proposer === state.user.id :
    timeline === 'quarterly' || state.data.partner.position === proposerPosition(period);
  const propose = actionForm('propose',context +
    field('Activity','<input name="title" required maxlength="160" value="' + escape(plan?.title) + '">') +
    field('Date','<input name="date" type="date" min="' + period + '" max="' +
      moveDays(timeline === 'weekly' ? moveWeek(period,1) : nextQuarter(period),-1) + '" value="' + escape(plan?.scheduled_for) + '">') +
    field('Time','<input name="time" type="time" value="' + escape(plan?.scheduled_time?.slice(0,5)) + '">') +
    field('Note',textArea('note',plan?.note)),plan ? 'Save revised plan' : 'Propose activity');
  if (!state.data.partner.name) return caption('Your partner needs to join before you can make a shared plan.');
  if (!plan) return isProposer ? propose : caption(proposerText(state));
  const previous = plan.last_agreed && !['agreed','completed'].includes(plan.state)
    ? '<div class="previous-plan"><strong>Last agreed plan</strong>' + caption(plan.last_agreed.title) +
      (plan.last_agreed.date ? caption(formatDate(plan.last_agreed.date)) : '') + '</div>' : '';
  const respond = !isProposer && plan.state === 'pending' ? actionForm('agree',context,'Agree to this plan') : '';
  const suggest = !isProposer && ['pending','agreed'].includes(plan.state) ?
    '<details><summary>Suggest a change</summary>' + actionForm('suggest',context +
      field('What should change?',textArea('note','',1000,true)),'Send suggestion') + '</details>' : '';
  const settle = plan.state === 'suggested' ? caption(plan.suggestion) + actionForm(
    isProposer ? 'keep' : 'withdraw',context,isProposer ? 'Keep current plan' : 'Withdraw suggestion') : '';
  const revise = isProposer && plan.state !== 'completed' ? '<details><summary>Revise proposal</summary>' + propose + '</details>' : '';
  const complete = timeline === 'weekly' && ['agreed','completed'].includes(plan.state)
    ? actionForm(plan.state === 'agreed' ? 'complete' : 'undo',context,
      plan.state === 'agreed' ? 'Mark complete' : 'Undo completion') : '';
  return badge(planStatus(state,plan),plan.state === 'completed' ? 'green' : '') +
    '<h3 class="plan-title">' + escape(plan.title) + '</h3>' +
    caption([plan.scheduled_for ? formatDate(plan.scheduled_for) : 'No date set',plan.scheduled_time?.slice(0,5)].filter(Boolean).join(' · ')) +
    caption('Proposed by ' + stage(state,plan)) + (plan.note ? '<p class="preserve">' + escape(plan.note) + '</p>' : '') +
    previous + respond + suggest + settle + revise + complete;
}

export function activity(state) {
  return heading('Shared activity',weekLabel(state.week)) + link('Back to week','week/' + state.week,'text') +
    panel('Your plan together',planCard(state,'weekly',state.week)) +
    caption(state.data.partner.position === proposerPosition(moveWeek(state.week,1))
      ? 'You propose next week.' : partnerName(state) + ' proposes next week.');
}

export function habitCard(state,now=new Date()) {
  const habit = state.data.habits.find(item => item.owner_id === state.user.id);
  const other = state.data.habits.find(item => item.owner_id !== state.user.id);
  const ticks = (item, interactive,owner) => '<div class="habit-days" role="group" aria-label="' + escape(owner+' daily habit progress') + '">' +
    ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((day,index) => {
      const status = habitDayStatus(state.week,index,item.ticks,now);
      const checked = status==='completed';
      const mark = checked?'✓':status==='missed'?'×':'';
      const label=day+', '+({completed:'completed',missed:'not recorded',today:'today, not yet completed',upcoming:'upcoming'}[status]);
      const body='<span class="habit-day-name" aria-hidden="true">'+day.slice(0,2)+'</span>'+(mark?'<span class="habit-day-mark" aria-hidden="true">'+mark+'</span>':'');
      return interactive ? '<button type="button" class="btn quiet habit-day '+status+'" data-action="habit-tick" data-id="'+escape(item.id)+'" data-value="'+index+'" aria-label="'+escape(label)+'" title="'+escape(label)+'" aria-pressed="'+checked+'"'+(status==='upcoming'?' disabled':'')+'>'+body+'</button>' :
        '<span class="habit-day '+status+'" role="img" aria-label="'+escape(label)+'" title="'+escape(label)+'">'+body+'</span>';
    }).join('') + '</div>';
  return '<div class="habit-person"><h3 class="habit-owner">Your habit</h3>'+
    (habit ? '<p class="habit-title">' + escape(habit.title) + '</p>' + ticks(habit,true,'Your') : caption('Choose one habit to practise this week.')) +
    '<details><summary>' + (habit ? 'Rename habit' : 'Set your habit') + '</summary>' +
    form('habit',field('Habit','<input name="title" required maxlength="160" value="' + escape(habit?.title) + '">'),'Save habit') + '</details></div>' +
    '<div class="habit-person habit-partner"><h3 class="habit-owner">'+escape(state.data.partner?.name?partnerName(state)+'’s habit':'Partner’s habit')+'</h3>'+
    (other ? '<p class="habit-title">'+escape(other.title)+'</p>'+ticks(other,false,partnerName(state)+'’s') : caption(state.data.partner?.name?'Your partner hasn’t set a habit for this week yet.':'Your partner’s habit will appear here once they join and set one.'))+'</div>';
}

function reviewNav(state, current) {
  return '<nav class="review-nav" aria-label="Review sections">' +
    [['progress','Progress'],['quarter','Quarterly review'],['wrapped','Review Wrapped']]
       .map(([id,label]) => '<a href="#' + id + '/' + (id==='quarter'&&current==='quarter'?(state.reviewPeriod??quarterStart(state.week)):state.week) + '"' + (current === id ? ' aria-current="page"' : '') + '>' +
        escape(label) + '</a>').join('') + '</nav>';
}

function blockers(state) {
  const reasons = new Map();
  for (const item of state.data.priorities) {
    if ((state.scope !== 'partner') !== (item.owner_id === state.user.id)) continue;
    const label = item.blocker?.trim();
    if (!label) continue;
    const key = item.owner_id + ':' + label.toLowerCase();
    const info = reasons.get(key) ?? { label, dates:new Set(), item };
    info.dates.add(item.week_start);
    reasons.set(key,info);
  }
  const recurring = [...reasons.values()].filter(entry => entry.dates.size > 1);
  return recurring.length ? recurring.map(entry => '<a class="schedule-link" href="#priority/' + escape(entry.item.id) +
    '">' + escape(entry.label) + caption(entry.dates.size + ' weeks · ' + who(state,entry.item)) + '</a>').join('') :
    caption('No recurring blockers recorded.');
}

export function quarter(state) {
  const period = state.reviewPeriod ?? quarterStart(state.week);
  const next = nextQuarter(period);
  const label = 'Q' + Math.ceil(Number(period.slice(5,7)) / 3) + ' ' + period.slice(0,4);
  const own = state.data.reviews.find(item => item.owner_id === state.user.id && item.period === period);
  const items = (state.data.quarterPriorities ?? state.data.priorities).filter(item=>item.owner_id===state.user.id && item.week_start>=period && item.week_start<next);
  const done=items.filter(item=>item.status==='done');
  const open=items.filter(item=>['on_track','blocked'].includes(item.status));
  const blocked=open.filter(item=>item.status==='blocked');
  const pager='<nav class="week-controls" aria-label="Choose a quarter">'+
    link('‹ Previous quarter','quarter/'+quarterStart(moveDays(period,-1)),'text')+
    link('Current quarter','quarter/'+quarterStart(lagosWeek()),'text')+link('Next quarter ›','quarter/'+next,'text')+'</nav>';
  const spot='<section class="focus-card" aria-labelledby="quarter-focus-title"><div><p class="eyebrow">Your next step</p><h2 id="quarter-focus-title">'+
    (own?'Your reflection is published':'Reflect on your quarter')+'</h2><p class="focus-detail">'+
    (own?'Your partner can read your reflection. You can revisit it whenever you need to.':'Review your recorded progress and publish a reflection for both partners.')+'</p></div>'+
    button(own?'Edit reflection':'Open reflection','data-action="open-quarter-review"','focus-action')+'</section>';
  const count='<div class="review-metrics">'+[[done.length,'Completed'],[open.length,'Open'],[blocked.length,'Of those, blocked']].map(([n,l])=>
    '<div><p class="metric">'+n+'</p>'+caption(l)+'</div>').join('')+'</div>';
  const evidence=done.length||open.length?'<details><summary>See priorities and blockers</summary>'+
    (done.length?'<h3>Completed</h3>'+done.map(item=>'<a class="schedule-link" href="#priority/'+escape(item.id)+'">'+escape(item.title)+'</a>').join(''):'')+
    (open.length?'<h3>Still open</h3>'+open.map(item=>'<a class="schedule-link" href="#priority/'+escape(item.id)+'">'+escape(item.title)+caption(item.blocker||statusLabels[item.status])+'</a>').join(''):'')+'</details>':
    caption('No priorities recorded for your account in this quarter.');
  const reflection='<details id="quarter-draft" class="panel week-disclosure"><summary><span>Your reflection'+caption(own?'Published · Shared with partner':'Shared with partner when saved')+
    '</span><span class="disclosure-arrow" aria-hidden="true">›</span></summary>'+
    caption('Your partner can read your reflection after you save it.')+form('quarter-review',field('Progress',textArea('progress',own?.progress,2000))+
      field('Lessons',textArea('lessons',own?.lessons,2000)),'Save review')+'</details>';
  const partnerReview=state.data.reviews.find(item=>item.owner_id!==state.user.id && item.period===period);
  const partnerReflection='<section class="panel"><h2>'+escape(partnerName(state))+'’s reflection</h2>'+(partnerReview?['progress','lessons'].map((key,index)=>'<h3>'+['Progress','Lessons'][index]+'</h3>'+ (partnerReview[key]?'<p class="preserve">'+escape(partnerReview[key])+'</p>':caption('Not recorded.'))).join(''):emptyState('No reflection published yet.','Your partner’s published reflection will appear here automatically.'))+'</section>';
  return refreshHeading('Quarterly review',label,'Refresh quarterly review')+reviewNav(state,'quarter')+pager+spot+
    '<section class="panel review-overview"><h2>Your recorded progress</h2>'+count+
    (state.data.quarterPriorities==null?caption('Full quarter history is not available in this cached view. Reconnect to refresh.'):'')+evidence+
    '</section><div class="quarter-stack">'+reflection+partnerReflection+'</div>';
}

export function wrapped(state) {
  const recap=state.data.wrappedSummary;
  const period=state.reviewPeriod??quarterStart(state.week),label='Q'+Math.ceil(Number(period.slice(5,7))/3)+' '+period.slice(0,4);
  const pager='<nav class="week-controls" aria-label="Choose a Wrapped quarter">'+link('‹ Previous quarter','wrapped/'+quarterStart(moveDays(period,-1)),'text')+link('Current quarter','wrapped/'+quarterStart(lagosWeek()),'text')+link('Next quarter ›','wrapped/'+nextQuarter(period),'text')+'</nav>';
  const headingText=refreshHeading('Review Wrapped',label,'Refresh Review Wrapped')+reviewNav(state,'wrapped')+pager;
  if(!recap||recap.period!==period)return headingText+panel('Quarter recap unavailable',caption('Reconnect to load the full recorded quarter. We do not estimate missing history.'));
  if(!recap.has_history)return headingText+panel('Your story starts here',caption('No goals, check-ins, habit records or shared activities have been recorded in this quarter yet.'));
  const own=recap.own,partner=recap.partner;
  const rate=own.commitments?Math.round(own.completed*100/own.commitments):null;
  const metric=(n,label)=>'<div class="wrapped-stat"><p class="metric">'+escape(n)+'</p>'+caption(label)+'</div>';
  const trend=(recap.trend??[]).map(row=>'<div class="history-row"><span>'+escape(weekLabel(row.week_start))+'</span>'+(row.commitments?'<progress aria-label="Priorities completed" value="'+row.completed+'" max="'+row.commitments+'"></progress>':'<span></span>')+'<strong>'+escape(ratio(row.completed,row.commitments))+'</strong></div>').join('');
  return headingText+'<section class="wrapped-hero"><p class="eyebrow">Your recorded quarter</p><h2>'+escape(own.completed)+' commitments completed</h2><p>'+escape(rate===null?'No recorded commitments for you yet.':rate+'% of your recorded commitments completed.')+'</p><p class="caption">Recorded state through '+escape(recap.through)+'. Missing activity is not treated as failure.</p></section>'+
  '<div class="wrapped-grid">'+metric(own.checkins,'Your published check-ins')+metric(ratio(own.habit_ticks,own.habit_days),'Your tracked habit days ticked')+metric(own.carried,'Commitments carried forward')+metric(own.resolved,'Distinct blockers resolved')+metric(own.blocked,'Currently blocked commitments')+metric(recap.weekly_activities,'Shared activities completed')+'</div>'+
  '<div class="split">'+panel('Your weekly follow-through',trend||caption('No weekly commitments recorded for you.'))+panel('Partner progress',metric(ratio(partner.completed,partner.commitments),'Recorded commitments completed')+metric(partner.checkins,'Visible check-ins')+metric(ratio(partner.habit_ticks,partner.habit_days),'Tracked habit days ticked')+caption('Based on records visible in this workspace only.'))+'</div>';
}

export function inbox(state) {
  return heading('Inbox',countUnread(state) ? countUnread(state) + ' unread' : 'You’re caught up') +
    panel('Messages',state.data.notices.length ? state.data.notices.map(item =>
      '<article class="inbox-row' + (item.read_at ? '' : ' unread') + '"><div class="row"><strong>' + escape(item.title) + '</strong>'+(item.read_at?'':badge('Unread'))+'</div>'+caption(dateTime(item.created_at)) +
      (item.body ? '<p class="preserve">' + escape(item.body) + '</p>' : '') + '<div class="actions">' +
      button('Open','data-action="notice-open" data-id="' + escape(item.id) + '"','quiet') +
      (item.read_at ? '' : button('Mark read','data-action="notice-read" data-id="' + escape(item.id) + '"','text')) + '</div></article>'
    ).join('') : emptyState('Nothing new in your inbox','Partner notes and plan responses appear here.',link('Go to this week','week/'+state.week,'quiet')));
}

export function settings(state) {
  const prefs = state.data.preferences;
  const emailReady=state.email?.ready===true;
  const calendar=state.calendar;
  const calendarLabels={wednesday:'Wednesday check-in',friday:'Friday review',sunday:'Sunday reflection',activities:'Agreed shared activities',quarter:'Quarterly reviews'};
  const connectionStatus=calendar?.connected?(calendar.error==='reconnect'?'Reconnect required':calendar.error?'Sync will retry':state.calendarQueued?'Sync requested':calendar.lastSync?'Connected':'First sync pending'):'Not connected';
  const calendarPanel=panel('Google Calendar','<div class="integration-status"><span class="status-dot '+(calendar?.connected&&!calendar.error?(calendar.lastSync?'ready':'pending'):'')+'" aria-hidden="true"></span><strong>'+escape(connectionStatus)+'</strong></div>'+(calendar?.connected ? caption(state.calendarQueued?'Sync requested. Status updates automatically while this screen is open.':calendar.error==='reconnect'?'Reconnect to restore automatic synchronization.':calendar.error?'A temporary sync error occurred. Better Weekly will retry.':calendar.lastSync?'Last synced '+new Date(calendar.lastSync).toLocaleString('en-GB',{timeZone:'Africa/Lagos'}):'Your authorization is complete. The first calendar sync is queued.')+
    (calendar.error==='reconnect'?button('Reconnect Google Calendar','data-action="calendar-connect"','quiet'):'')+
    form('calendar-preferences','<fieldset><legend>Events to synchronize</legend>'+Object.entries(calendarLabels).map(([id,label])=>'<label class="checkbox"><input type="checkbox" name="event_types" value="'+id+'"'+(calendar.eventTypes.includes(id)?' checked':'')+'> '+label+'</label>').join('')+'</fieldset>'+field('Reminder before events (minutes; 0 = none)','<input type="number" name="reminder_minutes" min="0" max="1440" required value="'+escape(calendar.reminderMinutes)+'">'),'Save calendar preferences')+
    '<div class="integration-actions actions">'+button('Sync now','data-action="calendar-sync"','quiet')+button('Disconnect','data-action="calendar-disconnect"','text danger')+'</div>' : caption(calendar?.ready?'Connect once to automatically sync your schedule to a dedicated Better Weekly calendar.':'Google Calendar is unavailable right now. Refresh when online.')+(calendar?.ready?button('Connect Google Calendar','data-action="calendar-connect"',''):'')),'settings-calendar');
  const channelInputs = enabled => '<fieldset><legend>Channels</legend>' +
    Object.entries(channelNames).filter(([id])=>id!=='calendar').map(([id,label]) => '<label class="checkbox"><input type="checkbox" name="channels" value="' +
      id + '"' + (enabled.includes(id) ? ' checked' : '') + '> ' + label + '</label>').join('') + '</fieldset>';
  const events = Object.entries(checkinKinds).map(([kind,title]) => {
    const schedule = preferencesFor(prefs,kind);
    return '<details><summary><span>' + escape(title) + '</span><span class="schedule-summary caption">'+escape(schedule.time+' · '+(schedule.channels.map(c=>channelNames[c]??c).join(', ')||'No reminders')+' · '+(prefs?.event_reminders?.[kind]?'Customized':'Default'))+'</span></summary>' + form('event-preferences',hidden('kind',kind) +
      field('Time in Lagos','<input type="time" name="reminder_time" required value="' + escape(schedule.time) + '">') +
      channelInputs(schedule.channels),'Save this schedule') + '</details>';
  }).join('');
  return heading('Settings','Manage your schedule, connected services and notifications') + '<div class="settings-layout"><div class="settings-column">' +
    panel('Default reminders',form('preferences',field('Time in Lagos','<input type="time" name="reminder_time" required value="' +
      escape(prefs?.reminder_time?.slice(0,5) ?? '19:00') + '">') + channelInputs(prefs?.channels ?? defaultReminderChannels) +
      field('Partner’s WhatsApp number','<input name="whatsapp" type="tel" inputmode="tel" placeholder="+234…" value="' +
        escape(prefs?.whatsapp ?? '') + '">'),'Save preferences'),'settings-default') +
    panel('Individual check-in schedules',caption('Set a different reminder time for each check-in.')+events,'settings-schedules') +
    (state.invite?.available?panel('Partner invitation',caption('Your partner has not joined. Send a new single-use code to their reserved email address.')+caption(({accepted:'Last invitation accepted by the email provider.',failed:'The last invitation email could not be sent. Try again later.',sending:'Invitation email is being processed.'})[state.invite.email_status]??'No invitation email status yet.')+button('Send invitation email','data-action="invite-send"','quiet'),'settings-invite'):'') +
    '</div><div class="settings-column">'+calendarPanel +
    panel('Push notifications',state.pushAvailable ? caption(currentPush(state.pushConnected)) + caption(state.pushConnected?'This browser or installed app can receive your reminders.':'Allow notifications in this browser or installed app to receive reminders on this device.') +
      (!state.pushConnected ? button('Enable on this device','data-action="push-on"','quiet') : '') +
      (state.pushConnected ? button('Send a test notification','data-action="push-test"','quiet') + button('Turn off on this device','data-action="push-off"','text')+deliveryStatus(state.pushTest,'push') : '') : caption(state.pushReason||'Push notifications need an online connection to check availability.'),'settings-phone') +
    panel('Email reminders',emailReady ? '<div class="integration-status"><span class="status-dot ready" aria-hidden="true"></span><strong>Email service available</strong></div>'+caption('Reminders go to '+(state.user?.email??'your account email')+'. Select Email in your reminder preferences to receive them.')+deliveryStatus(state.email,'email') + '<div class="actions">'+button('Send test email','data-action="email-test"','quiet')+button('Check delivery status','data-action="email-status"','text')+'</div>' : caption(state.email?'Email reminders are temporarily unavailable.':'Email availability could not be checked. Refresh when online.'),'settings-email') + '</div></div>';
}

export function priority(state) {
  const item = state.data.detail;
  if (!item) return heading('Priority unavailable','This priority could not be opened.') + link('Back to week','week');
  const owner = item.owner_id === state.user.id;
  const monthly = state.data.monthly.find(goal => goal.id === item.monthly_goal_id);
  const annual = state.data.annual.find(goal => goal.id === monthly?.annual_goal_id);
  const related = state.data.priorities.filter(task => task.id !== item.id);
  const id = hidden('id',item.id);
  let actions = '';
  if (owner && item.slot != null) {
    actions = form('priority-edit',id + field('Priority title','<input name="title" required maxlength="160" value="' + escape(item.title) + '">') +
      field('Monthly goal','<select name="monthly">' + state.data.monthly.filter(goal => goal.owner_id === state.user.id)
        .map(goal => option(goal.id,goal.title,goal.id === item.monthly_goal_id)).join('') + '</select>') +
      field('Status','<select name="status">' + ['on_track','blocked','done']
        .map(status => option(status,statusLabels[status],status === item.status)).join('') + '</select>') +
      field('Blocker',textArea('blocker',item.blocker)),'Save priority');
    if (['on_track','blocked'].includes(item.status)) actions += '<details open><summary>Unfinished priority · choose next step</summary>' +
      actionForm('carry',id,'Carry forward') +
      actionForm('break_down',id + field('Smaller next step','<input name="title" maxlength="160" required>'),'Break down') +
      actionForm('drop',id,'Drop priority') + '</details>';
  }
  const flag = related.length ? '<details><summary>Suggest a link to another priority</summary>' + actionForm('flag_link',
    id + field('Related priority','<select name="target" required>' +
    related.map(task => option(task.id,task.title)).join('') + '</select>'),'Suggest link') + '</details>' : '';
  const links = state.data.links.filter(entry => [entry.source_id,entry.target_id].includes(item.id) && entry.status !== 'declined').map(entry => {
    const destination = entry.source_id === item.id ? entry.target_id : entry.source_id;
    const name = related.find(task => task.id === destination)?.title ?? 'Related priority';
    return '<div class="inbox-row">' + link(name,'priority/' + destination,'text') + caption(entry.status === 'pending' ? 'Awaiting confirmation' : 'Confirmed link') +
      (entry.status === 'pending' && entry.owner_id !== state.user.id ?
        actionForm('confirm_link',hidden('id',entry.id),'Confirm link') +
        actionForm('decline_link',hidden('id',entry.id),'Decline link') : '') + '</div>';
  }).join('');
  return heading(escape(item.title),[who(state,item),monthly?.title,annual?.title].filter(Boolean).join(' · ')) +
    '<div class="actions">' + link('Back to week','week/' + item.week_start,'text') +
    link('Back to Reviews','progress/' + (state.lastReviewWeek ?? item.week_start),'text') + '</div><div class="split">' +
    panel('Priority details',badge(statusLabels[item.status]) + (item.blocker ? caption(item.blocker) : '') + actions) +
    panel('Commitment history',(item.predecessor_id ? link('Previous commitment','priority/' + item.predecessor_id,'text') : '') +
      (state.data.history.length ? state.data.history.map(entry => '<div class="inbox-row"><strong>' + escape(entry.title) +
        '</strong>' + caption([statusLabels[entry.status],entry.blocker,completedDate.format(new Date(entry.edit_time ?? entry.recorded_at))].filter(Boolean).join(' · ')) +
        (owner && item.slot != null && !state.offline && ['on_track','blocked','done'].includes(entry.status) ?
          button('Restore version','data-action="restore-version" data-id="' + escape(entry.id) + '"','text') : '') +
        '</div>').join('') : caption('No earlier version.')) + links + flag) +
    panel('Send a note',actionForm('nudge',id + field('Note',textArea('note','',500,true)),'Send to partner')) + '</div>';
}

export function sync(state) {
  const pending = queuedEdits(state.user.id);
  const failed = failedEdits(state.user.id);
  return heading('Sync and recovery',state.offline ? 'Offline' : 'Connected') +
    panel('Pending edits',caption(pending.length + ' queued') + caption(state.lastSyncAt?'Last successful data sync: '+dateTime(state.lastSyncAt):'No successful refresh recorded in this session.') + button('Sync now','data-action="refresh"'+(state.offline||!pending.length?' disabled title="'+(state.offline?'Reconnect to sync':'No pending edits')+'"':''),'quiet')) +
    panel('Recover unsent text',failed.length ? failed.map(edit => '<article class="inbox-row">' +
      caption('Couldn’t sync ' + (edit.action === 'priority' ? 'priority' : 'to-do')+' · '+(state.workspaces?.find(w=>w.id===edit.workspace_id)?.label??(edit.workspace_id?'Original workspace unavailable':'Personal to-do')))+caption(edit.recoveryReason||'The change was rejected by the server. Copy the text and apply it again where appropriate.') +
      '<p class="preserve">' + escape([edit.values.title,edit.values.blocker,edit.values.status].filter(Boolean).join('\n') || 'Completion changed') + '</p>' +
      button('Copy text','data-action="copy-recovery" data-recovery="'+escape(JSON.stringify({text:[edit.values.title,edit.values.blocker,edit.values.status].filter(Boolean).join('\n')||'Completion changed'}))+'"','quiet')+button('Dismiss','data-action="dismiss-sync" data-id="' + escape(edit.id) + '"','text') + '</article>').join('') : emptyState('No failed edits to recover.','Your saved changes are in good shape.'));
}

function goalDecisionCard(state) {
  const owned = state.data.annual.filter(goal => goal.owner_id === state.user.id);
  const decisions = state.data.decisions.filter(item=>item.owner_id===state.user.id).map(item => '<div class="inbox-row"><strong>' +
    escape(item.new_title) + '</strong>' + caption('Previously: ' + item.earlier_title) +
    (item.note ? '<p class="preserve">' + escape(item.note) + '</p>' : '') + '</div>').join('');
  return decisions + (owned.length ? '<details><summary>Edit an annual goal</summary>' +
    form('goal-decision',field('Annual goal','<select name="goal" aria-label="Annual goal" required>' +
      owned.map(goal => option(goal.id,goal.title)).join('') + '</select>') +
      field('Revised goal','<input name="title" maxlength="160" required>') +
      field('Reason',textArea('note','')),'Save goal changes') + '</details>' : caption('Add an annual goal first.'));
}
