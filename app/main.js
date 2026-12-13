import './style.css';
import './install.js';
import { clearAccountDrafts, clearCheckinDraft, readCheckinForm, saveCheckinDraft } from './checkin-draft.js';
import { loadWeek, redeemInvite, removeTodo, saveRecord, supabase } from './data.js';
import { saveTodoSort } from './todo.js';
import { lagosWeek, moveWeek, weekLabel } from './week.js';
import { checkins, goals, progress, shell, signIn, signUp, todoHistory, todos, weekPage } from './views.js';

const root = document.getElementById('app');
const announcement = document.getElementById('announcement');
const pages = { week: weekPage, todos, goals, checkins, progress };
const state = { user: null, data: null, week: lagosWeek(), scope: 'own', todoSearch: '' };
let requestVersion = 0;
let busy = false;
const animateLaunch = (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true) &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const launchReady = animateLaunch
  ? new Promise(resolve => setTimeout(resolve, 780))
  : Promise.resolve();


function message(text, error = false) {
  announcement.textContent = text;
  announcement.classList.toggle('error', error);
}

function page() {
  const name = location.hash.slice(1);
  return Object.hasOwn(pages, name) ? name : 'week';
}

function draw() {
  if (!supabase) {
    root.innerHTML = signIn('The private workspace hasn’t been connected yet.', false);
  } else if (!state.user) {
    root.innerHTML = location.hash === '#signup' ? signUp() : signIn();
  } else if (!state.data) {
    root.innerHTML = shell(state, page(), '<section class="panel"><h1>Workspace setup</h1><p>Your account needs to be paired before you can open Better Weekly.</p></section>', weekLabel);
  } else {
    const current = page();
    root.innerHTML = shell(state, current, pages[current](state), weekLabel);
  }
}

async function refresh() {
  const version = ++requestVersion;
  state.data = null;
  if (!state.user) {
    await launchReady;
    if (version === requestVersion) draw();
    return;
  }
  try {
    const [data] = await Promise.all([loadWeek(supabase, state.user.id, state.week), launchReady]);
    if (version !== requestVersion) return;
    state.data = data;
    draw();
  } catch {
    if (version !== requestVersion) return;
    root.innerHTML = shell(state, page(), '<section class="panel"><h1>Couldn’t load this week</h1><button data-action="refresh" class="btn">Try again</button></section>', weekLabel);
  }
}

function route() {
  message('');
  draw();
  root.querySelector('main')?.focus({ preventScroll: true });
}

function nextSlot() {
  const slots = state.data.priorities.filter(item =>
    item.week_start === state.week && item.owner_id === state.user.id).map(item => item.slot);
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

  const shared = { workspace_id: state.data.membership.workspace_id, owner_id: state.user.id };
  switch (mode) {
    case 'todo-add':
      await saveRecord(supabase, 'daily_todos', { ...shared, title: field('title') });
      break;
    case 'todo-edit':
      await saveRecord(supabase, 'daily_todos', { title: field('title') }, field('id'));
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
      const values = { body: field('body'), shared: fields.has('shared') };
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
  await refresh();
  message(mode === 'response' ? 'Response sent.' : mode === 'todo-remove' ? 'To-do removed.' : 'Saved.');
  if (mode === 'todo-add') root.querySelector('#new-todo')?.focus({ preventScroll: true });
}

root.addEventListener('submit', async event => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (busy) return;
  busy = true;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  message('');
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
    message(signInError ? 'Couldn’t sign in. Check your credentials and connection.' :
      error.code === '23505' ? 'This week changed in another view. Refresh the week and try again.' :
      'Couldn’t save. Your form is still here. Please try again.', true);
  } finally {
    busy = false;
    button.disabled = false;
  }
});

root.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || busy) return;
  const { action, id, value } = button.dataset;
  if (action === 'scope') { state.scope = value; draw(); root.querySelector('[data-value="' + value + '"]')?.focus(); return; }
  busy = true;
  button.disabled = true;
  try {
    if (action === 'signout') {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      clearAccountDrafts(state.user.id);
      state.user = null;
      state.todoSearch = '';
      await refresh();
    } else if (action === 'week') {
      state.week = moveWeek(state.week, Number(value));
      await refresh();
    } else if (action === 'refresh') {
      await refresh();
    } else if (action === 'status') {
      await saveRecord(supabase, 'weekly_priorities', { status: value }, id);
      await refresh();
      message('Priority updated.');
    }
  } catch {
    message('Couldn’t complete that action. Please try again.', true);
  } finally {
    busy = false;
    button.disabled = false;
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
    target.disabled = true;
    try {
      await saveRecord(supabase, 'daily_todos', { completed_at: checked ? new Date().toISOString() : null },
        target.dataset.todoId);
      await refresh();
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
  const form = event.target.form;
  saveCheckinDraft(state, kind);
  const draft = readCheckinForm(state);
  form.elements.body.value = draft.body;
  form.elements.shared.checked = draft.shared;
});

root.addEventListener('input', event => {
  if (event.target.id === 'todo-search') {
    state.todoSearch = event.target.value;
    root.querySelector('#todo-history').innerHTML = todoHistory(state);
    return;
  }
  const form = event.target.form;
  if (form?.dataset.form !== 'checkin' || !['body', 'shared'].includes(event.target.name)) return;
  saveCheckinDraft(state, form.elements.kind.value, {
    body: form.elements.body.value, shared: form.elements.shared.checked,
  });
});

window.addEventListener('hashchange', route);
if (supabase) {
  supabase.auth.onAuthStateChange((event, session) => {
    if (!['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) return;
    setTimeout(() => {
      const user = session?.user ?? null;
      if (event !== 'INITIAL_SESSION' && user?.id === state.user?.id) return;
      state.user = user;
      refresh();
    }, 0);
  });
} else {
  launchReady.then(draw);
}
