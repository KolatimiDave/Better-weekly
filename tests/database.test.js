import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const [alex, sam, stranger, space, other] = Array.from({ length: 5 }, (_, index) =>
  '10000000-0000-4000-8000-00000000000' + (index + 1));
const [annual, monthly, partnerAnnual, publicCheckin, privateCheckin] = Array.from({ length: 5 }, (_, index) =>
  '20000000-0000-4000-8000-00000000000' + (index + 1));

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users values ('${alex}'), ('${sam}'), ('${stranger}');
  `);
  await db.exec(await readFile(new URL('../db/001_weekly_loop.sql', import.meta.url), 'utf8'));
  await db.exec(`
    insert into workspaces (id) values ('${space}'), ('${other}');
    insert into workspace_members (workspace_id, user_id, position, display_name) values
      ('${space}', '${alex}', 1, 'Alex'), ('${space}', '${sam}', 2, 'Sam'),
      ('${other}', '${stranger}', 1, 'Outside');
  `);
});
after(() => db.close());

async function asUser(user, sql, params = []) {
  return db.transaction(async (transaction) => {
    await transaction.exec('set local role ' + (user ? 'authenticated' : 'anon'));
    await transaction.query("select set_config('request.jwt.claim.sub', $1, true)", [user ?? '']);
    return (await transaction.query(sql, params)).rows;
  });
}

test('A partner can read the goal hierarchy and outsiders cannot', async () => {
  const addAnnual = 'insert into annual_goals (id,workspace_id,owner_id,title,year) values ($1,$2,$3,$4,2026)';
  await asUser(alex, addAnnual, [annual, space, alex, 'Write regularly']);
  await asUser(sam, addAnnual, [partnerAnnual, space, sam, 'Make time to rest']);
  const addMonthly = "insert into monthly_goals (id,workspace_id,owner_id,annual_goal_id,title,month) values ($1,$2,$3,$4,'Write four drafts','2026-12-01')";
  await assert.rejects(asUser(alex, addMonthly, [monthly, space, alex, partnerAnnual]), { code: '23503' });
  await assert.rejects(asUser(stranger, addAnnual, [annual, space, alex, 'Unauthorized']), { code: '42501' });
  await asUser(alex, addMonthly, [monthly, space, alex, annual]);
  assert.equal((await asUser(sam, 'select id from monthly_goals'))[0].id, monthly);
  assert.equal((await asUser(stranger, 'select id from monthly_goals')).length, 0);
  await assert.rejects(asUser(null, 'select id from monthly_goals'), { code: '42501' });
});

test('Every priority links to a monthly goal and only three slots can be used', async () => {
  const add = "insert into weekly_priorities (workspace_id,owner_id,monthly_goal_id,title,week_start,slot) values ($1,$2,$3,'A weekly step','2026-12-07',$4)";
  for (const slot of [1, 2, 3]) await asUser(alex, add, [space, alex, monthly, slot]);
  await assert.rejects(asUser(alex, add, [space, alex, monthly, 4]), { code: '23514' });
  await assert.rejects(asUser(alex, add, [space, alex, monthly, 3]), { code: '23505' });
  await assert.rejects(asUser(sam, add, [space, sam, monthly, 1]), { code: '23503' });
  assert.equal((await asUser(sam, "update weekly_priorities set status='done' returning id")).length, 0);
  await asUser(alex, "update weekly_priorities set status='done' where slot=1");
  assert.equal((await asUser(sam, "select id from weekly_priorities where status='done'")).length, 1);
});

test('Private check-ins stay private and responses are limited to a shared partner check-in', async () => {
  const add = "insert into checkins (id,workspace_id,owner_id,week_start,kind,body,shared) values ($1,$2,$3,'2026-12-07',$4,'My update',$5)";
  await asUser(alex, add, [publicCheckin, space, alex, 'wednesday', true]);
  await asUser(alex, add, [privateCheckin, space, alex, 'sunday', false]);
  assert.deepEqual(await asUser(sam, 'select id from checkins'), [{ id: publicCheckin }]);
  assert.equal((await asUser(alex, 'select id from checkins')).length, 2);
  const reply = "insert into checkin_responses (workspace_id,author_id,checkin_id,body) values ($1,$2,$3,'How can I help?')";
  await assert.rejects(asUser(sam, reply, [space, sam, privateCheckin]), { code: '42501' });
  await assert.rejects(asUser(alex, reply, [space, alex, publicCheckin]), { code: '42501' });
  await asUser(sam, reply, [space, sam, publicCheckin]);
  assert.equal((await asUser(alex, 'select body from checkin_responses')).length, 1);
  assert.equal((await asUser(stranger, 'select body from checkin_responses')).length, 0);
  await asUser(alex, 'update checkins set shared=false where id=$1', [publicCheckin]);
  assert.equal((await asUser(sam, 'select body from checkin_responses')).length, 0);
});

test('Application accounts cannot join a workspace or switch role', async () => {
  await assert.rejects(asUser(stranger, 'insert into workspace_members (workspace_id,user_id,position,display_name) values ($1,$2,2,$3)', [space, stranger, 'Outside']), { code: '42501' });
  await assert.rejects(asUser(sam, 'update workspace_members set position=1'), { code: '42501' });
  assert.deepEqual(await asUser(sam, 'select display_name from workspace_members'), [{ display_name: 'Sam' }]);
});
