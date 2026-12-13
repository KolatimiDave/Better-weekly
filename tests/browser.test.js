import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium as browserType } from 'playwright-core';
import chromium from '@sparticuz/chromium';
import { createServer } from 'vite';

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
    case 'eq': return value === target;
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
    if (table === 'daily_todos') return own(row);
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
  await section(sam, 'Partner’s priorities').getByText('Outline the first article').waitFor();
  assert.equal(await sam.getByRole('button', { name: 'Reopen' }).count(), 0);
  await nav(alex, 'Check-ins').click();
  await alex.getByLabel('How did it go?').fill('The outline is ready.');
  await alex.getByRole('button', { name: 'Save check-in' }).click();
  await section(alex, 'Saved check-ins').getByText('The outline is ready.', { exact: true }).waitFor();
  await nav(sam, 'Check-ins').click();
  await sam.getByRole('button', { name: 'Refresh' }).click();
  await sam.getByLabel('Response', { exact: true }).fill('Let’s talk through the first section.');
  await sam.getByRole('button', { name: 'Send response' }).click();
  await sam.getByText('Let’s talk through the first section.', { exact: true }).waitFor();
  await alex.getByRole('button', { name: 'Refresh' }).click();
  await alex.getByText('Let’s talk through the first section.', { exact: true }).waitFor();
  await nav(sam, 'Progress').click();
  await sam.getByRole('button', { name: 'Together' }).click();
  await sam.getByText('1 of 1', { exact: true }).waitFor();
  assert.equal(await sam.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('A private Sunday draft survives navigation and stays invisible to the partner', async () => {
  const alex = await signIn('alex@example.com', mobile);
  const sam = await signIn('sam@example.com', mobile);
  await nav(alex, 'Check-ins').click();
  await alex.locator('#checkin-kind').selectOption('sunday');
  await alex.getByLabel('How did it go?').fill('A private note about the week.');
  await alex.getByLabel('Share with my partner').uncheck();
  await nav(alex, 'Goals').click();
  await nav(alex, 'Check-ins').click();
  assert.equal(await alex.locator('#checkin-kind').inputValue(), 'sunday');
  assert.equal(await alex.getByLabel('How did it go?').inputValue(), 'A private note about the week.');
  assert.equal(await alex.getByLabel('Share with my partner').isChecked(), false);
  await alex.getByRole('button', { name: 'Save check-in' }).click();
  await section(alex, 'Saved check-ins').getByText('A private note about the week.', { exact: true }).waitFor();
  await nav(sam, 'Check-ins').click();
  await sam.getByRole('button', { name: 'Refresh' }).click();
  await section(sam, 'Saved check-ins').waitFor();
  assert.equal(await sam.getByText('A private note about the week.', { exact: true }).count(), 0);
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
  assert.equal(await page.getByLabel('Email').inputValue(), 'invitee@example.com');
  await page.getByLabel('Invite code').fill('od-1839');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'This week' }).waitFor();
  assert.match(await page.locator('.account').innerText(), /Fixture partner/);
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
  await renamed.locator('summary').filter({ hasText: /^Edit/ }).click();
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
