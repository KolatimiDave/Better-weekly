import { completedTodos, sortOptions, todoSort } from './todo.js';
import { readCheckinForm } from './checkin-draft.js';
import { moveDays, moveWeek, summarize, weekLabel } from './week.js';

const labels = { week: 'Week', todos: 'To-do', goals: 'Goals', checkins: 'Check-ins', progress: 'Progress' };
const statusLabels = { on_track: 'On track', blocked: 'Blocked', done: 'Done' };
const checkinKinds = { wednesday: 'Wednesday · Midweek', friday: 'Friday · Review', sunday: 'Sunday · Reflection' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
const caption = text => '<p class="caption">' + escape(text) + '</p>';
const panel = (title, body) => '<section class="panel"><h2>' + escape(title) + '</h2>' + body + '</section>';
const heading = (title, subtitle) => '<header class="heading"><h1>' + title + '</h1>' + caption(subtitle) + '</header>';
const brand = '<span class="mark" aria-hidden="true"></span><span>Better Weekly</span>';
const button = (label, attributes = '', style = '') => '<button type="button" class="btn ' + style + '" ' + attributes + '>' + escape(label) + '</button>';
const installButton = button('Install app', 'data-install-app', 'quiet install-app');
const submit = label => '<button type="submit" class="btn">' + escape(label) + '</button>';
const option = (value, label, selected = false) => '<option value="' + escape(value) + '"' +
  (selected ? ' selected' : '') + '>' + escape(label) + '</option>';
const field = (label, control) => '<label>' + escape(label) + control + '</label>';
const form = (name, fields, buttonLabel) => '<form data-form="' + name + '">' + fields + submit(buttonLabel) + '</form>';
const titleInput = '<input name="title" required maxlength="160">';
const statusClass = { on_track: '', blocked: 'warm', done: 'green' };
const badge = (text, style = '') => '<span class="badge ' + style + '">' + escape(text) + '</span>';
const who = (state, item) => item.owner_id === state.user.id ? 'You' : 'Partner';
const thisWeek = ({ data, week }) => data.priorities.filter(item => item.week_start === week);

export function signIn(text = 'A private workspace for you and your partner.', enabled = true) {
  const fields = field('Email', '<input name="email" type="email" autocomplete="username" required>') +
    field('Password', '<input name="password" type="password" autocomplete="current-password" required>');
  return '<main class="start"><section class="panel"><div class="brand">' + brand + '</div>' +
    heading(enabled ? 'Sign in' : 'Workspace setup', text) +
    (enabled ? form('signin', fields, 'Sign in') +
      '<p class="account-switch">Have an invite? <a href="#signup">Create an account</a></p>' +
      '<div class="install-entry">' + installButton + '</div>' : '') + '</section></main>';
}

export function signUp() {
  const fields = field('Your name', '<input name="name" autocomplete="given-name" required maxlength="60">') +
    field('Email', '<input name="email" type="email" autocomplete="username" required maxlength="254">') +
    field('Password', '<input name="password" type="password" autocomplete="new-password" minlength="12" required aria-describedby="password-help">') +
    '<p id="password-help" class="caption">Use at least 12 characters.</p>' +
    field('Invite code', '<input name="code" required autocomplete="off" autocapitalize="characters" spellcheck="false" pattern="[A-Za-z]{2}-[0-9]{4}" maxlength="7" placeholder="OD-1839">');
  return '<main class="start" tabindex="-1"><section class="panel"><div class="brand">' + brand + '</div>' +
    heading('Create an account', 'Use the invite code and email assigned to you.') +
    form('signup', fields, 'Create account') +
    '<p class="account-switch">Already have an account? <a href="#week">Sign in</a></p>' +
    '<div class="install-entry">' + installButton + '</div></section></main>';
}

export function shell(state, current, content, dateLabel = weekLabel) {
  const nav = Object.entries(labels).map(([id, label]) => '<a href="#' + id + '"' +
    (id === current ? ' aria-current="page"' : '') + '>' + label + '</a>').join('');
  return '<div class="layout"><aside class="sidebar"><a class="brand" href="#week">' + brand +
    '</a><nav aria-label="Main navigation">' + nav + '</nav></aside><div class="workspace"><header class="topbar">' +
    '<a class="brand mobile-brand" href="#week">' + brand + '</a><span class="desktop-date">' + escape(dateLabel(state.week)) +
    '</span><div class="account">' + installButton + '<span class="account-name">' +
    escape(state.data?.membership.display_name ?? 'Your account') + '</span>' + button('Sign out', 'data-action="signout"', 'text') + '</div></header><main id="content" tabindex="-1">' +
    content + '</main></div></div>';
}

function weekControls() {
  return '<div class="week-controls">' +
    button('‹ Previous week', 'data-action="week" data-value="-1"', 'quiet') +
    button('Refresh', 'data-action="refresh"', 'text') +
    button('Next week ›', 'data-action="week" data-value="1"', 'quiet') + '</div>';
}

function taskList(state, tasks) {
  if (!tasks.length) return caption('No priorities this week.');
  return '<ul class="task-list">' + tasks.map(item => {
    const goal = state.data.monthly.find(goal => goal.id === item.monthly_goal_id);
    const actionAttrs = 'data-action="status" data-id="' + escape(item.id) + '" data-value="';
    const action = who(state, item) === 'You' ? '<div class="actions">' +
      (item.status === 'done' ? button('Reopen', actionAttrs + 'on_track"', 'text') :
        button('Mark done', actionAttrs + 'done"', 'quiet') +
        button(item.status === 'blocked' ? 'Unblock' : 'Mark blocked',
          actionAttrs + (item.status === 'blocked' ? 'on_track' : 'blocked') + '"', 'text')) + '</div>' : '';
    return '<li><div><strong>' + escape(item.title) + '</strong>' +
      caption(goal?.title ?? '') + '</div>' + badge(statusLabels[item.status], statusClass[item.status]) + action + '</li>';
  }).join('') + '</ul>';
}

export function weekPage(state) {
  const tasks = thisWeek(state);
  const own = tasks.filter(item => item.owner_id === state.user.id);
  const monthly = state.data.monthly.filter(item => item.owner_id === state.user.id &&
    [state.week.slice(0, 7), moveDays(state.week, 6).slice(0, 7)].includes(item.month.slice(0, 7)));
  let add = caption('All three priority slots are used.');
  if (own.length < 3) {
    add = monthly.length ? '<details><summary>Add a priority</summary>' + form('priority',
      field('Priority', titleInput) +
      field('Monthly goal', '<select name="monthly" required>' + monthly.map(item => option(item.id, item.title)).join('') + '</select>'),
      'Add priority') + '</details>' : '<a class="btn quiet" href="#goals">Set a monthly goal</a>';
  }
  return heading('This week', weekLabel(state.week)) + weekControls() + '<div class="split">' +
    panel('Your priorities', taskList(state, own) + add) +
    panel('Partner’s priorities', taskList(state, tasks.filter(item => item.owner_id !== state.user.id))) +
    panel('Weekly check-ins', '<a class="btn quiet" href="#checkins">Open check-ins</a>') + '</div>';
}

export function goals(state) {
  const annual = state.data.annual.filter(item => item.owner_id === state.user.id);
  return heading('Goals', 'Annual goals and the monthly steps toward them') +
    '<div class="split">' +
    panel('Goal path', state.data.annual.map(item => '<div class="goal"><strong>' + escape(item.title) +
      '</strong> ' + badge(who(state, item)) + caption(item.year) + '<ul>' +
      state.data.monthly.filter(goal => goal.annual_goal_id === item.id)
        .map(goal => '<li>' + escape(goal.title) + ' <span class="caption">' + escape(goal.month.slice(0, 7)) + '</span></li>').join('') +
      '</ul></div>').join('') || caption('Add your first annual goal to get started.')) +
    panel('Add an annual goal', form('annual', field('Goal', titleInput) +
      field('Year', '<input type="number" name="year" required min="2000" max="2200" value="' + escape(state.week.slice(0, 4)) + '">'), 'Add annual goal')) +
    panel('Add a monthly goal', annual.length ? form('monthly',
      field('Goal', titleInput) + field('Month', '<input type="month" name="month" required value="' + escape(state.week.slice(0, 7)) + '">') +
      field('Annual goal', '<select name="annual" required>' + annual.map(item => option(item.id, item.title)).join('') + '</select>'),
      'Add monthly goal') : caption('Add an annual goal first.')) + '</div>';
}

function listCheckins(state) {
  const items = state.data.checkins;
  if (!items.length) return caption('No check-ins have been saved this week.');
  return items.map(entry => {
    const replies = state.data.responses.filter(item => item.checkin_id === entry.id);
    return '<article class="saved-checkin"><div class="row"><h3>' + escape(checkinKinds[entry.kind]) + '</h3>' +
      badge(who(state, entry) + (entry.shared ? '' : ' · Private')) + '</div>' +
      '<p class="preserve">' + escape(entry.body) + '</p>' +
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
    field('How did it go?', '<textarea name="body" required maxlength="2000">' + escape(draft.body) + '</textarea>') +
    '<label class="checkbox"><input type="checkbox" name="shared"' + (draft.shared ? ' checked' : '') +
    '> Share with my partner</label>';
  return heading('Check-ins', weekLabel(state.week)) + weekControls() + '<div class="split">' +
    panel('Your check-in', form('checkin', fields, 'Save check-in')) +
    panel('Saved check-ins', listCheckins(state)) + '</div>';
}

export function progress(state) {
  const labels = { own: 'You', partner: 'Partner', together: 'Together' };
  const current = summarize(thisWeek(state), state.user.id, state.scope);
  const scopes = '<div class="segment" role="group" aria-label="Whose progress">' +
    Object.entries(labels).map(([id, label]) => button(label,
      'data-action="scope" data-value="' + id + '" aria-pressed="' + (state.scope === id) + '"', 'quiet')).join('') + '</div>';
  const history = Array.from({length: 4}, (_, index) => moveWeek(state.week, index - 3)).map(start => {
    const stats = summarize(state.data.priorities.filter(item => item.week_start === start), state.user.id, state.scope);
    return '<div class="history-row"><span>' + escape(weekLabel(start)) + '</span>' +
      (stats.count ? '<progress aria-label="Priorities completed" max="' + stats.count + '" value="' + stats.complete + '"></progress>' : '<span></span>') +
      '<strong>' + stats.complete + ' / ' + stats.count + '</strong></div>';
  }).join('');
  return heading('Progress and blockers', weekLabel(state.week)) + scopes + weekControls() + '<div class="split">' +
    panel('This week', '<p class="metric">' + current.complete + ' of ' + current.count + '</p>' + caption('Priorities completed')) +
    panel('Open blockers', current.blocked.map(item => '<p>' + escape(item.title) + '</p>').join('') || caption('No open blockers in this view.')) +
    panel('Weekly follow-through', history) + '</div>';
}

const completedDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric',
});

function todoItem(item) {
  const complete = Boolean(item.completed_at);
  const title = escape(item.title);
  const hiddenId = '<input type="hidden" name="id" value="' + escape(item.id) + '">';
  const editor = '<details class="todo-editor"><summary>Edit<span class="sr-only"> ' + title + '</span></summary>' +
    form('todo-edit', hiddenId + field('Title', '<input name="title" value="' + title + '" maxlength="160" required>'),
      'Save title') + '<details class="todo-remove"><summary>Remove to-do</summary>' +
    form('todo-remove', hiddenId + caption('Remove this item from your list and history?'), 'Confirm removal') +
    '</details></details>';
  return '<li class="todo-item"><label class="todo-check"><input type="checkbox" data-todo-id="' +
    escape(item.id) + '" aria-label="' + (complete ? 'Reopen ' : 'Complete ') + title + '"' +
    (complete ? ' checked' : '') + '></label><div class="todo-title">' +
    (complete ? '<del>' + title + '</del>' + caption('Completed ' + completedDate.format(new Date(item.completed_at))) :
      '<strong>' + title + '</strong>') + '</div>' + editor + '</li>';
}

const todoItems = items => '<ul class="task-list todo-list">' + items.map(todoItem).join('') + '</ul>';

export function todoHistory(state) {
  const entries = completedTodos(state.data.todos, state.todoSearch, todoSort(state.user.id));
  if (entries.length) return todoItems(entries);
  return caption(state.todoSearch.trim() ? 'No matching completed to-dos.' : 'No completed to-dos yet.');
}

export function todos(state) {
  if (!state.data.todos) {
    return heading('Daily to-do', 'Only visible to you') +
      panel('Couldn’t load your to-dos', button('Try again', 'data-action="refresh"'));
  }
  const open = state.data.todos.filter(item => !item.completed_at).sort((left, right) =>
    new Date(right.created_at) - new Date(left.created_at) || left.id.localeCompare(right.id));
  const capture = form('todo-add', field('New to-do',
    '<input name="title" id="new-todo" maxlength="160" placeholder="What do you need to do?" required>'), 'Add');
  const sort = todoSort(state.user.id);
  const controls = '<div class="todo-controls">' +
    field('Search history', '<input id="todo-search" type="search" value="' + escape(state.todoSearch) + '">') +
    field('Sort history', '<select id="todo-sort">' + Object.entries(sortOptions)
      .map(([id, label]) => option(id, label, id === sort)).join('') + '</select>') + '</div>';
  return heading('Daily to-do', 'Only visible to you') + '<div class="split">' +
    panel('Open', capture + (open.length ? todoItems(open) : '<div class="todo-empty">' + caption('No open to-dos.') + '</div>')) +
    panel('History', controls + '<div id="todo-history">' + todoHistory(state) + '</div>') + '</div>';
}
