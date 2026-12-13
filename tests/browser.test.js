import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium as browserType } from 'playwright-core';
import chromium from '@sparticuz/chromium';
import { build, createServer, preview } from 'vite';
import { mkdtemp, rm } from 'node:fs/promises';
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
  annual_goals: [], monthly_goals: [], weekly_priorities: [], checkins: [], checkin_responses: [], daily_todos: [],
};
let browser;
let server;

const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = id => base64({ alg: 'HS256', typ: 'JWT' }) + '.' +
  base64({ exp: Math.floor(Date.now() / 1000) + 3600, sub: id }) + '.test';

before(async () => {
  process.env.VITE_SUPABASE_URL = api;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test-publishable-key';
  server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  browser = await browserType.launch({
    executablePath: await chromium.executablePath(), args: chromium.args.filter(arg => arg !== '--single-process'),
  });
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
  if (url.pathname === '/functions/v1/google-calendar') {
    const input=request.postDataJSON();
    if(input.action==='status')return send({ready:true,connected:false});
    if(input.action==='start')return send({url:'https://accounts.google.com/o/oauth2/v2/auth?state=test'});
    return send({saved:true});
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
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('fixture-password');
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
  await section(alex, 'Add an annual goal').getByLabel('Goal', { exact: true }).fill('Write more often');
  await alex.getByRole('button', { name: 'Add annual goal' }).click();
  await section(alex, 'Goal path').getByText('Write more often', { exact: true }).waitFor();
  await section(alex, 'Add a monthly goal').getByLabel('Goal', { exact: true }).fill('Outline four articles');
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
  await section(sam,'This week').getByText('0 of 0',{exact:true}).waitFor();
  await progressTabs.getByRole('button', { name: 'Alex', exact:true }).click();
  await section(sam,'This week').getByText('1 of 1', { exact: true }).waitFor();
  await progressTabs.getByRole('button',{name:'You',exact:true}).click();
  await section(sam,'This week').getByText('0 of 0',{exact:true}).waitFor();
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
  await page.getByLabel('Password').fill('fixture-password-for-invite');
  await page.getByLabel('Invite code').fill('XX-0000');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('status').getByText('Check the code and email. After five attempts, wait an hour and try again.').waitFor();
  assert.equal(await page.locator('form[data-form=signup] #announcement.error').count(),1);
  assert.equal(await page.getByLabel('Email').inputValue(), 'invitee@example.com');
  await page.getByLabel('Invite code').fill('od-1839');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'This week' }).waitFor();
  assert.match(await page.locator('.account-name').innerText(), /Fixture partner/);
});

test('Daily to-dos move to private history, can be sorted, found, reopened and removed', async () => {
  const alex = await signIn('alex@example.com', mobile);
  const sam = await signIn('sam@example.com', mobile);
  await nav(alex, 'To-do').click();
  for (const title of ['Zebra errands', 'Alpha notes']) {
    await alex.getByLabel('New to-do').fill(title);
    await alex.getByLabel('New to-do').press('Enter');
    const task = section(alex, 'Open').getByRole('listitem').filter({ hasText: title });
    await task.getByRole('checkbox').check();
    await section(alex, 'History').locator('del').filter({ hasText: title }).waitFor();
  }
  await alex.getByLabel('Sort history').selectOption('alphabetical');
  const history = section(alex, 'History');
  assert.deepEqual(await history.locator('del').allTextContents(), ['Alpha notes', 'Zebra errands']);
  await alex.getByLabel('Search history').fill('zEBRA');
  assert.deepEqual(await history.locator('del').allTextContents(), ['Zebra errands']);
  await alex.getByLabel('Search history').clear();
  await nav(sam, 'To-do').click();
  await sam.getByText('No completed to-dos yet.').waitFor();
  assert.equal(await sam.getByText('Alpha notes').count(), 0);
  await history.getByRole('listitem').filter({ hasText: 'Alpha notes' }).getByRole('checkbox').uncheck();
  const reopened = section(alex, 'Open').getByRole('listitem').filter({ hasText: 'Alpha notes' });
  await reopened.locator('summary').filter({ hasText: /^Edit/ }).click();
  await reopened.getByLabel('Title').fill('Keep these notes');
  await reopened.getByRole('button', { name: 'Save title' }).click();
  const renamed = section(alex, 'Open').getByRole('listitem').filter({ hasText: 'Keep these notes' });
  await renamed.locator('.todo-editor[open]').waitFor();
  await renamed.getByRole('status').getByText('To-do updated.',{exact:true}).waitFor();
  await renamed.getByText('Remove to-do', { exact: true }).click();
  await renamed.getByRole('button', { name: 'Confirm removal' }).click();
  await section(alex, 'Open').getByText('No open to-dos.').waitFor();
  await alex.reload();
  await history.locator('del').filter({ hasText: 'Zebra errands' }).waitFor();
  assert.equal(await alex.getByLabel('Sort history').inputValue(), 'alphabetical');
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
  await page.emulateMedia({ reducedMotion: 'reduce' });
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
  assert.equal(await splash.count(), 0);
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
  await section(page,'History').locator('del').filter({hasText:'Offline travel list'}).waitFor();
  await page.evaluate(() => {
    Object.defineProperty(navigator,'onLine',{value:true,configurable:true});
    window.dispatchEvent(new Event('online'));
  });
  await page.getByText('Offline · 2 edits queued',{exact:true}).waitFor({state:'hidden'});
  assert.equal(tables.daily_todos.filter(row=>row.title==='Offline travel list' && row.completed_at).length,1);
  const otherDevice=await signIn('sam@example.com',desktop);
  await nav(otherDevice,'To-do').click();
  await section(otherDevice,'History').locator('del').filter({hasText:'Offline travel list'}).waitFor();
});

test('The production service worker can reopen the app shell without a network', async () => {
  const outDir = await mkdtemp(join(tmpdir(),'better-weekly-build-'));
  let app;
  let context;
  const nodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    await build({build:{outDir},logLevel:'error'});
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
  await page.getByLabel('Password').fill('fixture-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await nav(page,'To-do').click();
  await page.getByRole('heading',{name:'Daily to-do'}).waitFor();
  assert.equal(await page.getByText('Offline travel list').count(),0);
});

test('An expired hosted session returns to sign-in and removes private cached copies', async () => {
  const page = await signIn('alex@example.com',mobile);
  await page.route(api + '/rest/v1/workspace_members*', route => {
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
  await nav(sam,'Goals').click();
  await section(sam,'Add an annual goal').getByLabel('Goal',{exact:true}).fill('Make room for rest');
  await sam.getByRole('button',{name:'Add annual goal'}).click();
  await section(sam,'Goal path').getByText('Make room for rest',{exact:true}).waitFor();
  await alex.getByRole('button',{name:'Refresh'}).click();
  await alex.getByRole('heading',{name:'This week'}).waitFor();
  await nav(alex,'Goals').click();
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
  assert.equal(await alex.getByRole('button',{name:'Add annual goal',exact:true}).count(),1);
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
    await alex.getByRole('heading',{name:'Quarterly review',exact:true}).waitFor();
    const recap=section(alex,'Your recorded progress');
    await recap.getByText('See priorities and blockers').click();
    await recap.getByText('Earlier quarter evidence',{exact:true}).waitFor();
    await alex.getByRole('button',{name:'Open reflection',exact:true}).click();
    await alex.getByLabel('Progress',{exact:true}).fill('Published quarterly fixture');
    await alex.getByRole('button',{name:'Save review',exact:true}).click();
    await alex.getByRole('button',{name:'Open shared plan',exact:true}).waitFor();
    await sam.goto(new URL('#quarter/'+quarter,sam.url()).href);
    await sam.getByRole('heading',{name:'Quarterly review',exact:true}).waitFor();
    await sam.getByText('Published quarterly fixture',{exact:true}).waitFor();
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

test('Settings feedback stays beside the saved form and preserves the open disclosure',async()=>{
 const page=await signIn('alex@example.com',{width:375,height:812});
 await page.locator('.profile summary').click();
 await page.getByRole('link',{name:'Settings',exact:true}).click();
 const schedules=section(page,'Individual check-in schedules');
 await schedules.getByText('Wednesday · Midweek',{exact:true}).click();
 const detail=schedules.locator('details').first();
 await detail.getByLabel('Time in Lagos',{exact:true}).fill('18:30');
 await detail.getByRole('button',{name:'Save this schedule',exact:true}).click();
 await detail.getByRole('status').getByText('Check-in schedule saved.',{exact:true}).waitFor();
 assert.equal(await detail.evaluate(el=>el.open),true);
 assert.equal(await detail.getByLabel('Time in Lagos',{exact:true}).inputValue(),'18:30');
 assert.equal(await detail.locator('#announcement').evaluate(el=>getComputedStyle(el).position),'static');
 await detail.getByRole('button',{name:'Dismiss message'}).click();
 assert.equal(await page.locator('#announcement').textContent(),'');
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
 await page.getByLabel('Email').fill('alex@example.com');await page.getByLabel('Password').fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();
 const calendar=section(page,'Google Calendar');await calendar.getByText('First sync pending',{exact:true}).waitFor();
 const widths=await calendar.locator('fieldset').evaluate(el=>({field:el.getBoundingClientRect().width,form:el.parentElement.getBoundingClientRect().width}));
 assert.ok(Math.abs(widths.field-widths.form)<2);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.setViewportSize({width:1440,height:900});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await context.close();
});
