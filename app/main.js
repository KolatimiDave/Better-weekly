import './install.js';
import {createFeedback,captureDisclosures,restoreDisclosures} from './feedback.js';
import {calendarAction,readCalendarCallback} from './google-calendar.js';
let calendarCallback=readCalendarCallback();
import { clearAccountDrafts, clearCheckinDraft, readCheckinForm, saveCheckinDraft } from './checkin-draft.js';
import { authStorageKey, commitGoalDecision, loadWeek, redeemInvite, removeTodo, saveRecord, supabase, workspaceAction } from './data.js';
import { activeOfflineKey, cachedWorkspace, clearFailedEdit, clearWorkspace, flushEdits, offlineUser, projectEdits, queueEdit, queuedEdits, rememberWorkspace, restoreVersion } from './offline.js';
import { calendarFile, preferencesFor, setPush, pushStatus, testPush } from './reminders.js';
import { saveTodoSort } from './todo.js';
import { lagosWeek, moveWeek, quarterStart, validDate, weekLabel } from './week.js';
import { activity, checkins, goals, inbox, priority, progress, quarter, settings, shell, signIn, signUp, sync, todoHistory, todos, weekPage, wrapped } from './views.js';

const root = document.getElementById('app');
const announcement = document.getElementById('announcement');
const feedback=createFeedback(root,announcement);
let renderedRoute=null,renderedOwner=null;
const pages = { week: weekPage, todos, goals, checkins, progress, inbox, activity, priority, quarter, wrapped, settings, sync };
const state = { user: null, data: null, week: lagosWeek(), scope: 'own', todoSearch: '', offline: false };
let requestVersion = 0;
let busy = false;
const installedLaunch = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const launchReady = installedLaunch
  ? new Promise(resolve => setTimeout(resolve, 950))
  : Promise.resolve();


function message(text, error = false) {
  feedback.show(text,error);
}

function page() {
  const [name] = location.hash.slice(1).split('/');
  return Object.hasOwn(pages, name) ? name : 'week';
}

function draw() {
  const sameView=renderedRoute===location.hash&&renderedOwner===state.user?.id;
  const open=sameView?captureDisclosures(root):new Set();
  const previousScroll=window.scrollY;
  feedback.detach();
  if (!supabase) {
    root.innerHTML = signIn('The private workspace hasn’t been connected yet.', false);
  } else if (!state.user) {
    root.innerHTML = location.hash === '#signup' ? signUp() : signIn();
  } else if (!state.data) {
    root.innerHTML = shell(state, page(), '<section class="panel"><h1>Workspace setup</h1><p>Your account needs to be paired before you can open Better Weekly.</p></section>', weekLabel);
  } else {
    const current = page();
    const pending = queuedEdits(state.user.id).length;
    const status = state.offline || pending ? '<p class="connection-state" role="status">' +
      (state.offline ? 'Offline' : 'Sync pending') + (pending ? ' · ' + pending + (pending === 1 ? ' edit queued' : ' edits queued') : '') +
      '</p>' : '';
    root.innerHTML = shell(state, current, status + pages[current](state), weekLabel);
  }
  renderedRoute=location.hash;renderedOwner=state.user?.id;
  restoreDisclosures(root,open);
  feedback.place();
  if(sameView)window.scrollTo(0,previousScroll);
}

function routeContext() {
  const [screen, reference, kind] = location.hash.slice(1).split('/');
  if (['week','activity','checkins','progress','quarter','wrapped'].includes(screen) && validDate(reference)) {
    state.week = screen === 'quarter' && new Date(reference + 'T00:00:00Z').getUTCDay() !== 1
      ? lagosWeek(new Date(reference + 'T12:00:00Z')) : reference;
    if (screen === 'quarter') state.reviewPeriod = quarterStart(reference);
  }
  state.routeKind = screen === 'checkins' && ['wednesday','friday','sunday'].includes(kind) ? kind : null;
  return screen === 'priority' && /^[0-9a-f-]{36}$/i.test(reference ?? '') ? reference : undefined;
}

async function refresh() {
  const priorityId = routeContext();
  const version = ++requestVersion;
  if (!state.user) {
    state.data = null;
    await launchReady;
    if (version === requestVersion) draw();
    return;
  }
  const account = state.user;
  try {
    if (!navigator.onLine) throw new Error('Offline');
    const rejected = queuedEdits(account.id).length ? await flushEdits(supabase,account.id) : 0;
    const [data] = await Promise.all([loadWeek(supabase, account.id, state.week, priorityId,page() === 'quarter' ? (state.reviewPeriod ?? quarterStart(state.week)) : undefined), launchReady]);
    if (version !== requestVersion) return;
    state.offline = false;
    state.data = data;
    if(page()==='settings' && data){
      const [status,calendar]=await Promise.all([pushStatus(supabase).catch(()=>({available:false,connected:false})),calendarAction(supabase,'status').catch(()=>({ready:false,connected:false}))]);
      if(version!==requestVersion)return;
      state.pushAvailable=status.available;state.pushConnected=status.connected;state.calendar=calendar;
    }
    if (data) rememberWorkspace(account,state.week,data);
    draw();
    if (rejected) message('Some edits need attention. Open Sync and recovery to retrieve them.',true);
  } catch (error) {
    if (version !== requestVersion) return;
    const expired = error.status === 401 || ['PGRST301','PGRST303','session_not_found'].includes(error.code);
    if (expired) {
      clearAccountDrafts(account.id);
      clearWorkspace(account.id);
      state.user = null;
      state.data = null;
      state.offline = false;
      await supabase.auth.signOut({scope:'local'}).catch(() => {});
      if (authStorageKey) localStorage.removeItem(authStorageKey);
      draw();
      message('Your session ended. Sign in again to reopen your workspace.',true);
      return;
    }
    const authorized = error.status !== 403 && error.code !== '42501';
    state.data = authorized ? cachedWorkspace(account.id,state.week,priorityId) : null;
    if (state.data) {
      state.offline = true;
      draw();
      return;
    }
    root.innerHTML = shell(state, page(), '<section class="panel"><h1>Couldn’t load this week</h1><p>Connect to the internet to load a week you haven’t opened before.</p><button data-action="refresh" class="btn">Try again</button></section>', weekLabel);
  }
}

async function saveOrQueue(action,table,values,id) {
  if (state.offline || !navigator.onLine) {
    const edit = queueEdit(state.user.id,action,id,values);
    state.offline = true;
    state.data = projectEdits(state.data,[edit]);
    return;
  }
  await saveRecord(supabase,table,values,id);
}

async function route(event) {
  message('');
  const oldWeek = state.week;
  if (event?.oldURL && new URL(event.oldURL).hash.startsWith('#progress')) state.lastReviewWeek = oldWeek;
  const priorityId = routeContext();
  if (state.user && (oldWeek !== state.week || ['activity','quarter','inbox','settings'].includes(page()) ||
      (page() === 'priority' && priorityId !== state.data?.detail?.id))) {
    await refresh();
  } else {
    draw();
  }
  root.querySelector('main')?.focus({ preventScroll: true });
  if(event?.oldURL&&new URL(event.oldURL).hash!==location.hash)window.scrollTo(0,0);
}

function nextSlot() {
  const slots = state.data.priorities.filter(item =>
    item.week_start === state.week && item.owner_id === state.user.id && item.slot != null).map(item => item.slot);
  return [1, 2, 3].find(slot => !slots.includes(slot));
}

async function handleForm(form) {
  const fields = new FormData(form);
  const mode = form.dataset.form;
  const field = (name) => String(fields.get(name) ?? '').trim();

  if (mode === 'signin' || mode === 'signup') {
    const credentials = { email: field('email'), password: String(fields.get('password')) };
    if (mode === 'signup') {
      await redeemInvite(supabase, { ...credentials, name: field('name'), code: field('code') });
    }
    const { data, error } = await supabase.auth.signInWithPassword(credentials);
    if (error) {
      if (mode === 'signup') {
        location.hash = '#week';
        setTimeout(() => message('Your account is ready. Sign in with the password you just chose.'), 0);
        return;
      }
      throw error;
    }
    state.user = data.user;
    await refresh();
    if (mode === 'signup') location.hash = '#week';
    message('');
    return;
  }

  if ((state.offline || !navigator.onLine) && !['priority-edit','todo-add','todo-edit'].includes(mode)) {
    throw new Error('Reconnect to make this change.');
  }
  const shared = { workspace_id: state.data.membership.workspace_id, owner_id: state.user.id };
  switch (mode) {
    case 'workspace-action': {
      const payload = Object.fromEntries([...fields].filter(([key,value]) => key !== 'action' && String(value).trim()));
      await workspaceAction(supabase,field('action'),payload);
      break;
    }
    case 'priority-edit':
      await saveOrQueue('priority','weekly_priorities',{
        title:field('title'),monthly_goal_id:field('monthly'),status:field('status'),blocker:field('blocker'),
      },field('id'));
      break;
    case 'habit': {
      const existing = state.data.habits.find(item => item.owner_id === state.user.id);
      const values = {title:field('title')};
      await saveRecord(supabase,'weekly_habits',existing ? values : {
        ...shared,...values,week_start:state.week,
      },existing?.id);
      break;
    }
    case 'goal-decision':
      await commitGoalDecision(supabase,{goal:field('goal'),quarter:state.reviewPeriod ?? quarterStart(state.week),
        revised_title:field('title'),reason:field('note')});
      break;
    case 'quarter-review': {
      const period = state.reviewPeriod ?? quarterStart(state.week);
      const existing = state.data.reviews.find(item => item.owner_id === state.user.id && item.period === period);
      const values = {progress:field('progress'),lessons:field('lessons'),adjustment:field('adjustment')};
      await saveRecord(supabase,'quarter_reviews',existing ? values : {...shared,...values,period},existing?.id);
      break;
    }
    case 'schedule': {
      const existing = state.data.schedule.find(item => item.kind === field('kind'));
      const values = {scheduled_for:field('date')};
      await saveRecord(supabase,'schedule_overrides',existing ? values : {
        ...shared,...values,kind:field('kind'),week_start:state.week,
      },existing?.id);
      break;
    }
    case 'calendar-preferences': {
      await calendarAction(supabase,'preferences',{eventTypes:fields.getAll('event_types'),reminderMinutes:Number(field('reminder_minutes'))});
      break;
    }
    case 'event-preferences':
    case 'preferences': {
      const existing = state.data.preferences;
      const values = mode === 'event-preferences' ? {event_reminders:{...existing?.event_reminders,
        [field('kind')]:{time:field('reminder_time'),channels:fields.getAll('channels')},
      }} : {reminder_time:field('reminder_time'),channels:fields.getAll('channels'),
        whatsapp:field('whatsapp').replace(/[+ ()-]/g,'')};
      await saveRecord(supabase,'workspace_preferences',existing ? values : {...shared,...values},existing?.id);
      break;
    }
    case 'todo-add':
      await saveOrQueue('todo-add','daily_todos',{ ...shared,title:field('title') });
      break;
    case 'todo-edit':
      await saveOrQueue('todo-edit','daily_todos',{title:field('title')},field('id'));
      break;
    case 'todo-remove':
      await removeTodo(supabase, field('id'));
      break;
    case 'annual':
      await saveRecord(supabase, 'annual_goals', {
        ...shared, title: field('title'), year: Number(field('year')),
      });
      break;
    case 'monthly':
      await saveRecord(supabase, 'monthly_goals', {
        ...shared, title: field('title'), annual_goal_id: field('annual'), month: field('month') + '-01',
      });
      break;
    case 'priority': {
      const slot = nextSlot();
      if (!slot) throw new Error('Your three priority slots are full for this week.');
      await saveRecord(supabase, 'weekly_priorities', {
        ...shared, title: field('title'), monthly_goal_id: field('monthly'), week_start: state.week, slot,
      });
      break;
    }
    case 'checkin': {
      const values = { body: field('body'), shared: true, priority_id: field('priority_id') || null,
        tracking_status:field('tracking_status') || 'on_track',help_needed:field('help_needed') };
      const existing = state.data.checkins.find(item => item.owner_id === state.user.id && item.kind === field('kind'));
      await saveRecord(supabase, 'checkins', existing ? values : {
        ...shared, ...values, week_start: state.week, kind: field('kind'),
      }, existing?.id);
      clearCheckinDraft(state, field('kind'));
      break;
    }
    case 'response':
      await saveRecord(supabase, 'checkin_responses', {
        workspace_id: shared.workspace_id, author_id: state.user.id, checkin_id: field('checkin'), body: field('body'),
      });
      break;
  }
  if (state.offline && ['priority-edit','todo-add','todo-edit'].includes(mode)) {
    draw();
    message('Saved on this device. It will sync after reconnecting.');
  } else {
    await refresh();
    const success={response:'Response sent to your partner.', 'todo-remove':'To-do removed.', 'todo-add':'To-do added.', 'todo-edit':'To-do updated.', annual:'Annual goal added.',monthly:'Monthly goal added.',priority:'Priority added.','priority-edit':'Priority updated.',checkin:'Check-in published to both partners.','quarter-review':'Reflection published to both partners.',preferences:'Reminder preferences saved.','event-preferences':'Check-in schedule saved.','calendar-preferences':'Calendar preferences saved. Sync will apply the changes.',schedule:'Check-in date updated.',habit:'Habit saved.','goal-decision':'Goal adjustment recorded.'};
    message(success[mode]??'Changes saved.');
  }
  if (mode === 'todo-add') root.querySelector('#new-todo')?.focus({ preventScroll: true });
}

root.addEventListener('submit', async event => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (busy) return;
  for (const input of form.querySelectorAll('input[required]:not([type]),textarea[required]')) {
    if (!input.value.trim()) {
      input.setCustomValidity('Enter a value before saving.');
      input.reportValidity();
      return;
    }
  }
  busy = true;
  const button = form.querySelector('button[type="submit"]');
  feedback.begin(form);
  const originalLabel=button.textContent;
  button.disabled = true;button.textContent=form.dataset.form==='signin'?'Signing in…':form.dataset.form==='signup'?'Creating account…':'Saving…';form.setAttribute('aria-busy','true');
  try {
    await handleForm(form);
  } catch (error) {
    if (form.dataset.form === 'signup') {
      const detail = {
        invalid_invite: 'Check the code and email. After five attempts, wait an hour and try again.',
        invalid_input: 'Check your email and use a password of at least 12 characters.',
        account_exists: 'An account is already set up for this email. Try signing in.',
      }[error.code];
      message(detail ?? 'Couldn’t create your account. Please try again.', true);
      return;
    }
    const signInError = form.dataset.form === 'signin';
    const domainError = /^(Reconnect to make this change|Next week is full|Your partner must join first|The activity date must be within its period|Plan changed|It is your partner’s turn|That action is no longer available)/.test(error.message ?? '');
    message(signInError ? 'Couldn’t sign in. Check your credentials and connection.' :
      domainError ? error.message : error.code === '23505' ? 'This week changed in another view. Refresh the week and try again.' :
      'Couldn’t save. Your form is still here. Please try again.', true);
  } finally {
    busy = false;
    button.disabled = false;button.textContent=originalLabel;form.removeAttribute('aria-busy');
  }
});

root.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || busy) return;
  const { action, id, value } = button.dataset;
  const scope = {scope:'scope','week-scope':'weekScope','goal-scope':'goalScope'}[action];
  if (scope) {
    state[scope] = value;
    draw();
    root.querySelector('[data-action="' + action + '"][data-value="' + value + '"]')?.focus();
    return;
  }
  busy = true;
  feedback.begin(button);
  const originalLabel=button.textContent;
  button.disabled = true;
  const pendingLabel={'calendar-connect':'Connecting…','calendar-sync':'Requesting sync…','calendar-disconnect':'Disconnecting…','push-on':'Enabling…','push-off':'Disabling…','push-test':'Sending…','refresh':'Refreshing…','restore-version':'Restoring…'}[action];
  if(pendingLabel){button.textContent=pendingLabel;button.setAttribute('aria-busy','true');}
  try {
    if (action === 'plan-priority') {
      state.weekScope='own';
      draw();
      const editor=root.querySelector('#add-priority');
      if(editor){editor.open=true;editor.querySelector('input')?.focus();}
    } else if (action === 'open-quarter-review' || action === 'open-quarter-plan') {
      const target=root.querySelector(action==='open-quarter-review'?'#quarter-draft':'#quarter-plan');
      if(target){target.open=true;target.querySelector('summary')?.focus();target.scrollIntoView({block:'nearest'});}
    } else if (action === 'signout') {
      const userId = state.user.id;
      if (queuedEdits(userId).length && !window.confirm('Sign out and remove unsynced edits from this device?')) return;
      try { await setPush(supabase,state,false); } catch {}
      const { error } = await supabase.auth.signOut({scope:'local'});
      if (error && navigator.onLine) throw error;
      if (error && authStorageKey) localStorage.removeItem(authStorageKey);
      clearAccountDrafts(userId);
      clearWorkspace(userId);
      state.user = null;
      state.pushAvailable=false;state.pushConnected=false;state.calendar=null;
      state.todoSearch = '';
      await refresh();
    } else if (action === 'week') {
      state.reviewPeriod = null;
      location.hash = '#' + page() + '/' + moveWeek(state.week, Number(value));
    } else if (action === 'push-on' || action === 'push-off') {
      await setPush(supabase,state,action === 'push-on');
      state.pushConnected = action === 'push-on';
      draw();
      message(action === 'push-on' ? 'Phone push is enabled on this device.' : 'Phone push is off on this device.');
    } else if(action==='push-test'){
      await testPush(supabase);
      message('Test notification queued. Keep notifications enabled on this device.');
    } else if(action==='calendar-connect'){
      const result=await calendarAction(supabase,'start');
      const target=new URL(result.url);
      if(target.origin!=='https://accounts.google.com')throw new Error('Invalid authorization destination.');
      location.assign(target.href);
    } else if(action==='calendar-sync'){
      await calendarAction(supabase,'sync');
      await refresh();message('Calendar sync requested. Changes will appear after the next sync.');
    } else if(action==='calendar-disconnect'){
      if(!window.confirm('Disconnect Google Calendar? Existing calendar events will stay in Google Calendar.'))return;
      await calendarAction(supabase,'disconnect');await refresh();message('Google Calendar disconnected.');
    } else if (action === 'calendar') {
      const day = state.data.schedule.find(row => row.kind === value)?.scheduled_for || button.dataset.date;
      const time = preferencesFor(state.data.preferences,value).time;
      const calendar = calendarFile(state.week,value,day,time,state.data.membership.workspace_id,location.origin);
      const url = URL.createObjectURL(new Blob([calendar],{type:'text/calendar'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'better-weekly-' + value + '-' + state.week + '.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url),10000);
    } else if (action === 'habit-tick') {
      const habit = state.data.habits.find(row => row.id === id);
      if (!habit) return;
      await saveRecord(supabase,'weekly_habits',{ticks:habit.ticks ^ (1 << Number(value))},id);
      await refresh();
    } else if (action === 'notice-open' || action === 'notice-read') {
      const item = state.data.notices.find(row => row.id === id);
      if (!item) return;
      if (!item.read_at) await saveRecord(supabase,'workspace_notices',{read_at:new Date().toISOString()},id);
      if (action === 'notice-open' && /^(week|checkins|activity|priority|quarter)([/a-z0-9-]*)$/.test(item.destination)) {
        item.read_at = new Date().toISOString();
        location.hash = '#' + item.destination;
      } else await refresh();
    } else if (action === 'refresh') {
      await refresh();
    } else if (action === 'dismiss-sync') {
      clearFailedEdit(state.user.id,id);
      draw();
    } else if (action === 'restore-version') {
      if (state.offline) throw new Error('Reconnect to restore a version.');
      await restoreVersion(supabase,state.data.detail.id,id);
      await refresh();
      message('Version restored.');
    } else if (action === 'status') {
      await saveOrQueue('priority','weekly_priorities',{status:value},id);
      if (state.offline) draw();
      else await refresh();
      message(state.offline ? 'Saved on this device.' : 'Priority updated.');
    }
  } catch (error) {
    message((['push-on','push-off','push-test'].includes(action)||action.startsWith('calendar-')) ? error.message : 'Couldn’t complete that action. Please try again.', true);
  } finally {
    busy = false;
    button.disabled = false;button.textContent=originalLabel;button.removeAttribute('aria-busy');
  }
});

root.addEventListener('change', async event => {
  const target = event.target;
  if (target.id === 'todo-sort') {
    saveTodoSort(state.user.id, target.value);
    root.querySelector('#todo-history').innerHTML = todoHistory(state);
    return;
  }
  if (target.dataset.todoId) {
    const { checked } = target;
    if (busy) { target.checked = !checked; return; }
    busy = true;
    feedback.begin(target);
    target.disabled = true;
    try {
      await saveOrQueue('todo-complete','daily_todos',{completed_at:checked ? new Date().toISOString() : null},
        target.dataset.todoId);
      if (state.offline) draw();
      else await refresh();
      message(checked ? 'Moved to history.' : 'To-do reopened.');
      root.querySelector('[data-todo-id="' + target.dataset.todoId + '"]')?.focus({ preventScroll: true });
    } catch {
      target.checked = !checked;
      message('Couldn’t update the to-do. Please try again.', true);
    } finally {
      busy = false;
      target.disabled = false;
    }
    return;
  }
  if (target.id !== 'checkin-kind') return;
  const kind = event.target.value;
  state.routeKind = kind;
  saveCheckinDraft(state, kind);
  draw();
  root.querySelector('#checkin-kind')?.focus();
});

root.addEventListener('input', event => {
  if (event.target.validity?.customError) event.target.setCustomValidity('');
  if (event.target.id === 'todo-search') {
    state.todoSearch = event.target.value;
    root.querySelector('#todo-history').innerHTML = todoHistory(state);
    return;
  }
  const form = event.target.form;
  if (form?.dataset.form !== 'checkin' || !['body', 'priority_id', 'tracking_status', 'help_needed'].includes(event.target.name)) return;
  saveCheckinDraft(state, form.elements.kind.value, {
    body: form.elements.body.value, priorityId:form.elements.priority_id.value,
    tracking:form.elements.tracking_status?.value,help:form.elements.help_needed?.value,
  });
});

window.addEventListener('hashchange', route);
window.addEventListener('online', () => { if (state.user) refresh(); });
window.addEventListener('offline', () => {
  if (state.user && state.data) { state.offline = true; draw(); }
});
window.addEventListener('storage',event => {
  if (event.key !== activeOfflineKey || !state.user || offlineUser()?.id === state.user.id) return;
  clearAccountDrafts(state.user.id);
  state.user = null;
  refresh();
});
if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    if (!['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) return;
    setTimeout(() => {
      const user = session?.user ?? (event === 'INITIAL_SESSION' && !navigator.onLine ? offlineUser() : null);
      if (event !== 'INITIAL_SESSION' && user?.id === state.user?.id) return;
      if (state.user && state.user.id !== user?.id) {
        message('');
        clearAccountDrafts(state.user.id);
        clearWorkspace(state.user.id);
        state.data = null;
      }
      state.user = user;
      if(calendarCallback){
        const pending=calendarCallback;calendarCallback=null;
        (async()=>{
          let resultMessage='Google Calendar connected. Your schedule will sync automatically.',failed=false;
          try{
            if(!user||pending.error||!pending.code||!pending.state)throw new Error('Calendar authorization was not completed. Sign in and connect again.');
            await calendarAction(supabase,'complete',{code:pending.code,state:pending.state});
          }catch(error){failed=true;resultMessage=error.message;}
          await refresh();message(resultMessage,failed);
        })();
      }else refresh();
    }, 0);
  });
} else {
  launchReady.then(draw);
}

/* Native details retains keyboard and screen-reader disclosure semantics. */
document.addEventListener('click', event => {
  const profile = root.querySelector('.profile[open]');
  if (!profile) return;
  const selected = event.target.closest('.profile-menu a,.profile-menu button');
  if (!profile.contains(event.target) || selected) profile.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const profile = root.querySelector('.profile[open]');
  if (!profile) return;
  profile.open = false;
  profile.querySelector('summary')?.focus();
  event.preventDefault();
});
