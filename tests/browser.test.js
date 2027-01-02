import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium as browserType } from 'playwright-core';
import chromium from '@sparticuz/chromium';
import { build, createServer, preview } from 'vite';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const api = 'https://better-weekly-fixture.supabase.co';
const users = new Map([
  ['alex@example.com', { id: randomUUID(), name: 'Alex' }],
  ['sam@example.com', { id: randomUUID(), name: 'Sam' }],
]);
const workspace = randomUUID();
const tables = {
  workspace_members: [...users.values()].map(user => ({
    workspace_id: workspace, user_id: user.id, display_name: user.name,
  })),
  priority_history: [], weekly_habits: [], schedule_overrides: [], shared_plans: [], quarter_reviews: [],
  workspace_preferences: [], workspace_notices: [], priority_links: [], goal_decisions: [], workspace_events: [],
  annual_goals: [], monthly_goals: [], goal_categories: [], goal_reflections: [], weekly_priorities: [], checkins: [], checkin_responses: [], daily_todos: [],
};
let browser;
let server;
const revisions=new Map();
const shift=(date,n)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
const ownRows=(name,id)=>tables[name].filter(row=>row.owner_id===id);
function fixtureRevision(id){
  const data=Object.entries(tables).map(([name,rows])=>[name,
    name==='daily_todos'||name==='workspace_preferences'?rows.filter(x=>x.owner_id===id):
    name==='workspace_notices'?rows.filter(x=>x.recipient_id===id):rows]);
  const hash=JSON.stringify(data),old=revisions.get(id);
  if(old?.hash===hash)return old.revision;
  const revision=(old?.revision??0)+1;revisions.set(id,{revision,hash});return revision;
}
function fixtureSnapshot(id,{p_week:week,p_priority:priority,p_quarter:quarter,p_full_quarter:full}){
  quarter??=week.slice(0,4)+'-'+String(1+3*Math.floor((Number(week.slice(5,7))-1)/3)).padStart(2,'0')+'-01';
  const date=new Date(quarter+'T00:00:00Z');date.setUTCMonth(date.getUTCMonth()+3);const end=date.toISOString().slice(0,10);
  const member=tables.workspace_members.find(x=>x.user_id===id);if(!member)return null;
  const paired=[...users.values()].filter(x=>['Alex','Sam'].includes(x.name));
  const inWeek=name=>tables[name].filter(x=>x.week_start===week);
  const checkins=inWeek('checkins').filter(x=>x.owner_id===id||x.shared);
  const annual= tables.annual_goals.filter(g=>g.owner_id===id||g.is_shared);const monthly=tables.monthly_goals.filter(g=>g.owner_id===id||(g.is_shared&&annual.some(a=>a.id===g.annual_goal_id)));const categories=tables.goal_categories.filter(c=>c.owner_id===id||annual.some(g=>g.category_id===c.id)||monthly.some(g=>g.category_id===c.id));const goalReflections=tables.goal_reflections.filter(r=>r.author_id===id||annual.some(g=>g.id===r.annual_goal_id)||monthly.some(g=>g.id===r.monthly_goal_id));
  return {membership:member,revision:fixtureRevision(id),annual,monthly,categories,goalReflections,
    priorities:tables.weekly_priorities.filter(x=>x.week_start>=shift(week,-21)&&x.week_start<=week).sort((a,b)=>(a.slot??99)-(b.slot??99)),
    checkins,responses:tables.checkin_responses.filter(x=>checkins.some(c=>c.id===x.checkin_id)),
    todos:ownRows('daily_todos',id),partner:{name:paired.find(x=>x.id!==id)?.name,position:paired[0].id===id?1:2},
    habits:inWeek('weekly_habits'),schedule:inWeek('schedule_overrides'),
    plans:tables.shared_plans.filter(x=>x.period>=[shift(week,-21),quarter].sort()[0]&&x.period<=[week,end].sort().at(-1)),
    reviews:tables.quarter_reviews.filter(x=>x.period===quarter),preferences:ownRows('workspace_preferences',id)[0]??null,
    notices:tables.workspace_notices.filter(x=>x.recipient_id===id&&x.show_in_app!==false),links:tables.priority_links,
    detail:tables.weekly_priorities.find(x=>x.id===priority)??null,history:tables.priority_history.filter(x=>x.priority_id===priority),
    decisions:tables.goal_decisions.filter(x=>x.period===quarter),eventRows:tables.workspace_events.filter(x=>x.period>=quarter&&x.period<=week),
    quarterPriorities:full?tables.weekly_priorities.filter(x=>x.week_start>=quarter&&x.week_start<end):null};
}


const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = id => base64({ alg: 'HS256', typ: 'JWT' }) + '.' +
  base64({ exp: Math.floor(Date.now() / 1000) + 3600, sub: id }) + '.test';

before(async () => {
  process.env.VITE_SUPABASE_URL = api;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
  // This suite exercises the legacy two-person routes. Pin its feature mode
  // independently of deployment env; account-browser.test.js covers multi-workspace.
  process.env.VITE_MULTI_WORKSPACE = 'false';
  process.env.VITE_SELF_SERVICE_ENABLED = 'false';
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  browser = await browserType.launch({
    executablePath: await chromium.executablePath(), args: chromium.args.filter(arg => arg !== '--single-process'),
  });
});
afterEach(async()=>{
  await Promise.all((browser?.contexts()??[]).map(context=>context.close()));
});
after(async () => {
  await browser?.close();
  await server?.close();
});

function matches(value, expression) {
  const index = expression.indexOf('.');
  const target = expression.slice(index + 1);
  switch (expression.slice(0, index)) {
    case 'eq': return String(value) === target;
    case 'gte': return value >= target;
    case 'gt': return value > target;
    case 'lte': return value <= target;
    case 'in': return target.slice(1, -1).split(',').includes(value);
    default: throw new Error('Unexpected API filter ' + expression);
  }
}

async function fixture(route) {
  const request = route.request();
  const url = new URL(request.url());
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS' };
  const send = (json, status = 200) => route.fulfill({ json, status, headers });
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
  if (url.pathname === '/functions/v1/redeem-invite') {
    const input = request.postDataJSON();
    if (input.code !== 'od-1839' || input.email !== 'invitee@example.com') {
      return send({ code: 'invalid_invite' }, 400);
    }
    const user = { id: randomUUID(), name: input.name, password: input.password };
    users.set(input.email, user);
    tables.workspace_members.push({ workspace_id: workspace, user_id: user.id, display_name: user.name });
    return send({ created: true }, 201);
  }
  if (url.pathname === '/auth/v1/logout') return route.fulfill({status:204,headers});
  if (url.pathname === '/auth/v1/token') {
    const credentials = request.postDataJSON();
    const user = users.get(credentials.email);
    if (!user || credentials.password !== (user.password ?? 'fixture-password')) return send({ message: 'Invalid login' }, 400);
    return send({
      access_token: token(user.id), refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600,
      user: { id: user.id, email: credentials.email, aud: 'authenticated', role: 'authenticated' },
    });
  }
  const id = JSON.parse(Buffer.from(request.headers().authorization.split('.')[1], 'base64url')).sub;
  if(url.pathname==='/rest/v1/rpc/workspace_snapshot')return send(fixtureSnapshot(id,request.postDataJSON()));
  if(url.pathname==='/rest/v1/workspace_change_signals')return send([{revision:fixtureRevision(id)}]);
  if (url.pathname === '/rest/v1/rpc/sync_workspace_edit') {
    const { mutation } = request.postDataJSON();
    const list = mutation.action === 'priority' ? tables.weekly_priorities : tables.daily_todos;
    let item = list.find(row => row.id === mutation.target);
    if (!item && mutation.action === 'todo-add') {
      item = {id:mutation.target,owner_id:id,workspace_id:workspace,created_at:mutation.editedAt,completed_at:null};
      list.push(item);
    }
    if (!item || item.owner_id !== id) return send({ code:'23514' },400);
    Object.assign(item,mutation.values);
    return send(true);
  }
  if (url.pathname === '/rest/v1/rpc/push_application_key') return send(null);
  if (url.pathname === '/rest/v1/rpc/email_delivery_status') return send({ready:true,test_status:null});
  if (url.pathname === '/rest/v1/rpc/partner_invite_status') return send(null);
  if (url.pathname === '/rest/v1/rpc/test_email_delivery') return send(null);
  if (url.pathname === '/functions/v1/google-calendar') {
    const input=request.postDataJSON();
    if(input.action==='status')return send({ready:true,connected:false});
    if(input.action==='start')return send({url:'https://accounts.google.com/o/oauth2/v2/auth?state=test'});
    return send({saved:true});
  }
  if(url.pathname==='/rest/v1/rpc/commit_goal_decision'){
    const input=request.postDataJSON();const goal=tables.annual_goals.find(x=>x.id===input.goal&&x.owner_id===id);
    if(!goal)return send({message:'Choose one of your own goals'},400);
    const entry={id:randomUUID(),owner_id:id,workspace_id:workspace,goal_id:goal.id,period:input.quarter,earlier_title:goal.title,new_title:input.revised_title,note:input.reason};
    tables.goal_decisions.push(entry);goal.title=input.revised_title;return send(entry.id);
  }
  if (url.pathname === '/rest/v1/rpc/workspace_action') {
    const { action, payload } = request.postDataJSON();
    if (action === 'partner') {
      const paired = [...users.values()].filter(user => ['Alex','Sam'].includes(user.name));
      return send({ name: paired.find(user => user.id !== id)?.name, position: id === paired[0].id ? 1 : 2 });
    }
    if (action === 'propose') {
      tables.shared_plans.push({
        id: randomUUID(), workspace_id: workspace, timeline: payload.timeline,
        period: payload.period, proposer:id, title:payload.title, state:'pending', revision:1,
      });
      return send({});
    }
    if (action === 'agree') {
      const plan = tables.shared_plans.find(item => item.period === payload.period && item.timeline === payload.timeline);
      plan.state = 'agreed';
      plan.revision++;
      return send({});
    }
    return send({ message: 'Unhandled test action' },400);
  }
  const table = url.pathname.split('/').at(-1);
  const records = tables[table];
  const own = row => row.owner_id === id;
  const visibleCheckin = row => own(row) || row.shared;
  const filters = [...url.searchParams].filter(([name]) => !['select', 'order', 'limit'].includes(name));
  const filtered = records.filter(row => filters.every(([key, value]) => matches(row[key], value)));
  if (request.method() === 'POST') {
    const row = { id: randomUUID(), status: 'on_track', created_at: new Date().toISOString(), completed_at: null, ...request.postDataJSON() };
    records.push(row);
    return send({ id: row.id }, 201);
  }
  if (request.method() === 'PATCH') {
    const row = filtered.find(own);
    if (!row) return send({ message: 'No editable record' }, 404);
    Object.assign(row, request.postDataJSON());
    return send({ id: row.id });
  }
  if (request.method() === 'DELETE') {
    const row = filtered.find(own);
    if (!row) return send({ message: 'No editable record' }, 404);
    records.splice(records.indexOf(row), 1);
    return send({ id: row.id });
  }
  return send(filtered.filter(row => {
    if (table === 'daily_todos' || table === 'workspace_preferences') return own(row);
    if (table === 'workspace_notices') return row.recipient_id === id;
    if (table === 'checkins') return visibleCheckin(row);
    if (table === 'checkin_responses') return tables.checkins.some(checkin =>
      checkin.id === row.checkin_id && visibleCheckin(checkin));
    return true;
  }));
}

async function signIn(email, viewport) {
  const context = await browser.newContext({ viewport });
  await context.route(api + '/**', fixture);
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password',{exact:true}).fill('fixture-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'This week' }).waitFor();
  return page;
}

const desktop = {width: 1152, height: 860};
const mobile = {width: 375, height: 812};
const nav = (page, name) => page.getByRole('navigation').getByRole('link', { name, exact: true });
const openCheckins = async page => {
  await nav(page,'Week').click();
  await page.getByRole('link',{name:'Open check-ins',exact:true}).click();
};
const section = (page, name) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('Two accounts complete the weekly loop in a desktop and mobile browser', async () => {
  const alex = await signIn('alex@example.com', desktop);
  const sam = await signIn('sam@example.com', mobile);
  await nav(alex, 'Goals').click();
  const annualEditor=section(alex,'Add an annual goal');await annualEditor.locator('details>summary').click();await annualEditor.getByLabel('Goal',{exact:true}).fill('Write more often');
  await alex.getByRole('button', { name: 'Add annual goal' }).click();
  await section(alex, 'Goal path').getByText('Write more often', { exact: true }).waitFor();
  const monthlyEditor=section(alex,'Add a monthly goal');await monthlyEditor.locator('details>summary').click();await monthlyEditor.getByLabel('Goal',{exact:true}).fill('Outline four articles');
  await alex.getByRole('button', { name: 'Add monthly goal' }).click();
  await section(alex, 'Goal path').getByText('Outline four articles').waitFor();
  await nav(alex, 'Week').click();
  await alex.getByText('Add a priority', { exact: true }).click();
  await alex.getByLabel('Priority', { exact: true }).fill('Outline the first article');
  await alex.getByRole('button', { name: 'Add priority' }).click();
  await alex.getByText('Outline the first article').waitFor();
  await alex.getByRole('button', { name: 'Mark done' }).click();
  await alex.getByText('Done', { exact: true }).waitFor();
  await nav(sam, 'Week').click();
  await sam.getByRole('button', { name: 'Refresh' }).click();
  await sam.getByRole('button', { name: 'Alex' }).click();
  await section(sam, 'Priorities').getByText('Outline the first article').waitFor();
  assert.equal(await sam.getByRole('button', { name: 'Reopen' }).count(), 0);
  await openCheckins(alex);
  await alex.getByLabel('How did it go?').fill('The outline is ready.');
  await alex.getByRole('button', { name: 'Save check-in' }).click();
  await section(alex, 'Saved check-ins').getByText('The outline is ready.', { exact: true }).waitFor();
  await openCheckins(sam);
  await sam.getByRole('button', { name: 'Refresh' }).click();
  await sam.getByLabel('Response', { exact: true }).fill('Let’s talk through the first section.');
  await sam.getByRole('button', { name: 'Send response' }).click();
  await sam.getByText('Let’s talk through the first section.', { exact: true }).waitFor();
  await alex.getByRole('button', { name: 'Refresh' }).click();
  await alex.getByText('Let’s talk through the first section.', { exact: true }).waitFor();
  await nav(sam, 'Reviews').click();
  const progressTabs = sam.getByRole('group', { name: 'Whose progress' });
  await progressTabs.waitFor();
  assert.equal(await progressTabs.getByRole('button').count(), 2);
  assert.equal(await progressTabs.getByRole('button',{name:'Together',exact:true}).count(),0);
  await section(sam,'This week').getByText('No data recorded',{exact:true}).waitFor();
  await progressTabs.getByRole('button', { name: 'Alex', exact:true }).click();
  await section(sam,'This week').getByText('1 of 1', { exact: true }).waitFor();
  await progressTabs.getByRole('button',{name:'You',exact:true}).click();
  await section(sam,'This week').getByText('No data recorded',{exact:true}).waitFor();
  assert.equal(await sam.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('Sunday drafts stay on the author’s device until published, then both partners see them', async () => {
  const alex = await signIn('alex@example.com', mobile);
  const sam = await signIn('sam@example.com', mobile);
  await openCheckins(alex);
  await alex.locator('#checkin-kind').selectOption('sunday');
  await alex.getByLabel('How did it go?').fill('Reflection about this week.');
  assert.equal(await alex.getByLabel('Share with my partner').count(),0);
  await nav(alex, 'Goals').click();
  await openCheckins(alex);
  assert.equal(await alex.locator('#checkin-kind').inputValue(), 'sunday');
  assert.equal(await alex.getByLabel('How did it go?').inputValue(), 'Reflection about this week.');
  await openCheckins(sam);
  await sam.getByRole('button', { name: 'Refresh' }).click();
  await section(sam, 'Saved check-ins').waitFor();
  assert.equal(await sam.getByText('Reflection about this week.', { exact: true }).count(), 0);
  await alex.getByRole('button', { name: 'Save check-in' }).click();
  await section(alex, 'Saved check-ins').getByText('Reflection about this week.', { exact: true }).waitFor();
  await sam.getByRole('button', { name: 'Refresh' }).click();
  await section(sam, 'Saved check-ins').getByText('Reflection about this week.', { exact: true }).waitFor();
});

test('Invite signup rejects the wrong code, keeps the form, then signs the invited user in', async () => {
  const context = await browser.newContext({ viewport: mobile });
  await context.route(api + '/**', fixture);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('Fixture partner');
  await page.getByLabel('Email').fill('invitee@example.com');
  await page.getByLabel('Password',{exact:true}).fill('fixture-password-for-invite');
  await page.getByLabel('Invite code').fill('XX-0000');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.locator('#announcement.error').getByText('Check the code and email. After five attempts, wait an hour and try again.').waitFor();
  assert.equal(await page.locator('#announcement.error').count(),1);
  assert.equal(await page.getByLabel('Email').inputValue(), 'invitee@example.com');
  await page.getByLabel('Invite code').fill('od-1839');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'This week' }).waitFor();
  assert.match(await page.locator('.account-name').innerText(), /Fixture partner/);
});

async function taskView(page,view){
 await page.getByRole('button',{name:'Task menu',exact:true}).click();
 await page.locator('#todo-drawer button[data-action=todo-view][data-value="'+view+'"]').click();
 await page.locator('#todo-drawer').waitFor({state:'detached'});
}
test('Personal tasks use a private, compact list with history, search, edit, trash and undo',async()=>{
 const alex=await signIn('alex@example.com',mobile),sam=await signIn('sam@example.com',mobile);
 await nav(alex,'To-do').click();
 assert.equal(await alex.locator('.todo-smart').count(),0);
 assert.ok((await alex.locator('#new-todo').boundingBox()).y<(await alex.locator('#todo-view-title').boundingBox()).y);
 for(const title of ['Zebra errands','Alpha notes']){
  await alex.getByLabel('New to-do').fill(title);await alex.getByLabel('New to-do').press('Enter');
  await alex.getByRole('checkbox',{name:'Complete '+title,exact:true}).click();
  await alex.getByRole('checkbox',{name:'Complete '+title,exact:true}).waitFor({state:'detached'});
 }
 await taskView(alex,'completed');
 await alex.getByRole('button',{name:'Search and sort'}).click();
 await alex.getByLabel('Sort history').selectOption('alphabetical');
 assert.deepEqual(await alex.locator('#todo-open del').allTextContents(),['Alpha notes','Zebra errands']);
 await alex.getByLabel('Search history').fill('zEBRA');
 assert.deepEqual(await alex.locator('#todo-open del').allTextContents(),['Zebra errands']);
 await alex.getByLabel('Search history').clear();
 await nav(sam,'To-do').click();await taskView(sam,'completed');
 await sam.getByText('No completed to-dos yet.').waitFor();
 assert.equal(await sam.getByText('Alpha notes').count(),0);
 await alex.getByRole('checkbox',{name:'Reopen Alpha notes',exact:true}).click();
 await alex.getByRole('checkbox',{name:'Reopen Alpha notes',exact:true}).waitFor({state:'detached'});
 await taskView(alex,'all');
 await alex.locator('.task-row-body').filter({hasText:'Alpha notes'}).click();
 const sheet=alex.getByRole('dialog',{name:'Task details'});
 await sheet.getByLabel('Task name').fill('Keep these notes');
 await sheet.getByRole('button',{name:'Save task'}).click();
 await alex.locator('.task-row-body').filter({hasText:'Keep these notes'}).click();
 await sheet.getByRole('button',{name:'Move to Trash'}).click();
 await alex.getByText('No open to-dos.').waitFor();
 await alex.getByRole('button',{name:'Undo',exact:true}).click();
 await alex.locator('.task-row-body').filter({hasText:'Keep these notes'}).click();
 await sheet.getByRole('button',{name:'Move to Trash'}).click();
 await taskView(alex,'trash');
 await alex.locator('.task-row-body').filter({hasText:'Keep these notes'}).click();
 await sheet.getByRole('button',{name:'Delete permanently'}).click();
 const confirm=alex.getByRole('dialog',{name:'Delete this task permanently?'});
 await confirm.getByRole('button',{name:'Cancel'}).click();
 await sheet.getByRole('button',{name:'Delete permanently'}).click();
 await confirm.getByRole('button',{name:'Delete permanently'}).click();
 await alex.getByText('Trash is empty.').waitFor();
 await alex.reload();await taskView(alex,'completed');
 await alex.locator('#todo-open del').filter({hasText:'Zebra errands'}).waitFor();
 await alex.getByRole('button',{name:'Search and sort'}).click();
 assert.equal(await alex.getByLabel('Sort history').inputValue(),'alphabetical');
});

test('Install app is discoverable before sign-in and offers instructions when no prompt is available', async () => {
  const context = await browser.newContext({ viewport: mobile });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByRole('button', { name: 'Install app' }).click();
  const help = page.getByRole('dialog', { name: 'Install Better Weekly' });
  await help.getByText('On Android', { exact: true }).waitFor();
  await help.getByText('On iPhone or iPad', { exact: true }).waitFor();
  await help.getByRole('button', { name: 'Close' }).click();
  assert.equal(await help.isVisible(), false);
  assert.equal(await page.getByRole('button', { name: 'Install app' }).evaluate(button => button === document.activeElement), true);
  const signedIn = await signIn('alex@example.com', { width: 320, height: 720 });
  await signedIn.locator('.profile summary').click();
  await signedIn.getByRole('button', { name: 'Install app' }).waitFor();
  assert.equal(await signedIn.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('Install app uses the native prompt when offered and hides after installation', async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  const install = page.getByRole('button', { name: 'Install app' });
  await install.waitFor();
  await page.evaluate(() => {
    const offer = new Event('beforeinstallprompt', { cancelable: true });
    offer.prompt = () => {
      document.body.dataset.prompted = 'true';
      return Promise.resolve({ outcome: 'accepted' });
    };
    window.dispatchEvent(offer);
  });
  await install.click();
  assert.equal(await page.locator('body').getAttribute('data-prompted'), 'true');
  assert.equal(await page.getByRole('dialog', { name: 'Install Better Weekly' }).isVisible(), false);
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await install.waitFor({ state: 'hidden' });
});

test('Chromium accepts Better Weekly’s install manifest', async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByRole('button', { name: 'Install app' }).waitFor();
  const cdp = await page.context().newCDPSession(page);
  const { errors, parsed } = await cdp.send('Page.getAppManifest');
  assert.deepEqual(errors, []);
  assert.equal(parsed.scope, new URL('/', page.url()).href);
  const icons = await page.evaluate(async () => {
    const manifest = await fetch('/manifest.webmanifest').then(response => response.json());
    const assets = await Promise.all(manifest.icons.map(async ({ src, sizes }) => {
      const asset = await fetch(src).then(response => response.blob());
      const bitmap = await createImageBitmap(asset);
      return { src, sizes, actual: bitmap.width + 'x' + bitmap.height, type: asset.type };
    }));
    return { assets, favicon: document.querySelector('link[rel="icon"]').getAttribute('href'),
      apple: document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href') };
  });
  assert.deepEqual(icons.assets, [192, 512].map(size => ({
    src: '/app-icon-' + size + '.png', sizes: size + 'x' + size,
    actual: size + 'x' + size, type: 'image/png',
  })));
  assert.equal(icons.favicon, icons.assets[0].src);
  assert.equal(icons.apple, icons.assets[0].src);
  assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, []);
});

test('The installed app animates the wordmark, then reveals sign-in', async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const nativeMatch = window.matchMedia.bind(window);
    window.matchMedia = query => query === '(display-mode: standalone)'
      ? { matches: true, addEventListener() {} } : nativeMatch(query);
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port, { waitUntil: 'commit' });
  const splash = page.locator('.launch-screen');
  await splash.getByText('Better Weekly', { exact: true }).waitFor();
  assert.equal(await splash.locator('img, .mark').count(), 0);
  await page.waitForFunction(() => {
    const word = document.querySelector('.launch-wordmark span');
    return word && getComputedStyle(word).animationName === 'launch-type';
  });
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  await splash.waitFor({state:'detached',timeout:5000});
  assert.equal(await splash.count(), 0);
});

test('Installed app respects reduced motion and immediately reveals sign-in',async()=>{
 const page=await browser.newPage({reducedMotion:'reduce'});page.setDefaultTimeout(5000);
 await page.addInitScript(()=>{const match=window.matchMedia.bind(window);window.matchMedia=query=>query==='(display-mode: standalone)'?{matches:true,addEventListener(){}}:match(query);});
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
 await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
 assert.equal(await page.locator('.launch-screen').count(),0);
});

test('Mobile restores the five prototype tabs and keeps the dated activity reachable', async () => {
  const alex = await signIn('alex@example.com', {width:320,height:720});
  const sam = await signIn('sam@example.com', mobile);
  const tabs = alex.getByRole('navigation', {name:'Main navigation'});
  assert.deepEqual(await tabs.getByRole('link').allTextContents(),['Week','To-do','Goals','Reviews','Inbox']);
  assert.equal(await tabs.locator('svg').count(),5);
  assert.equal(await alex.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  await alex.goto(new URL('#activity/2026-12-07',alex.url()).href);
  await alex.getByLabel('Activity',{exact:true}).fill('Go for a walk');
  await alex.getByRole('button',{name:'Propose activity'}).click();
  await alex.getByText('Waiting for Sam',{exact:true}).waitFor();
  await sam.goto(new URL('#activity/2026-12-07',sam.url()).href);
  await sam.getByRole('button',{name:'Agree to this plan'}).click();
  await sam.getByText('Agreed by both',{exact:true}).waitFor();
  await sam.getByRole('link',{name:'Back to week'}).click();
  await sam.getByRole('link',{name:/Go for a walk/}).waitFor();
  await nav(sam,'Reviews').click();
  await sam.getByRole('link',{name:'Quarterly review'}).click();
  await sam.getByRole('heading',{name:'Quarterly review',exact:true}).waitFor();
  await nav(sam,'Inbox').click();
  await sam.getByRole('heading',{name:'Inbox',exact:true}).waitFor();
});

test('An offline to-do and completion survive reopen and sync exactly once', async () => {
  const page = await signIn('sam@example.com',mobile);
  await nav(page,'To-do').click();
  await page.getByRole('heading',{name:'Daily to-do'}).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
    window.dispatchEvent(new Event('offline'));
  });
  await page.getByLabel('New to-do').fill('Offline travel list');
  await page.getByLabel('New to-do').press('Enter');
  await page.getByRole('checkbox',{name:'Complete Offline travel list'}).click();
  await page.getByText('Offline · 2 edits queued',{exact:true}).waitFor();
  await page.addInitScript(() => {Object.defineProperty(navigator,'onLine',{value:false,configurable:true});});
  await page.reload();
  await taskView(page,'completed');await page.locator('#todo-open del').filter({hasText:'Offline travel list'}).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator,'onLine',{value:true,configurable:true});
    window.dispatchEvent(new Event('online'));
  });
  await page.getByText('Offline · 2 edits queued',{exact:true}).waitFor({state:'hidden'});
  assert.equal(tables.daily_todos.filter(row=>row.title==='Offline travel list' && row.completed_at).length,1);
  const otherDevice=await signIn('sam@example.com',desktop);
  await nav(otherDevice,'To-do').click();
  await taskView(otherDevice,'completed');await otherDevice.locator('#todo-open del').filter({hasText:'Offline travel list'}).waitFor();
});

test('The production service worker can reopen the app shell without a network', async () => {
  const outDir = await mkdtemp(join(tmpdir(),'better-weekly-build-'));
  let app;
  let context;
  const nodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await build({build:{outDir},logLevel:'error'});
    assert.match(await readFile(join(outDir,'sw.js'),'utf8'),/shellPrefix \+ 'build-[a-f0-9]{16}'/);
    app = await preview({build:{outDir},preview:{port:0,host:'127.0.0.1'},logLevel:'error'});
    context = await browser.newContext({viewport:mobile});
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto('http://127.0.0.1:' + app.httpServer.address().port);
    await page.getByRole('heading',{name:'Sign in'}).waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller != null);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('heading',{name:'Sign in'}).waitFor();
  } finally {
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
    await context?.close();
    if (app) await new Promise(resolve => app.httpServer.close(resolve));
    await rm(outDir,{recursive:true,force:true});
  }
});

test('Signing out clears the cached private workspace before another account opens it', async () => {
  const page = await signIn('sam@example.com',mobile);
  await nav(page,'To-do').click();
  await page.getByRole('heading',{name:'Daily to-do'}).waitFor();
  await page.locator('.profile summary').click();
  await page.getByRole('button',{name:'Sign out'}).click();
  await page.getByRole('heading',{name:'Sign in'}).waitFor();
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k=>k.startsWith('better-weekly-offline:'))),[]);
  await page.goBack();
  await page.getByRole('heading',{name:'Sign in'}).waitFor();
  await page.getByLabel('Email').fill('alex@example.com');
  await page.getByLabel('Password',{exact:true}).fill('fixture-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await nav(page,'To-do').click();
  await page.getByRole('heading',{name:'Daily to-do'}).waitFor();
  assert.equal(await page.getByText('Offline travel list').count(),0);
});

test('An expired hosted session returns to sign-in and removes private cached copies', async () => {
  const page = await signIn('alex@example.com',mobile);
  await page.route(api + '/rest/v1/rpc/workspace_snapshot*', route => {
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*'};
    return route.request().method() === 'OPTIONS' ? route.fulfill({status:204,headers}) :
      route.fulfill({status:401,json:{code:'PGRST301',message:'JWT expired'},headers});
  });
  await page.getByRole('button',{name:'Refresh'}).click();
  await page.getByText('Your session ended. Sign in again to reopen your workspace.').waitFor();
  await page.getByRole('heading',{name:'Sign in'}).waitFor();
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k=>k.startsWith('better-weekly-offline:'))),[]);
});

test('Goal filters, priority ownership and dated Wednesday links remain distinct', async () => {
  const alex = await signIn('alex@example.com', mobile);
  const sam = await signIn('sam@example.com', desktop);
  const {lagosWeek}=await import('../app/week.js');
  tables.weekly_priorities.push({id:randomUUID(),workspace_id:workspace,owner_id:users.get('alex@example.com').id,week_start:lagosWeek(),slot:0,title:'Outline the first article',status:'on_track'});
  await nav(alex,'Goals').click();
  const alexEditor=section(alex,'Add an annual goal');await alexEditor.locator('details>summary').click();await alexEditor.getByLabel('Goal',{exact:true}).fill('Write more often');
  await alex.getByRole('button',{name:'Add annual goal',exact:true}).click();
  await section(alex,'Goal path').getByText('Write more often',{exact:true}).waitFor();
  await nav(sam,'Goals').click();
  const annualEditor=section(sam,'Add an annual goal');await annualEditor.locator('details>summary').click();await annualEditor.getByLabel('Goal',{exact:true}).fill('Make room for rest');await annualEditor.getByLabel('Share with my partner').check();
  await sam.getByRole('button',{name:'Add annual goal'}).click();
  await section(sam,'Goal path').getByText('Make room for rest',{exact:true}).waitFor();
  await alex.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal(await alex.getByRole('button',{name:'You',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await alex.getByRole('button',{name:'Both goals',exact:true}).count(),0);
  assert.equal(await alex.getByRole('button',{name:'Together',exact:true}).count(),0);
  await alex.getByRole('button',{name:'Sam',exact:true}).click();
  await section(alex,'Goal path').getByText('Make room for rest',{exact:true}).waitFor();
  assert.equal(await section(alex,'Goal path').getByText('Write more often',{exact:true}).count(),0);
  assert.equal(await alex.getByRole('button',{name:'Add annual goal',exact:true}).count(),0);
  assert.equal(await alex.getByRole('heading',{name:'Add a monthly goal',exact:true}).count(),0);
  await alex.getByRole('button',{name:'You',exact:true}).click();
  await section(alex,'Goal path').getByText('Write more often',{exact:true}).waitFor();
  assert.equal(await section(alex,'Goal path').getByText('Make room for rest',{exact:true}).count(),0);
  assert.equal(await alex.locator('form[data-form=annual]').count(),1);
  await nav(alex,'Week').click();
  const link = alex.getByRole('link',{name:'Outline the first article',exact:true});
  const destination = await link.getAttribute('href');
  await link.click();
  await alex.getByLabel('Priority title',{exact:true}).waitFor();
  await alex.getByLabel('Blocker',{exact:true}).waitFor();
  await sam.goto(new URL(destination,sam.url()).href);
  await sam.getByRole('heading',{name:'Outline the first article',exact:true}).waitFor();
  assert.equal(await sam.getByLabel('Priority title',{exact:true}).count(),0);
  await alex.getByRole('link',{name:'Back to week',exact:true}).click();
  await alex.locator('.focus-card').getByRole('heading').waitFor();
  const schedule=alex.locator('.week-disclosure');
  assert.equal(await schedule.evaluate(el=>el.open),false);
  await schedule.getByText('Weekly schedule',{exact:true}).click();
  assert.equal(await schedule.evaluate(el=>el.open),true);
  const dated = await schedule.getByRole('link',{name:/Wednesday · Midweek/}).getAttribute('href');
  await alex.getByRole('button',{name:'Next week',exact:true}).click();
  await alex.goto(new URL(dated,alex.url()).href);
  await alex.getByRole('heading',{name:'Check-ins',exact:true}).waitFor();
  assert.equal(await alex.locator('#checkin-kind').inputValue(),'wednesday');
  await alex.getByLabel('How did it go?').fill(' ');
  await alex.getByRole('button',{name:'Save check-in'}).click();
  assert.equal(await alex.getByLabel('How did it go?').evaluate(input=>input.validationMessage),'Enter a value before saving.');
});

test('Quarter review has real period navigation, shared reflection, and full-quarter progress', async()=>{
  const alex=await signIn('alex@example.com',{width:320,height:740});
  const sam=await signIn('sam@example.com',{width:320,height:740});
  const {quarterStart,lagosWeek,moveDays}=await import('../app/week.js');
  const quarter=quarterStart(lagosWeek());
  const old=moveDays(quarter,7);
  const id=users.get('alex@example.com').id;
  const olderPriority={id:randomUUID(),workspace_id:workspace,owner_id:id,week_start:old,slot:2,title:'Earlier quarter evidence',status:'done'};
  tables.weekly_priorities.push(olderPriority);
  try {
    await alex.goto(new URL('#quarter/'+quarter,alex.url()).href);
    await alex.getByRole('heading',{name:'Your recorded progress',exact:true}).waitFor();
    const recap=section(alex,'Your recorded progress');
    await recap.getByText('See priorities and blockers').click();
    await recap.getByText('Earlier quarter evidence',{exact:true}).waitFor();
    await alex.getByRole('button',{name:'Open reflection',exact:true}).click();
    assert.equal(await alex.getByLabel('Goal adjustments',{exact:true}).count(),0);
    assert.equal(await alex.getByRole('heading',{name:'Goal decisions',exact:true}).count(),0);
    await alex.getByLabel('Progress',{exact:true}).fill('Published quarterly fixture');
    await alex.getByRole('button',{name:'Save review',exact:true}).click();
    await alex.getByRole('button',{name:'Edit reflection',exact:true}).waitFor();
    assert.equal(await alex.locator('#quarter-plan').count(),0);
    assert.equal(await alex.getByText('Next quarter’s shared activity',{exact:true}).count(),0);
    await sam.goto(new URL('#quarter/'+quarter,sam.url()).href);
    await sam.getByRole('heading',{name:'Your recorded progress',exact:true}).waitFor();
    await sam.getByText('Published quarterly fixture',{exact:true}).waitFor();
    assert.equal(await sam.getByText('Goal adjustments',{exact:true}).count(),0);
    assert.equal(await sam.getByLabel('Progress',{exact:true}).inputValue(),'');
    const next=await alex.getByRole('link',{name:'Next quarter ›',exact:true}).getAttribute('href');
    await alex.getByRole('link',{name:'Next quarter ›',exact:true}).click();
    await alex.waitForURL('**/'+next.split('/').at(-1));
    await alex.getByRole('button',{name:'Open reflection',exact:true}).waitFor();
    assert.equal(await alex.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  } finally { tables.weekly_priorities.splice(tables.weekly_priorities.indexOf(olderPriority),1); }
});

test('Account dropdown shows a chevron and closes outside, on Escape and after an action',async()=>{
  const page=await signIn('alex@example.com',{width:320,height:720});
  const profile=page.locator('.profile');
  const trigger=profile.locator('summary');
  assert.equal(await trigger.locator('.profile-chevron').isVisible(),true);
  await trigger.click();
  assert.equal(await profile.evaluate(el=>el.open),true);
  assert.equal(await profile.locator('a[href="/privacy.html"],a[href="/terms.html"]').count(),0);
  await page.getByRole('heading',{name:'This week',exact:true}).click({position:{x:5,y:10}});
  assert.equal(await profile.evaluate(el=>el.open),false);
  await trigger.click();
  await page.keyboard.press('Escape');
  assert.equal(await profile.evaluate(el=>el.open),false);
  assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
  await trigger.click();
  await profile.getByRole('button',{name:'Install app'}).click();
  await page.getByRole('dialog',{name:'Install Better Weekly'}).waitFor();
  assert.equal(await profile.evaluate(el=>el.open),false);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement===document.querySelector('.profile summary'));
  assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
  await trigger.click();
  await profile.getByRole('link',{name:'Settings',exact:true}).click();
  await page.getByRole('heading',{name:'Settings',exact:true}).waitFor();
  assert.equal(await profile.evaluate(el=>el.open),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('Google Calendar settings offer a connection and never request credentials in the browser',async()=>{
 const page=await signIn('alex@example.com',{width:320,height:720});
 await page.locator('.profile summary').click();
 await page.getByRole('link',{name:'Settings',exact:true}).click();
 await page.getByRole('heading',{name:'Google Calendar',exact:true}).waitFor();
 await page.getByRole('button',{name:'Connect Google Calendar',exact:true}).waitFor();
 assert.equal(await page.locator('input[name="client_secret"]').count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});

test('Settings feedback uses a fixed three-second toast without scrolling or closing the form',async()=>{
 const page=await signIn('alex@example.com',{width:375,height:812});
 await page.locator('.profile summary').click();
 await page.getByRole('link',{name:'Settings',exact:true}).click();
 const schedules=section(page,'Individual check-in schedules');
 await schedules.getByText('Wednesday · Midweek',{exact:true}).click();
 const detail=schedules.locator('details').first();
 await detail.getByLabel('Time in Lagos',{exact:true}).fill('18:30');
 await detail.getByRole('button',{name:'Save this schedule',exact:true}).click();
 const toast=page.locator('#announcement');
 await toast.getByText('Check-in schedule saved.',{exact:true}).waitFor();
 assert.equal(await detail.evaluate(el=>el.open),true);
 assert.equal(await detail.getByLabel('Time in Lagos',{exact:true}).inputValue(),'18:30');
 assert.equal(await toast.evaluate(el=>getComputedStyle(el).position),'fixed');
 assert.equal(await toast.evaluate(el=>el.classList.contains('feedback-floating')),true);
 await toast.getByRole('button',{name:'Dismiss message'}).click();
 assert.equal(await toast.textContent(),'');
 await page.setViewportSize({width:820,height:900});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.setViewportSize({width:320,height:740});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
});
test('Calendar settings controls use full-width fieldsets and remain responsive',async()=>{
 const context=await browser.newContext({viewport:{width:320,height:740}});
 await context.route(api+'/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/functions/v1/google-calendar'&&route.request().method()==='POST'){
    return route.fulfill({json:{ready:true,connected:true,lastSync:null,eventTypes:['wednesday','friday','sunday','activities','quarter'],reminderMinutes:10},headers:{'access-control-allow-origin':'*'}});
  }
  return fixture(route);
 });
 const page=await context.newPage();page.setDefaultTimeout(5000);
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/#settings');
 await page.getByLabel('Email').fill('alex@example.com');await page.getByLabel('Password',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 const calendar=section(page,'Google Calendar');await calendar.getByText('First sync pending',{exact:true}).waitFor();
 const widths=await calendar.locator('fieldset').evaluate(el=>({field:el.getBoundingClientRect().width,form:el.parentElement.getBoundingClientRect().width}));
 assert.ok(Math.abs(widths.field-widths.form)<2);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.setViewportSize({width:1440,height:900});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await context.close();
});

test('Loading skeletons resolve to one snapshot and same-week navigation reuses it',async()=>{
 const context=await browser.newContext({viewport:mobile});await context.route(api+'/**',fixture);
 const page=await context.newPage();page.setDefaultTimeout(6000);
 let calls=0,release;
 const gate=new Promise(resolve=>{release=resolve;});
 await page.route(api+'/rest/v1/rpc/workspace_snapshot',async route=>{
   if(route.request().method()==='POST'){calls++;if(calls===1)await gate;}
   return fixture(route);
 });
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
 await page.getByLabel('Email').fill('sam@example.com');
 await page.getByLabel('Password',{exact:true}).fill('fixture-password');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Loading your workspace'}).waitFor();
 assert.ok(await page.locator('.skeleton-card').count()>0);
 release();
 await page.getByRole('heading',{name:'This week',exact:true}).waitFor();
 const loaded=calls;
 await nav(page,'Goals').click();await page.getByRole('heading',{name:'Goal path'}).waitFor();
 await nav(page,'To-do').click();await page.getByRole('heading',{name:'Daily to-do'}).waitFor();
 await nav(page,'Week').click();await page.getByRole('heading',{name:'This week',exact:true}).waitFor();
 assert.equal(calls,loaded);
 await context.close();
});
test('A partner update arrives automatically without refresh and waits for unsaved input',async()=>{
 const alex=await signIn('alex@example.com',desktop),sam=await signIn('sam@example.com',mobile);
 try{
  await nav(alex,'Goals').click();await nav(sam,'Goals').click();
  await sam.getByRole('button',{name:'Alex',exact:true}).click();
  const label='Automatic live goal '+randomUUID().slice(0,6);
  const annualEditor=section(alex,'Add an annual goal');await annualEditor.locator('details>summary').click();await annualEditor.getByLabel('Goal',{exact:true}).fill(label);await annualEditor.getByLabel('Share with my partner').check();
  await alex.getByRole('button',{name:'Add annual goal',exact:true}).click();
  await section(alex,'Goal path').getByText(label,{exact:true}).waitFor();
  // Focus recovery is automatic, without a user pressing the refresh button.
  await sam.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await section(sam,'Goal path').getByText(label,{exact:true}).waitFor({timeout:18000});
  await sam.getByRole('button',{name:'You',exact:true}).click();
  const samEditor=section(sam,'Add an annual goal');await samEditor.locator('details>summary').click();const input=samEditor.getByLabel('Goal',{exact:true});
  await input.fill('Unsaved goal draft');
  await annualEditor.locator('details').evaluate(el=>{el.open=true;});await annualEditor.getByLabel('Goal',{exact:true}).fill(label+' second');await annualEditor.getByLabel('Share with my partner').check();
  await alex.getByRole('button',{name:'Add annual goal',exact:true}).click();
  await section(alex,'Goal path').getByText(label+' second',{exact:true}).waitFor();
  await sam.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await sam.getByText('New updates received. Finish your current edits to see them.',{exact:true}).waitFor({timeout:18000});
  assert.equal(await input.inputValue(),'Unsaved goal draft');
  await sam.getByRole('button',{name:'Add annual goal',exact:true}).click();
  await section(sam,'Goal path').getByText('Unsaved goal draft',{exact:true}).waitFor();
  await sam.getByRole('button',{name:'Alex',exact:true}).click();
  await section(sam,'Goal path').getByText(label+' second',{exact:true}).waitFor();
 }finally{await alex.context().close();await sam.context().close();}
});

test('Annual goal editing belongs to Goals and is available only to the owner',async()=>{
 const alex=await signIn('alex@example.com',mobile),sam=await signIn('sam@example.com',mobile);
 await nav(alex,'Goals').click();
 const panel=section(alex,'Manage annual goals');
 await panel.getByText('Edit an annual goal',{exact:true}).click();
 const goal=tables.annual_goals.find(x=>x.owner_id===users.get('alex@example.com').id);
 const old=goal.title;
 await panel.getByRole('combobox',{name:'Annual goal',exact:true}).selectOption(goal.id);
 await panel.getByLabel('Revised goal',{exact:true}).fill(old+' revised');
 await panel.getByRole('button',{name:'Save goal changes'}).click();
 await section(alex,'Goal path').getByText(old+' revised',{exact:true}).waitFor();
 assert.ok(tables.goal_decisions.some(x=>x.goal_id===goal.id&&x.earlier_title===old));
 await nav(sam,'Goals').click();await sam.getByRole('button',{name:'Alex',exact:true}).click();
 assert.equal(await sam.getByRole('heading',{name:'Manage annual goals',exact:true}).count(),0);
});

test('Email reminder options and own-account test action appear in Settings',async()=>{
 const page=await signIn('alex@example.com',mobile);
 await page.locator('.profile summary').click();await page.getByRole('link',{name:'Settings',exact:true}).click();
 const panel=section(page,'Email reminders');
 await panel.getByRole('button',{name:'Send test email',exact:true}).waitFor();
 const email=section(page,'Default reminders').getByLabel('Email',{exact:true});
 await email.check();await section(page,'Default reminders').getByRole('button',{name:'Save preferences',exact:true}).click();
 await page.locator('#announcement').getByText('Reminder preferences saved.',{exact:true}).waitFor();
 assert.equal(await section(page,'Default reminders').getByLabel('Email',{exact:true}).isChecked(),true);
 await panel.getByRole('button',{name:'Send test email',exact:true}).click();
 await page.locator('#announcement').getByText('Test email queued to your account address. Check your inbox and spam folder.',{exact:true}).waitFor();
});

test('A pending partner invitation can be sent from Settings after confirmation',async()=>{
 const page=await signIn('alex@example.com',mobile);
 let sent=0;
 await page.route(api+'/rest/v1/rpc/partner_invite_status',route=>route.fulfill({json:{available:true,email_status:sent?'accepted':null},headers:{'access-control-allow-origin':'*'}}));
 await page.route(api+'/functions/v1/send-partner-invite',route=>{
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST,OPTIONS'}});
  sent++;return route.fulfill({json:{accepted:true},headers:{'access-control-allow-origin':'*'}});
 });
 await page.locator('.profile summary').click();await page.getByRole('link',{name:'Settings',exact:true}).click();
 const panel=section(page,'Partner invitation');
 await panel.getByRole('button',{name:'Send invitation email',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Email a new partner invitation?'});
 await dialog.getByRole('button',{name:'Cancel'}).click();assert.equal(sent,0);
 await panel.getByRole('button',{name:'Send invitation email',exact:true}).click();
 await dialog.getByRole('button',{name:'Send invitation',exact:true}).click();
 await page.locator('#announcement').getByText('Invitation accepted by the email provider. Your partner should check their inbox and spam folder.',{exact:true}).waitFor();
 assert.equal(sent,1);
});


test('Goal categories, progress, timeline in Reviews, register and shared comments work across partners',async()=>{
 tables.annual_goals.length=0;tables.monthly_goals.length=0;tables.goal_categories.length=0;tables.goal_reflections.length=0;
 const alex=await signIn('alex@example.com',desktop);let sam=await signIn('sam@example.com',mobile);
 await nav(alex,'Goals').click();
 await section(alex,'Goal path').getByRole('button',{name:'Create your first annual goal'}).waitFor();
 assert.equal(await alex.locator('.goal-editors').count(),1,'goal creation forms should appear only once');
 assert.equal(await alex.locator('.goal-map-panel').evaluate(el=>el.previousElementSibling?.classList.contains('goal-editors')),true,'goal creation controls should sit immediately before Goal path');
 const annualToggle=alex.locator('#annual-goal-editor'),monthlyToggle=alex.locator('#monthly-goal-editor');
 await annualToggle.locator('summary').click();
 await monthlyToggle.locator('summary').click();
 assert.equal(await annualToggle.evaluate(el=>el.open),false,'opening monthly should close annual');
 assert.equal(await monthlyToggle.evaluate(el=>el.open),true,'monthly should open when selected');
 assert.equal(await alex.getByRole('heading',{name:'At a glance'}).count(),0,'the year overview belongs on Reviews, not Goals');
 await alex.locator('#goal-category-menu>summary').click();
 const closeControl=alex.locator('#goal-category-menu>summary');
 assert.equal(await closeControl.evaluate(el=>getComputedStyle(el).position),'relative','open category menu control should stay beside the Goals heading');
 const menuPanel=alex.locator('#goal-category-menu .goal-category-menu-body');
 assert.equal(await menuPanel.locator('.goal-theme-editor').count(),0,'Theme of the Year should not appear inside the Goals menu');
 const themePanel=alex.locator('.goal-theme-editor');
 assert.equal(await themePanel.count(),1,'Theme of the Year should appear once on the Goals page');
 const themeContent=themePanel.locator('.goal-theme-editor-content');
 assert.equal(await themeContent.count(),1,'Theme of the Year content should have a dedicated inset wrapper');
 assert.equal(await themeContent.evaluate(el=>getComputedStyle(el).paddingTop),'20px','Theme of the Year content should have visible vertical inset');
 assert.equal(await themeContent.evaluate(el=>getComputedStyle(el).paddingLeft),'22px','Theme of the Year content should have visible horizontal inset');
 assert.equal(await themePanel.locator('input[name="phrase"]').evaluate(el=>getComputedStyle(el).paddingLeft),'14px','theme text should have space inside its input border');
 assert.equal(await menuPanel.evaluate(el=>getComputedStyle(el).position),'absolute','category popup should be anchored below the menu control');
 const controlBox=await closeControl.boundingBox(),panelBox=await menuPanel.boundingBox();
 assert.ok(panelBox.y>=controlBox.y+controlBox.height,'category popup should begin below the menu control so the X remains unobstructed');
 assert.equal(await closeControl.locator('span').textContent(),'Menu','keep the menu label unchanged when open');
 assert.equal(await closeControl.locator('span').evaluate(el=>getComputedStyle(el).order),'1','menu label should appear before the X icon');
 assert.equal(await closeControl.locator('.goal-menu-close-icon').evaluate(el=>getComputedStyle(el).order),'2','X icon should sit immediately to the right of the label');
 assert.equal(await closeControl.locator('.goal-menu-close-icon').evaluate(el=>getComputedStyle(el).color),'rgb(176, 138, 75)','X icon should use a muted amber tone');
 await alex.getByLabel('New category').fill('Education');
 await alex.getByLabel('Colour').selectOption('purple');
 await alex.getByRole('button',{name:'Create category'}).click();
 await alex.locator('.goal-category-item input[name=name]').first().waitFor();assert.equal(await alex.locator('.goal-category-item input[name=name]').first().inputValue(),'Education');
 await alex.locator('#goal-category-menu>summary').click();
 const annualSection=section(alex,'Add an annual goal');
 await annualSection.locator('details>summary').click();
 await annualSection.getByLabel('Goal',{exact:true}).fill('Complete my MSc applications');
 await annualSection.locator('select[name=category_id]').selectOption({label:'Education'});
 assert.equal(await annualSection.getByLabel('Share with my partner (on by default)').isChecked(),true);
 await annualSection.getByRole('button',{name:'Add annual goal'}).click();
 await section(alex,'Goal path').getByText('Complete my MSc applications',{exact:true}).waitFor();

 const deleteControl=section(alex,'Goal path').locator('.goal-node').filter({hasText:'Complete my MSc applications'}).locator('.goal-delete');
 assert.equal(await deleteControl.evaluate(el=>getComputedStyle(el).color),'rgb(169, 107, 18)','goal delete text should use amber');
 const goal=tables.annual_goals.find(g=>g.title==='Complete my MSc applications');
 assert.equal(goal.category_id,tables.goal_categories.find(c=>c.name==='Education').id);
 assert.equal(goal.is_shared,true);
 const monthlySection=section(alex,'Add a monthly goal');
 await monthlySection.locator('details>summary').click();
 await monthlySection.getByLabel('Goal',{exact:true}).fill('Submit the first application');
 await monthlySection.getByLabel('Month',{exact:true}).fill('2027-01');
 await monthlySection.locator('select[name=annual]').selectOption(goal.id);
 assert.equal(await monthlySection.getByLabel('Share with my partner (on by default)').isChecked(),true);
 await monthlySection.getByRole('button',{name:'Add monthly goal'}).click();
 await section(alex,'Goal path').getByText('Submit the first application',{exact:true}).waitFor();
 const month=tables.monthly_goals.find(g=>g.title==='Submit the first application');
 const manage=section(alex,'Goal path').locator('.goal-node-monthly').filter({hasText:'Submit the first application'}).locator('..').locator('details.goal-manage');
 await manage.locator('summary').click();
 await manage.getByLabel('Progress',{exact:true}).evaluate(el=>{el.value='75';el.dispatchEvent(new Event('input',{bubbles:true}));});
 assert.equal(await manage.locator('.goal-progress-value').textContent(),'75%','slider value should update while dragging');
 await manage.locator('select[name=status]').selectOption('in_progress');
 await manage.getByRole('button',{name:'Minimise update progress'}).click();
 assert.equal(await manage.evaluate(el=>el.open),false,'minimise should collapse the progress editor');
 await manage.locator('summary').click();
 assert.equal(await manage.getByLabel('Progress',{exact:true}).inputValue(),'75','minimise and reopen should preserve unsaved progress');
 assert.equal(await manage.locator('select[name=status]').inputValue(),'in_progress','minimise and reopen should preserve the selected status');
 await manage.getByRole('button',{name:'Save progress'}).click();
 await section(alex,'Goal path').getByText('75% complete',{exact:true}).first().waitFor();
 assert.equal(tables.monthly_goals.find(g=>g.id===month.id).progress,75);
 await nav(sam,'Goals').click();
 await sam.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await sam.getByRole('button',{name:'Alex',exact:true}).click();
 await section(sam,'Goal path').getByText('Complete my MSc applications',{exact:true}).waitFor();
 await section(sam,'Goal path').getByText('Submit the first application',{exact:true}).waitFor();
 assert.equal(await sam.getByRole('button',{name:'Add annual goal'}).count(),0);
 const reflect=section(sam,'Goal path').locator('.goal-node-monthly').filter({hasText:'Submit the first application'}).locator('..').locator('details.goal-reflection');
 await reflect.locator('summary').click();
 await reflect.getByLabel('Comment',{exact:true}).fill('You are making good progress.');
 await reflect.getByRole('button',{name:'Minimise add a comment'}).click();
 assert.equal(await reflect.evaluate(el=>el.open),false,'minimise should collapse the comment editor');
 await reflect.locator('summary').click();
 assert.equal(await reflect.getByLabel('Comment',{exact:true}).inputValue(),'You are making good progress.','minimise and reopen should preserve the comment draft');
 await reflect.getByRole('button',{name:'Post comment'}).click();
 await section(sam,'Goal path').getByText('You are making good progress.').waitFor();
 assert.equal(tables.goal_reflections.length,1,'partner reflection should be persisted');
 assert.equal(tables.goal_reflections[0].monthly_goal_id,month.id,'reflection should reference the monthly goal');
 assert.equal(tables.goal_reflections[0].author_id,users.get('sam@example.com').id,'reflection should retain the partner as its author');
 const alexSnapshot=fixtureSnapshot(users.get('alex@example.com').id,{p_week:(await import('../app/week.js')).lagosWeek()});assert.equal(alexSnapshot.goalReflections.length,1,'shared reflection should be included in the owner snapshot');
 await sam.context().close();sam=await signIn('sam@example.com',mobile);await nav(sam,'Goals').click();await sam.getByRole('button',{name:'Alex',exact:true}).click();
 await section(sam,'Goal path').getByText('You are making good progress.').waitFor();
 await nav(alex,'Goals').click();
 await alex.getByLabel('Filter by type').selectOption('Monthly');
 await alex.getByLabel('Filter by category').selectOption(tables.goal_categories.find(c=>c.name==='Education').id);
 await alex.getByLabel('Filter by status').selectOption('in_progress');
 await alex.getByRole('row').filter({hasText:'Submit the first application'}).waitFor();
 assert.equal(await alex.getByRole('row').filter({hasText:'Complete my MSc applications'}).count(),0);
 await nav(alex,'Reviews').click();
 const glance=alex.locator('.review-goal-timeline');
 await glance.getByRole('heading',{name:'At a glance'}).waitFor();
 assert.equal(await glance.locator('.goal-month-cell').count(),12,'Reviews should show all twelve months');
 await alex.locator('#goal-year').selectOption('2027');
 await glance.getByText('Jan',{exact:true}).waitFor();
 assert.equal(await glance.locator('.goal-month-cell').first().locator('strong').textContent(),'1','the selected year should include the linked monthly goal');
 await nav(alex,'Goals').click();
 await Promise.all([alex.context().close(),sam.context().close()]);
});
