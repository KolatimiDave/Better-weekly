import { failedEdits, queuedEdits } from './offline.js';
import { channelNames, currentPush, preferencesFor, defaultReminderChannels } from './reminders.js';
import { navigation } from './navigation.js';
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
 const own=state.data.annual.filter(g=>g.owner_id===state.user.id),scope=state.goalScope==='partner'?'partner':'own';
 const annual=state.data.annual.filter(g=>(scope==='own')===(g.owner_id===state.user.id)),monthly=state.data.monthly.filter(g=>(scope==='own')===(g.owner_id===state.user.id));
 const categories=state.data.categories??[],reflections=state.data.goalReflections??[],category=id=>categories.find(c=>c.id===id),categoryLabel=id=>category(id)?.name??'Uncategorised';
 const statusText={not_started:'Not started',in_progress:'In progress',at_risk:'At risk',completed:'Completed'},statusBadge=s=>badge(statusText[s]??'Not started',s==='completed'?'green':s==='at_risk'?'warm':'');
 const bar=n=>'<div class="goal-progress" role="progressbar" aria-valuenow="'+Math.max(0,Math.min(100,Number(n)||0))+'" aria-valuemin="0" aria-valuemax="100"><span style="width:'+Math.max(0,Math.min(100,Number(n)||0))+'%"></span></div>';
 const catOptions=(selected='')=>'<option value="">'+(categories.some(c=>c.owner_id===state.user.id)?'No category':'No categories yet')+'</option>'+categories.filter(c=>c.owner_id===state.user.id).map(c=>option(c.id,c.name,c.id===selected)).join('');
 const categoryField=(selected='')=>'<div class="goal-category-entry">'+field('Category','<select name="category_id">'+catOptions(selected)+'</select>')+(!categories.some(c=>c.owner_id===state.user.id)?button('Create category','data-action="focus-categories"','text'):'')+'</div>';
 const minimiseControl=label=>'<div class="goal-action-editor-top"><strong>'+escape(label)+'</strong><button class="goal-minimise" type="button" data-action="goal-editor-minimise" aria-label="Minimise '+escape(label.toLowerCase())+'" title="Minimise editor"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg></button></div>';
 const reflectionBlock=(g,k)=>{const rows=reflections.filter(r=>k==='annual'?r.annual_goal_id===g.id:r.monthly_goal_id===g.id).slice(0,3);return (rows.length?'<div class="goal-reflection-list">'+rows.map(r=>'<p><span>'+escape(r.author_id===state.user.id?'You':partnerName(state))+' · '+escape(new Date(r.created_at).toLocaleDateString('en-GB'))+'</span>'+escape(r.body)+'</p>').join('')+'</div>':'')+(scope==='own'||g.is_shared?'<details class="goal-reflection"><summary><span class="goal-action-icon" aria-hidden="true">✎</span> Add a comment</summary><div class="goal-action-editor goal-comment-editor">'+minimiseControl('Add a comment')+form('goal-reflection',hidden('kind',k)+hidden('goal_id',g.id)+field('Comment','<textarea name="body" rows="3" maxlength="1200" placeholder="Write an update…" required></textarea>'),'Post comment')+'</div></details>':'');};
 const manageBlock=(g,k)=>scope==='own'?'<details class="goal-manage"><summary><span class="goal-action-icon" aria-hidden="true">↗</span> Update progress</summary><div class="goal-action-editor goal-progress-editor">'+minimiseControl('Update progress')+form('goal-update',hidden('kind',k)+hidden('id',g.id)+(k==='annual'&&monthly.some(x=>x.annual_goal_id===g.id)?'':'<div class="goal-progress-field">'+field('Progress','<div class="goal-progress-control"><input type="range" name="progress" min="0" max="100" step="5" value="'+Number(g.progress??0)+'" aria-label="Progress" aria-valuetext="'+Number(g.progress??0)+'% complete"><output class="goal-progress-value">'+Number(g.progress??0)+'%</output></div>')+'</div>')+'<div class="goal-editor-row">'+field('Status','<select name="status">'+Object.entries(statusText).map(([x,l])=>option(x,l,x===(g.status??'not_started'))).join('')+'</select>')+field('Category','<select name="category_id">'+catOptions(g.category_id)+'</select>')+'</div>'+'<label class="goal-share"><input type="checkbox" name="is_shared" value="true" '+(g.is_shared?'checked':'')+' aria-label="Share with my partner (on by default)"> Share with partner</label>','Save progress')+'</div></details>':'';
 const node=(g,k)=>{const cat=category(g.category_id),p=Number(g.progress??0);return '<div class="goal goal-node goal-node-'+k+'"><div class="goal-node-copy"><span class="goal-node-kicker">'+(k==='annual'?'<strong>Annual · '+escape(g.year)+'</strong>':'<em>'+escape(monthName(g.month))+'</em>')+'</span><strong>'+escape(g.title)+'</strong><div class="goal-node-meta">'+badge(who(state,g))+'<span class="goal-category-chip '+escape(cat?.colour??'')+'">'+escape(categoryLabel(g.category_id))+'</span>'+statusBadge(g.status)+'</div>'+bar(p)+'<small>'+p+'% complete</small></div>'+(scope==='own'?'<div class="goal-node-actions"><button class="btn quiet goal-delete" type="button" data-action="goal-delete" data-kind="'+k+'" data-id="'+escape(g.id)+'">Delete</button>'+manageBlock(g,k)+reflectionBlock(g,k)+'</div>':(g.is_shared?'<div class="goal-node-actions">'+reflectionBlock(g,k)+'</div>':''))+'</div>';};
 const diagram=annual.map(a=>{const months=monthly.filter(g=>g.annual_goal_id===a.id).sort((x,y)=>String(x.month).localeCompare(String(y.month)));const p=months.length?Math.round(months.reduce((s,g)=>s+Number(g.progress??0),0)/months.length):Number(a.progress??0);return '<article class="goal-branch">'+node({...a,progress:p},'annual')+(months.length?'<div class="goal-children">'+months.map(g=>'<div class="goal-month-branch">'+node(g,'monthly')+'</div>').join('')+'</div>':'<p class="goal-no-steps">No monthly steps linked yet.</p>')+'</article>';}).join('');
 const effective=g=>{const children=monthly.filter(x=>x.annual_goal_id===g.id);return children.length?Math.round(children.reduce((s,x)=>s+Number(x.progress??0),0)/children.length):Number(g.progress??0);};const all=[...annual,...monthly],total=all.length,completed=all.filter(g=>g.status==='completed'||effective(g)>=100).length,average=total?Math.round(all.reduce((s,g)=>s+effective(g),0)/total):0,atRisk=all.filter(g=>g.status==='at_risk').length;
 const overview='<section class="goal-overview"><div><span>All goals</span><strong>'+total+'</strong></div><div><span>Completed</span><strong>'+completed+'</strong></div><div><span>Average progress</span><strong>'+average+'%</strong></div><div><span>Need attention</span><strong>'+atRisk+'</strong></div></section>';
 const allRows=[...annual.map(g=>({...g,progress:effective(g),kind:'Annual',date:String(g.year)})),...monthly.map(g=>({...g,kind:'Monthly',date:monthName(g.month)}))].sort((a,b)=>b.date.localeCompare(a.date));const search=(state.goalSearch??'').trim().toLowerCase(),rows=allRows.filter(g=>((state.goalTypeFilter??'all')==='all'||state.goalTypeFilter===g.kind)&&((state.goalCategoryFilter??'all')==='all'||state.goalCategoryFilter===g.category_id)&&((state.goalStatusFilter??'all')==='all'||state.goalStatusFilter===(g.status??'not_started'))&&(!search||(g.title+' '+categoryLabel(g.category_id)).toLowerCase().includes(search)));
 const register='<section class="panel goal-register"><div class="goal-section-heading"><div><h2>Goal register</h2></div><span class="caption">'+rows.length+' goals</span></div><div class="goal-filters"><input id="goal-search" type="search" placeholder="Search goals…" value="'+escape(state.goalSearch??'')+'"><select id="goal-type-filter" aria-label="Filter by type">'+[['all','Types'],['Annual','Annual'],['Monthly','Monthly']].map(([x,l])=>option(x,l,(state.goalTypeFilter??'all')===x)).join('')+'</select><select id="goal-category-filter" aria-label="Filter by category">'+option('all','Categories',(state.goalCategoryFilter??'all')==='all')+categories.map(x=>option(x.id,x.name,(state.goalCategoryFilter??'all')===x.id)).join('')+'</select><select id="goal-status-filter" aria-label="Filter by status">'+[['all','Status'],...Object.entries(statusText)].map(([x,l])=>option(x,l,(state.goalStatusFilter??'all')===x)).join('')+'</select></div><div class="goal-table-wrap"><table class="goal-table"><thead><tr><th>Goal</th><th>Type</th><th>Category</th><th>Progress</th><th>Status</th><th>Owner</th></tr></thead><tbody id="goal-register-rows">'+rows.map(g=>'<tr data-goal-row data-type="'+g.kind+'" data-category="'+escape(g.category_id??'')+'" data-status="'+escape(g.status??'not_started')+'" data-search="'+escape((g.title+' '+categoryLabel(g.category_id)).toLowerCase())+'"><td><strong>'+escape(g.title)+'</strong><small>'+escape(g.date)+'</small></td><td>'+g.kind+'</td><td>'+escape(categoryLabel(g.category_id))+'</td><td><div class="goal-table-progress">'+bar(g.progress??0)+'<small>'+Number(g.progress??0)+'%</small></div></td><td>'+escape(statusText[g.status]??'Not started')+'</td><td>'+escape(who(state,g))+'</td></tr>').join('')+'</tbody></table><p class="caption goal-register-empty" hidden>No goals match these filters.</p></div></section>';
 const theme = state.data.preferences;
 const themeYear = new Date().getFullYear();
 const themeEditor = '<section class="panel goal-theme-editor"><div class="goal-theme-editor-content"><div class="goal-section-heading"><h2>Theme of the Year</h2></div>'+form('theme-of-year',hidden('year',themeYear)+field('Theme','<input name="phrase" maxlength="120" required value="'+escape(theme?.theme_year===themeYear?theme?.theme_of_year??'':'')+'">'),'Save')+'</div></section>';
 const manager=scope==='own'?'<details class="goal-category-menu" id="goal-category-menu"><summary aria-label="Menu" title="Menu"><svg class="goal-menu-open-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg><svg class="goal-menu-close-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg><span>Menu</span></summary><div class="goal-category-menu-body"><div class="goal-section-heading"><h2>Labels</h2></div><div class="goal-category-list">'+(categories.filter(g=>g.owner_id===state.user.id).map(g=>'<form data-form="category-edit" class="goal-category-item"><input type="hidden" name="id" value="'+escape(g.id)+'"><input name="name" value="'+escape(g.name)+'" maxlength="48" required><select name="colour">'+['purple','teal','amber','blue','rose'].map(x=>option(x,x,x===g.colour)).join('')+'</select><button class="btn quiet" type="submit">Save</button><button class="btn text" type="button" data-action="category-delete" data-id="'+escape(g.id)+'">Delete</button></form>').join('')||'<p class="goal-category-empty">Create first label.</p>')+'</div>'+form('category',field('New category','<input name="name" maxlength="48" required placeholder="e.g. Education">')+field('Colour','<select name="colour">'+['purple','teal','amber','blue','rose'].map(x=>option(x,x)).join('')+'</select>'),'Create category')+'</div></details>':'';
 const year=Number(state.goalYear??new Date().getFullYear());
 const editors=scope==='own'?'<div class="goal-editors"><section class="panel goal-editor-panel goal-editor-annual"><details class="goal-editor" id="annual-goal-editor"><summary><span class="goal-editor-title"><span role="heading" aria-level="2">Add an annual goal</span></span><span class="goal-editor-plus"><svg class="goal-expand-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg><svg class="goal-collapse-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg></span></summary>'+form('annual',field('Goal',titleInput)+field('Year','<input type="number" name="year" required min="2000" max="2200" value="'+year+'">')+categoryField()+'<label class="goal-share"><input type="checkbox" name="is_shared" value="true" checked aria-label="Share with my partner (on by default)"> Share with partner</label>','Add annual goal')+'</details></section><section class="panel goal-editor-panel goal-editor-monthly"><details class="goal-editor" id="monthly-goal-editor"><summary><span class="goal-editor-title"><span role="heading" aria-level="2">Add a monthly goal</span></span><span class="goal-editor-plus">+</span></summary>'+(own.length?form('monthly',field('Goal',titleInput)+field('Month','<input type="month" name="month" required value="'+String(state.week).slice(0,7)+'">')+field('Annual goal','<select name="annual" required>'+own.map(g=>option(g.id,g.title)).join('')+'</select>')+field('Category','<select name="category_id">'+catOptions()+'</select>')+'<label class="goal-share"><input type="checkbox" name="is_shared" value="true" checked> Share with my partner (on by default)</label>','Add monthly goal'):caption('Add an annual goal first.'))+'</details></section></div>':'';
 return '<header class="heading goals-heading"><div><h1>Goals</h1></div>'+(manager||'')+'</header>'+scopeTabs(state,'goal-scope',scope,false)+overview+editors+'<section class="panel goal-map-panel"><div class="goal-section-heading"><h2>Goal path</h2></div>'+(diagram||emptyState('Start with an annual goal','Create your first annual goal, then add monthly steps.',scope==='own'?button('Create your first annual goal','data-action="focus-annual"','quiet'):''))+'</section>'+register+(scope==='own'?themeEditor:'')+(scope==='own'&&own.length?panel('Manage annual goals',goalDecisionCard(state)):'');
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

function goalAtAGlance(state,scope) {
 const year=Number(state.goalYear??new Date().getFullYear());
 const monthly=(state.data.monthly??[]).filter(g=>(scope==='own')===(g.owner_id===state.user.id));
 const yearMonthly=monthly.filter(g=>String(g.month).slice(0,4)===String(year));
 return '<section class="panel goal-timeline review-goal-timeline"><div class="goal-section-heading"><div><h2>At a glance</h2><p class="caption">Monthly goal activity across '+year+'</p></div><select id="goal-year" aria-label="Timeline year">'+[year-1,year,year+1].map(y=>option(y,y,y===year)).join('')+'</select></div><div class="goal-month-timeline">'+Array.from({length:12},(_,i)=>{const key=year+'-'+String(i+1).padStart(2,'0'),items=yearMonthly.filter(g=>String(g.month).slice(0,7)===key);return '<div class="goal-month-cell"><span>'+new Intl.DateTimeFormat('en',{month:'short'}).format(new Date(Date.UTC(year,i,1)))+'</span><strong>'+items.length+'</strong><small>'+items.filter(g=>g.status==='completed'||Number(g.progress)>=100).length+' done</small><div class="goal-month-dots">'+items.slice(0,4).map(g=>'<i class="'+(g.status==='completed'?'done':g.status==='at_risk'?'risk':'')+'"></i>').join('')+'</div></div>';}).join('')+'</div></section>';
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
  return refreshHeading('Progress and blockers',weekLabel(state.week),'Refresh progress and blockers') + reviewNav(state,'progress') + scopes + weekControls(false) + goalAtAGlance(state,scope) +
    '<section class="panel review-overview"><div class="row"><h2>This week</h2>'+badge(labels[scope])+'</div>'+metric+'</section>'+
    '<div class="split review-grid"><section class="panel"><h2>Blockers</h2><h3>Open blockers</h3>'+open+'<h3>Recurring blockers</h3>'+blockers({...state,scope})+'</section>'+
    panel('Weekly follow-through',caption('Up to four weeks of recorded priorities. Dropped priorities are excluded.')+history)+'</div>';
}

const completedDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric',
});


export {todos,todoOpen,todoHistory} from './todo-view.js';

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
  const unread = countUnread(state);
  const controls = unread ? '<div class="inbox-toolbar">' + button('Mark all as read','data-action="notice-read-all"','quiet') + caption(unread + ' unread message' + (unread===1?'':'s')) + '</div>' : '';
  return heading('Inbox',unread ? unread + ' unread' : 'You’re caught up') +
    panel('Messages',controls + (state.data.notices.length ? state.data.notices.map(item => {
      const reactions = ['❤️','👍','😂','🎉','🙏','👀'];
      const reactionButtons = item.related_notice_id ? '' : '<div class="inbox-reactions" role="group" aria-label="React to ' + escape(item.title) + '">' +
        reactions.map(emoji => '<button type="button" class="inbox-reaction' + (item.reaction===emoji?' selected':'') + '" data-action="notice-react" data-id="' + escape(item.id) + '" data-value="' + emoji + '" aria-label="React ' + emoji + '" aria-pressed="' + (item.reaction===emoji) + '" title="' + emoji + '">' + emoji + '</button>').join('') +
        (item.reaction ? button('Clear','data-action="notice-react" data-id="' + escape(item.id) + '" data-value=""','text') : '') + '</div>';
      if (item.title === 'Your Theme of the Year') {
        return '<article class="inbox-row theme-reminder-card' + (item.read_at ? ' read' : ' unread') + '"><div class="theme-reminder-orbit" aria-hidden="true"><span>✦</span></div><div class="theme-reminder-content"><p class="theme-reminder-kicker">A MOMENT TO RESET</p><div class="theme-reminder-heading"><h3>Your year. Your intention.</h3>'+(item.read_at?'':badge('Unread'))+'</div><p class="theme-reminder-prompt">Take a moment to reconnect with what matters most this year.</p><blockquote>“'+escape(item.body||'')+'”</blockquote><div class="theme-reminder-footer">'+caption(dateTime(item.created_at))+button('Revisit your theme','data-action="notice-open" data-id="'+escape(item.id)+'"','quiet')+'</div></div></article>';
      }
      return '<article class="inbox-row' + (item.read_at ? '' : ' unread') + '"><div class="row"><strong>' + escape(item.title) + '</strong>'+(item.read_at?'':badge('Unread'))+'</div>'+caption(dateTime(item.created_at)) +
        (item.body ? '<p class="preserve">' + escape(item.body) + '</p>' : '') + reactionButtons + '<div class="actions">' +
        button('Open','data-action="notice-open" data-id="' + escape(item.id) + '"','quiet') +
        (item.read_at ? '' : button('Mark read','data-action="notice-read" data-id="' + escape(item.id) + '"','text')) + '</div></article>';
    }).join('') : emptyState('Nothing new in your inbox','Partner notes and plan responses appear here.',link('Go to this week','week/'+state.week,'quiet'))));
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
