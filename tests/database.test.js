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
    create role service_role bypassrls;
    create schema auth;
    create schema vault;
    create table vault.secrets(name text primary key);
    create table auth.users (
      id uuid primary key, email text, raw_app_meta_data jsonb, raw_user_meta_data jsonb
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    insert into auth.users (id) values ('${alex}'), ('${sam}'), ('${stranger}');
  `);
  await db.exec(await readFile(new URL('../db/001_weekly_loop.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/002_invite_signup.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/003_auth_metadata_signup.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/004_daily_todos.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/005_short_invites.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/006_workspace_flows.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/007_offline_actions.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/008_reminders.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/010_review_decisions.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/011_review_events.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/012_default_reminders.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/013_link_requests.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/014_private_quarter_review.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/016_shared_reflections.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/017_google_calendar.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/019_workspace_live_snapshot.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/021_weekly_shared_activity_only.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/022_email_reminders.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/023_partner_invite_email.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/024_inbox_reactions.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../db/025_inbox_reaction_notifications.sql', import.meta.url), 'utf8'));
  try { await db.exec(await readFile(new URL('../db/026_goal_categories_progress_reflections.sql', import.meta.url), 'utf8')); }
  catch(error) { console.error('Goal migration 026 failed:', error); throw error; }
  try { await db.exec(await readFile(new URL('../db/027_goal_live_updates.sql', import.meta.url), 'utf8')); }
  catch(error) { console.error('Goal migration 027 failed:', error); throw error; }
  try { await db.exec(await readFile(new URL('../db/028_goal_owner_updates_and_privacy.sql', import.meta.url), 'utf8')); }
  catch(error) { console.error('Goal migration 028 failed:', error); throw error; }
  try { await db.exec(await readFile(new URL('../db/029_goal_membership_visibility.sql', import.meta.url), 'utf8')); }
  catch(error) { console.error('Goal migration 029 failed:', error); throw error; }
  try { await db.exec(await readFile(new URL('../db/030_goal_reflection_parent_sharing.sql', import.meta.url), 'utf8')); }
  catch(error) { console.error('Goal migration 030 failed:', error); throw error; }
  try { await db.exec(await readFile(new URL('../db/031_goal_sharing_defaults.sql', import.meta.url), 'utf8')); }
  catch(error) { console.error('Goal migration 031 failed:', error); throw error; }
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
  const addAnnual = 'insert into annual_goals (id,workspace_id,owner_id,title,year,is_shared) values ($1,$2,$3,$4,2026,true)';
  await asUser(alex, addAnnual, [annual, space, alex, 'Write regularly']);
  await asUser(sam, addAnnual, [partnerAnnual, space, sam, 'Make time to rest']);
  const addMonthly = "insert into monthly_goals (id,workspace_id,owner_id,annual_goal_id,title,month,is_shared) values ($1,$2,$3,$4,'Write four drafts','2026-12-01',true)";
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

test('Published check-ins are shared, and only the other partner can respond', async () => {
  const add = "insert into checkins (id,workspace_id,owner_id,week_start,kind,body,shared) values ($1,$2,$3,'2026-12-07',$4,'My update',$5)";
  await asUser(alex, add, [publicCheckin, space, alex, 'wednesday', true]);
  await assert.rejects(asUser(alex, add, [privateCheckin, space, alex, 'sunday', false]), {code:'23514'});
  await asUser(alex, add, [privateCheckin, space, alex, 'sunday', true]);
  assert.equal((await asUser(sam, 'select id from checkins')).length, 2);
  assert.equal((await asUser(stranger, 'select id from checkins')).length, 0);
  assert.equal((await asUser(sam, "update checkins set body='Not mine' where id=$1 returning id",[publicCheckin])).length,0);
  const reply = "insert into checkin_responses (workspace_id,author_id,checkin_id,body) values ($1,$2,$3,'How can I help?')";
  await assert.rejects(asUser(alex, reply, [space, alex, publicCheckin]), { code: '42501' });
  await asUser(sam, reply, [space, sam, publicCheckin]);
  assert.equal((await asUser(alex, 'select body from checkin_responses')).length, 1);
  assert.equal((await asUser(stranger, 'select body from checkin_responses')).length, 0);
  await assert.rejects(asUser(alex, 'update checkins set shared=false where id=$1', [publicCheckin]),{code:'23514'});
  assert.equal((await asUser(sam, 'select body from checkin_responses')).length, 1);
});

test('Application accounts cannot join a workspace or switch role', async () => {
  await assert.rejects(asUser(stranger, 'insert into workspace_members (workspace_id,user_id,position,display_name) values ($1,$2,2,$3)', [space, stranger, 'Outside']), { code: '42501' });
  await assert.rejects(asUser(sam, 'update workspace_members set position=1'), { code: '42501' });
  assert.deepEqual(await asUser(sam, 'select display_name from workspace_members'), [{ display_name: 'Sam' }]);
});

test('Only an invited email can redeem its slot and a code cannot be reused', async () => {
  const id = '30000000-0000-4000-8000-000000000001';
  const newMember = '30000000-0000-4000-8000-000000000002';
  const secondAttempt = '30000000-0000-4000-8000-000000000003';
  const invite = "insert into workspace_invites (id,workspace_id,position,email,code_hash,expires_at) values ($1,$2,2,'invited@example.com',repeat('a',64),$3)";
  const authInsert = "insert into auth.users values ($1,$2,$3,$4)";
  await db.query(invite, [id, other, '2100-01-01']);
  await assert.rejects(asUser(null, 'select id from workspace_invites'), { code: '42501' });
  await assert.rejects(asUser(alex, 'select id from workspace_invites'), { code: '42501' });
  const metadata = { better_weekly_invite_id: id };
  const profile = { display_name: 'Invitee' };
  await assert.rejects(db.query(authInsert, [newMember, 'wrong@example.com', metadata, profile]), /invitation is unavailable/);
  await db.query(authInsert, [secondAttempt, 'invited@example.com', {}, { ...profile, ...metadata }]);
  assert.equal((await asUser(secondAttempt, 'select * from workspace_members')).length, 0);
  await db.query(authInsert, [newMember, 'invited@example.com', metadata, profile]);
  assert.deepEqual(await asUser(newMember, 'select display_name, position from workspace_members'), [
    { display_name: 'Invitee', position: 2 },
  ]);
  const retry = '30000000-0000-4000-8000-000000000004';
  await assert.rejects(db.query(authInsert, [retry, 'invited@example.com', metadata, profile]), /invitation is unavailable/);
});

test('An expired code leaves no new account or membership', async () => {
  const id = '30000000-0000-4000-8000-000000000005';
  const ownSpace = '30000000-0000-4000-8000-000000000006';
  const newMember = '30000000-0000-4000-8000-000000000007';
  await db.query('insert into workspaces (id) values ($1)', [ownSpace]);
  await db.query("insert into workspace_invites (id,workspace_id,position,email,code_hash,expires_at) values ($1,$2,1,'expired@example.com',repeat('b',64),'2000-01-01')", [id, ownSpace]);
  await assert.rejects(db.query('insert into auth.users values ($1,$2,$3,$4)', [
    newMember, 'expired@example.com', { better_weekly_invite_id: id }, { display_name: 'Expired' },
  ]), /invitation is unavailable/);
  assert.equal((await db.query('select id from auth.users where id=$1', [newMember])).rows.length, 0);
  assert.equal((await asUser(newMember, 'select * from workspace_members')).length, 0);
});

test('Hosted Auth can attach invite metadata after inserting the user', async () => {
  const id = '30000000-0000-4000-8000-000000000008';
  const ownSpace = '30000000-0000-4000-8000-000000000009';
  const newMember = '30000000-0000-4000-8000-000000000010';
  await db.query('insert into workspaces (id) values ($1)', [ownSpace]);
  await db.query("insert into workspace_invites (id,workspace_id,position,email,code_hash,expires_at) values ($1,$2,1,'hosted@example.com',repeat('c',64),'2100-01-01')", [id, ownSpace]);
  await db.query('insert into auth.users (id,email) values ($1,$2)', [newMember, 'hosted@example.com']);
  const appMetadata = { better_weekly_invite_id: id, better_weekly_display_name: 'Hosted signup' };
  await db.query('update auth.users set raw_app_meta_data=$2 where id=$1', [newMember, appMetadata]);
  assert.deepEqual(await asUser(newMember, 'select display_name, position from workspace_members'), [
    { display_name: 'Hosted signup', position: 1 },
  ]);
  await db.query('update auth.users set raw_app_meta_data=$2 where id=$1', [newMember, { ...appMetadata, unrelated: true }]);
  assert.equal((await asUser(newMember, 'select * from workspace_members')).length, 1);
});

test('Daily to-dos are visible and mutable only to their owner', async () => {
  const add = 'insert into daily_todos (workspace_id, owner_id, title) values ($1, $2, $3) returning id';
  const [{ id }] = await asUser(alex, add, [space, alex, 'Private shopping list']);
  await assert.rejects(asUser(sam, add, [space, alex, 'Impersonation']), { code: '42501' });
  await assert.rejects(asUser(null, 'select * from daily_todos'), { code: '42501' });
  assert.deepEqual(await asUser(sam, 'select * from daily_todos'), []);
  assert.deepEqual(await asUser(sam, 'update daily_todos set completed_at=now() where id=$1 returning id', [id]), []);
  assert.deepEqual(await asUser(sam, 'delete from daily_todos where id=$1 returning id', [id]), []);
  await assert.rejects(asUser(alex, 'update daily_todos set owner_id=$1 where id=$2', [sam, id]), { code: '42501' });
  const [completed] = await asUser(alex, 'update daily_todos set completed_at=now() where id=$1 returning completed_at', [id]);
  assert.ok(completed.completed_at);
  const [renamed] = await asUser(alex, "update daily_todos set title='Updated shopping list' where id=$1 returning completed_at", [id]);
  assert.deepEqual(renamed.completed_at, completed.completed_at);
  await asUser(alex, 'update daily_todos set completed_at=null where id=$1', [id]);
  assert.deepEqual(await asUser(alex, 'select completed_at from daily_todos where id=$1', [id]), [{ completed_at: null }]);
  await asUser(alex, 'delete from daily_todos where id=$1', [id]);
  assert.deepEqual(await asUser(alex, 'select id from daily_todos where id=$1', [id]), []);
});

test('Only the service can check an invite and at most five guesses are admitted in an hour', async () => {
  const workspace = '40000000-0000-4000-8000-000000000001';
  const invite = '40000000-0000-4000-8000-000000000002';
  const email = 'short-code@example.com';
  const good = 'd'.repeat(64);
  const wrong = 'e'.repeat(64);
  const check = 'select public.check_workspace_invite($1,$2) as id';
  await db.query('insert into workspaces (id) values ($1)', [workspace]);
  await db.query("insert into workspace_invites (id,workspace_id,position,email,code_hash,expires_at) values ($1,$2,1,$3,$4,'2100-01-01')", [invite, workspace, email, good]);
  await assert.rejects(asUser(null, check, [email, good]), { code: '42501' });
  await assert.rejects(asUser(alex, check, [email, good]), { code: '42501' });
  const verify = (address, hash) => db.transaction(async transaction => {
    await transaction.exec('set local role service_role');
    return (await transaction.query(check, [address, hash])).rows[0].id;
  });
  assert.equal(await verify('wrong-email@example.com', good), null);
  for (let attempt = 0; attempt < 5; attempt++) assert.equal(await verify(email, wrong), null);
  assert.equal(await verify(email, good), null);
  await db.query("update workspace_invites set attempt_window_at=now()-interval '61 minutes' where id=$1", [invite]);
  assert.equal(await verify(email, good), invite);
  const result = await db.query('select attempt_count from workspace_invites where id=$1', [invite]);
  assert.equal(result.rows[0].attempt_count, 1);
});

test('Shared plan revisions and inbox entries follow a two-person agreement', async () => {
  const call = (user, action, data) => asUser(user, 'select public.workspace_action($1,$2) as result', [action,data]);
  const intent = {timeline:'weekly',period:'2026-12-07'};
  await assert.rejects(call(sam,'propose',{...intent,revision:0,title:'Wrong turn'}),/turn/);
  await call(alex,'propose',{...intent,revision:0,title:'Cook dinner'});
  const [started] = await asUser(sam,'select revision,state from shared_plans');
  assert.deepEqual(started,{revision:1,state:'pending'});
  assert.equal((await asUser(sam,"select id from workspace_notices where destination='activity/2026-12-07'")).length,1);
  await call(sam,'suggest',{...intent,revision:1,note:'Start earlier'});
  await assert.rejects(call(sam,'agree',{...intent,revision:1}),{code:'40001'});
  await call(alex,'propose',{...intent,revision:2,title:'Cook dinner earlier',date:'2026-12-11',time:'17:30'});
  await call(sam,'agree',{...intent,revision:3});
  await call(alex,'propose',{...intent,revision:4,title:'Bake cookies'});
  const [revised] = await asUser(alex,'select last_agreed,state from shared_plans');
  assert.equal(revised.last_agreed.title,'Cook dinner earlier');
  assert.equal(revised.state,'pending');
  await call(sam,'agree',{...intent,revision:5});
  await call(alex,'complete',{...intent,revision:6});
  await call(sam,'undo',{...intent,revision:7});
  assert.equal((await asUser(alex,'select state from shared_plans'))[0].state,'agreed');
  assert.equal((await asUser(stranger,'select * from shared_plans')).length,0);
});

test('Carry-forward tracks the original priority and sends both partners one second-carry reminder', async () => {
  const [first] = await asUser(alex,'select id from weekly_priorities where slot=2');
  const run = id => asUser(alex,"select public.workspace_action('carry',jsonb_build_object('id',$1::text))",[id]);
  await run(first.id);
  const [next] = await asUser(alex,'select id,carry_count from weekly_priorities where predecessor_id=$1',[first.id]);
  assert.equal(next.carry_count,1);
  await run(next.id);
  const [second] = await asUser(alex,'select id,carry_count from weekly_priorities where predecessor_id=$1',[next.id]);
  assert.equal(second.carry_count,2);
  for (const person of [alex,sam]) assert.equal((await asUser(person,
    "select id from workspace_notices where title='Talk through a blocker' and destination=$1",['priority/'+second.id])).length,1);
  await assert.rejects(run(next.id),/no longer open/);
});

test('Priority edits preserve identity and a prior version', async () => {
  const [row] = await asUser(alex,"select id,title from weekly_priorities where status='done' limit 1");
  await asUser(alex,"update weekly_priorities set title='Renamed commitment' where id=$1",[row.id]);
  assert.ok((await asUser(sam,'select title from priority_history where priority_id=$1',[row.id])).some(item=>item.title===row.title));
});

test('The latest offline edit wins and an older edit can be recovered without duplication', async () => {
  const [task] = await asUser(alex,"select id from weekly_priorities where status='done' limit 1");
  const run = (user, id, action, values, editedAt) => asUser(user,'select public.sync_workspace_edit($1) as result',[
    {id,action,target:task.id,values,editedAt},
  ]);
  const [newer,older,restore,other] = Array.from({length:4},(_,i)=>'50000000-0000-4000-8000-00000000000'+(i+1));
  await assert.rejects(run(sam,other,'priority',{title:'Unauthorized'},'2099-01-01'),{code:'23514'});
  await run(alex,newer,'priority',{title:'Latest edit'},'2099-01-01');
  await run(alex,older,'priority',{title:'Earlier offline edit'},'2000-01-01');
  await run(alex,older,'priority',{title:'Earlier offline edit'},'2000-01-01');
  assert.equal((await asUser(sam,'select title from weekly_priorities where id=$1',[task.id]))[0].title,'Latest edit');
  const versions = await asUser(alex,"select id from priority_history where title='Earlier offline edit' and priority_id=$1",[task.id]);
  assert.equal(versions.length,1);
  await run(alex,restore,'restore',{version:versions[0].id},'2000-01-01');
  assert.equal((await asUser(alex,'select title from weekly_priorities where id=$1',[task.id]))[0].title,'Earlier offline edit');
});

test('Per-person reminders honor Lagos time and a moved date, with one inbox item after retry', async () => {
  await asUser(alex,`insert into workspace_preferences (workspace_id,owner_id,event_reminders)
    values ($1,$2,'{"friday":{"time":"18:30","channels":["in_app"]}}')`,[space,alex]);
  await asUser(alex,`insert into schedule_overrides(workspace_id,owner_id,week_start,kind,scheduled_for)
    values($1,$2,'2026-12-07','friday','2026-12-12')`,[space,alex]);
  const run = async at => (await db.query('select private.plan_reminders($1) as created',[at])).rows[0].created;
  await run('2026-12-11T20:00:00Z');
  assert.deepEqual(await asUser(alex,"select id from workspace_notices where destination='checkins/2026-12-07/friday'"),[]);
  assert.equal(await run('2026-12-12T17:29:59Z'),0);
  assert.equal(await run('2026-12-12T17:30:00Z'),1);
  assert.equal(await run('2026-12-12T18:00:00Z'),1);
  assert.equal(await run('2026-12-12T18:30:00Z'),0);
  const q = "select title from workspace_notices where destination='checkins/2026-12-07/friday'";
  assert.deepEqual(await asUser(alex,q),[{title:'Friday review'}]);
  assert.deepEqual(await asUser(sam,q),[{title:'Friday review'}]);
  await assert.rejects(asUser(alex,'select public.claim_delivery_jobs()'),{code:'42501'});
});

test('A quarterly goal decision changes the title and keeps the old title visible in history', async () => {
  const change = 'select public.commit_goal_decision($1,$2,$3,$4) as id';
  const values = [annual,'2026-10-01','Publish steadily','Choose a sustainable pace'];
  await assert.rejects(asUser(sam,change,values),/own goals/);
  await asUser(alex,change,values);
  assert.equal((await asUser(sam,'select title from annual_goals where id=$1',[annual]))[0].title,'Publish steadily');
  assert.deepEqual(await asUser(sam,'select earlier_title,new_title from goal_decisions'),[
    {earlier_title:'Write regularly',new_title:'Publish steadily'},
  ]);
});

test('The review event history excludes other workspaces and replay does not add a completion', async () => {
  const [entry] = await asUser(alex,"select id from weekly_priorities where status='done' limit 1");
  const query = "select * from workspace_events where entity_id=$1 and event_type='completed'";
  const before = await asUser(alex,query,[entry.id]);
  assert.ok(before.length >= 1);
  await asUser(alex,"update weekly_priorities set status='done' where id=$1",[entry.id]);
  assert.equal((await asUser(alex,query,[entry.id])).length,before.length);
  assert.equal((await asUser(sam,query,[entry.id])).length,before.length);
  assert.deepEqual(await asUser(stranger,query,[entry.id]),[]);
});

test('Resolving one link request removes only its actionable inbox entry', async () => {
  const items = await asUser(alex,"select id from weekly_priorities where week_start='2026-12-07' order by id");
  const action = (user, name, payload) => asUser(user,'select public.workspace_action($1,$2)',[name,payload]);
  await action(alex,'flag_link',{id:items[0].id,target:items[1].id});
  await action(alex,'flag_link',{id:items[0].id,target:items[2].id});
  const active = () => asUser(sam,"select request_id from workspace_notices where request_id is not null and show_in_app");
  const first = await active();
  assert.equal(first.length,2);
  await action(sam,'confirm_link',{id:first[0].request_id});
  assert.deepEqual(await active(),[first[1]]);
  await action(sam,'decline_link',{id:first[1].request_id});
  assert.deepEqual(await active(),[]);
});

test('Carrying into a full week preserves the original', async () => {
  const [{id:parent}] = await asUser(alex,"insert into annual_goals(workspace_id,owner_id,title,year) values($1,$2,'Long-term goal',2027) returning id",[space,alex]);
  const [{id:monthly}] = await asUser(alex,"insert into monthly_goals(workspace_id,owner_id,annual_goal_id,title,month) values($1,$2,$3,'Monthly step','2027-02-01') returning id",[space,alex,parent]);
  const add = "insert into weekly_priorities(workspace_id,owner_id,monthly_goal_id,title,week_start,slot) values($1,$2,$3,'Open priority',$4,$5) returning id";
  const [source] = await asUser(alex,add,[space,alex,monthly,'2027-02-01',1]);
  for (const slot of [1,2,3]) await asUser(alex,add,[space,alex,monthly,'2027-02-08',slot]);
  await assert.rejects(asUser(alex,"select public.workspace_action('carry',jsonb_build_object('id',$1::text))",[source.id]),/Next week is full/);
  assert.equal((await asUser(alex,'select status from weekly_priorities where id=$1',[source.id]))[0].status,'on_track');
});

test('A quick nudge reaches the partner only and uses a shared priority deep link', async () => {
  const [task] = await asUser(alex,'select id from weekly_priorities where owner_id=$1 limit 1',[alex]);
  await asUser(alex,"select public.workspace_action('nudge',jsonb_build_object('id',$1::text,'note','Let’s talk this through'))",[task.id]);
  const query = "select body,destination from workspace_notices where title='Note from Alex'";
  assert.deepEqual(await asUser(sam,query),[{body:'Let’s talk this through',destination:'priority/'+task.id}]);
  assert.deepEqual(await asUser(alex,query),[]);
  assert.deepEqual(await asUser(stranger,query),[]);
});

test('A failed delivery can be retried once without duplicating the job or its inbox reminder', async () => {
  const endpoint='https://fcm.googleapis.com/fcm/send/fixture-device';
  await asUser(sam,`insert into push_devices(workspace_id,owner_id,endpoint,subscription)
    values ($1,$2,$3,jsonb_build_object('endpoint',$3::text))`,[space,sam,endpoint]);
  const [task] = await asUser(alex,'select id from weekly_priorities where owner_id=$1 limit 1',[alex]);
  await asUser(alex,"select public.workspace_action('nudge',jsonb_build_object('id',$1::text,'note','One retry'))",[task.id]);
  const claim = async () => (await db.query('select private.claim_delivery_jobs() as jobs')).rows[0].jobs;
  const jobs = await claim();
  const job = jobs.find(candidate=>candidate.body==='One retry');
  assert.ok(job);
  await db.query("select private.finish_delivery($1,'retry')",[job.id]);
  assert.equal((await claim()).some(candidate=>candidate.id===job.id),false);
  await db.query("update private.delivery_jobs set next_at=now()-interval '1 minute' where id=$1",[job.id]);
  assert.equal((await claim()).filter(candidate=>candidate.id===job.id).length,1);
  await db.query("select private.finish_delivery($1,'sent')",[job.id]);
  assert.equal((await claim()).some(candidate=>candidate.id===job.id),false);
  assert.equal((await asUser(sam,"select id from workspace_notices where body='One retry'")).length,1);
});

test('Quarter reflections are shared but only editable by their author', async()=>{
  const insert="insert into quarter_reviews(workspace_id,owner_id,period,progress,lessons) values ($1,$2,'2026-10-01','Private progress','Private lesson') returning id";
  const [{id}]=await asUser(alex,insert,[space,alex]);
  assert.equal((await asUser(alex,'select progress from quarter_reviews where id=$1',[id]))[0].progress,'Private progress');
  assert.equal((await asUser(sam,'select id from quarter_reviews where id=$1',[id])).length,1);
  assert.equal((await asUser(stranger,'select id from quarter_reviews where id=$1',[id])).length,0);
  await assert.rejects(asUser(null,'select id from quarter_reviews'),{code:'42501'});
  assert.equal((await asUser(sam,"update quarter_reviews set progress='Changed' where id=$1 returning id",[id])).length,0);
  assert.equal((await asUser(alex,"update quarter_reviews set progress='Updated' where id=$1 returning progress",[id]))[0].progress,'Updated');
  assert.ok((await asUser(sam,'select id from annual_goals')).length>0);
});

test('OAuth state and encrypted calendar credentials are inaccessible to both browser roles',async()=>{
  await db.query("insert into google_calendar_links(owner_id,workspace_id,refresh_cipher) values ($1,$2,'encrypted-fixture')",[alex,space]);
  await db.query("insert into google_calendar_oauth_states(digest,owner_id,workspace_id,verifier,expires_at) values (repeat('a',64),$1,$2,'fixture',now()+interval '10 minutes')",[alex,space]);
  for(const user of [alex,sam,stranger,null]){
    await assert.rejects(asUser(user,'select * from google_calendar_links'),{code:'42501'});
    await assert.rejects(asUser(user,'select * from google_calendar_oauth_states'),{code:'42501'});
  }
  await assert.rejects(asUser(alex,"update google_calendar_links set refresh_cipher='tampered'"),{code:'42501'});
});

test('Live revisions are account scoped; shared writes notify both members, private writes do not',async()=>{
 const revision=async user=>Number((await asUser(user,'select revision from workspace_change_signals'))[0].revision);
 const before=[await revision(alex),await revision(sam),await revision(stranger)];
 await asUser(alex,"insert into annual_goals(workspace_id,owner_id,title,year,is_shared) values($1,$2,'Live shared goal',2027,true)",[space,alex]);
 const after=[await revision(alex),await revision(sam),await revision(stranger)];
 assert.ok(after[0]>before[0]&&after[1]>before[1]);assert.equal(after[2],before[2]);
 await asUser(alex,"insert into daily_todos(workspace_id,owner_id,title) values($1,$2,'Private live task')",[space,alex]);
 assert.ok(await revision(alex)>after[0]);assert.equal(await revision(sam),after[1]);
 assert.equal((await asUser(sam,'select owner_id from workspace_change_signals where owner_id=$1',[alex])).length,0);
 await assert.rejects(asUser(alex,'update workspace_change_signals set revision=0'),{code:'42501'});
 await assert.rejects(asUser(null,'select * from workspace_change_signals'),{code:'42501'});
});
test('One consistent workspace snapshot keeps partner content and owner-only data separate',async()=>{
 const snapshot=async user=>(await asUser(user,"select public.workspace_snapshot('2026-12-07') as snapshot"))[0].snapshot;
 const a=await snapshot(alex),s=await snapshot(sam),outside=await snapshot(stranger);
 assert.ok(a.annual.some(x=>x.title==='Live shared goal'));assert.ok(s.annual.some(x=>x.title==='Live shared goal'));
 assert.ok(a.todos.some(x=>x.title==='Private live task'));assert.ok(!s.todos.some(x=>x.title==='Private live task'));
 assert.ok(!outside.annual.some(x=>x.title==='Live shared goal'));
 assert.ok(a.membership&&a.partner&&Number.isFinite(Number(a.revision)));
 await assert.rejects(asUser(null,"select public.workspace_snapshot('2026-12-07')"),{code:'42501'});
});

test('Quarterly shared activity creation is retired while weekly planning remains supported',async()=>{
 await assert.rejects(asUser(alex,"select public.workspace_action('propose',$1::jsonb)",[JSON.stringify({timeline:'quarterly',period:'2027-01-01',title:'Retired plan',revision:0,note:''})]));
 assert.equal((await asUser(alex,"select id from shared_plans where timeline='quarterly'")).length,0);
});

test('Email self-test is authenticated, account-bound, rate limited, and reports acceptance only after worker success',async()=>{
 const status=async user=>(await asUser(user,'select public.email_delivery_status() as status'))[0].status;
 assert.equal((await status(alex)).ready,false);
 await assert.rejects(asUser(alex,'select public.test_email_delivery()'));
 await db.exec("insert into vault.secrets(name) values ('better_weekly_email_key'),('better_weekly_email_from')");
 await db.query("update auth.users set email='alex@example.com' where id=$1",[alex]);
 assert.equal((await status(alex)).ready,true);
 await asUser(alex,'select public.test_email_delivery()');
 const jobs=(await db.query("select d.id,d.email,n.recipient_id,n.show_in_app from private.delivery_jobs d join workspace_notices n on n.id=d.notice_id where n.title='Better Weekly test email'")).rows;
 assert.equal(jobs.length,1);assert.equal(jobs[0].email,'alex@example.com');assert.equal(jobs[0].recipient_id,alex);assert.equal(jobs[0].show_in_app,false);
 assert.equal((await status(alex)).test_status,'pending');assert.equal((await status(sam)).test_status,null);
 await assert.rejects(asUser(alex,'select public.test_email_delivery()'));
 await assert.rejects(asUser(null,'select public.test_email_delivery()'),{code:'42501'});
 await assert.rejects(asUser(alex,'select * from vault.secrets'),{code:'42501'});
 await db.query("select private.finish_delivery($1,'sent')",[jobs[0].id]);
 assert.equal((await status(alex)).test_status,'accepted');
});

test('Invitation email reservation is scoped to an unoccupied partner seat and rate limited',async()=>{
 const ws='50000000-0000-4000-8000-000000000001',owner='50000000-0000-4000-8000-000000000002';
 await db.query("insert into auth.users(id) values($1)",[owner]);
 await db.query("insert into public.workspaces(id) values($1)",[ws]);
 await db.query("insert into public.workspace_members(workspace_id,user_id,position,display_name) values($1,$2,1,'Invite owner')",[ws,owner]);
 await db.query("insert into public.workspace_invites(workspace_id,position,email,code_hash,expires_at) values($1,2,'pending@example.com',repeat('f',64),now()+interval '1 day')",[ws]);
 const status=async user=>(await asUser(user,'select public.partner_invite_status() as result'))[0].result;
 assert.equal(await status(alex),null);
 assert.equal(await status(sam),null);
 assert.equal((await status(owner)).available,true);
 await assert.rejects(asUser(owner,"select public.reserve_partner_invite_email($1,'AB-1234')",[owner]),{code:'42501'});
 const reserve=async actor=>(await db.query("select public.reserve_partner_invite_email($1,'AB-1234') as result",[actor])).rows[0].result;
 assert.equal((await reserve(alex)).error,'unavailable');
 const invite=await reserve(owner);assert.equal(invite.email,'pending@example.com');
 assert.match(invite.hash,/^[0-9a-f]{64}$/);
 assert.equal((await status(owner)).email_status,'sending');
 assert.equal((await reserve(owner)).error,'rate_limited');
 await db.query('select public.finish_partner_invite_email($1,$2,true)',[invite.id,invite.hash]);
 assert.equal((await status(owner)).email_status,'accepted');
 assert.equal((await db.query('select code_hash from public.workspace_invites where id=$1',[invite.id])).rows[0].code_hash,invite.hash);
 await assert.rejects(asUser(null,'select public.partner_invite_status()'),{code:'42501'});
});


test('Inbox reactions are one per notice, recipient-only, and bulk read is scoped', async () => {
  const add = "insert into workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination) values($1,$2,$3,$4,'','week') returning id";
  const [{id:first}] = (await db.query(add,[space,alex,sam,'First notice'])).rows;
  const [{id:second}] = (await db.query(add,[space,alex,sam,'Second notice'])).rows;
  const [{id:outside}] = (await db.query(add,[other,stranger,null,'Outside notice'])).rows;
  assert.equal((await asUser(alex,"update workspace_notices set reaction='❤️' where id=$1 returning id",[first])).length,1);
  assert.equal((await asUser(alex,"update workspace_notices set reaction='👍' where id=$1 returning id",[first])).length,1);
  assert.deepEqual(await asUser(alex,"select reaction from workspace_notices where id=$1",[first]),[{reaction:'👍'}]);
  await assert.rejects(asUser(alex,"update workspace_notices set reaction='🔥' where id=$1",[first]),{code:'23514'});
  assert.equal((await asUser(sam,"update workspace_notices set reaction='😂' where id=$1 returning id",[first])).length,0);
  assert.equal((await asUser(stranger,"update workspace_notices set reaction='😂' where id=$1 returning id",[first])).length,0);
  await asUser(alex,"update workspace_notices set read_at=now() where id=$1",[second]);
  await asUser(alex,"update workspace_notices set read_at=now() where workspace_id=$1 and recipient_id=$2 and show_in_app=true and read_at is null",[space,alex]);
  const readRows=await asUser(alex,"select id,read_at is not null as is_read from workspace_notices where id in ($1,$2)",[first,second]);
  assert.equal(readRows.length,2);
  assert.ok(readRows.every(row=>row.is_read));
  assert.deepEqual(await asUser(stranger,"select id,read_at from workspace_notices where id=$1",[outside]),[{id:outside,read_at:null}]);
});


test('Adding or changing an inbox reaction notifies the original sender once; removal is silent', async () => {
  const add = "insert into workspace_notices(workspace_id,recipient_id,sender_id,title,body,destination) values($1,$2,$3,$4,'','week') returning id";
  const [{id:source}] = (await db.query(add,[space,alex,sam,'Reaction notification source'])).rows;

  await asUser(alex,"update workspace_notices set reaction='❤️' where id=$1",[source]);
  let notices=await asUser(sam,"select id,recipient_id,sender_id,body,related_notice_id,read_at from workspace_notices where related_notice_id=$1",[source]);
  assert.equal(notices.length,1);
  const notificationId=notices[0].id;
  assert.equal(notices[0].recipient_id,sam);
  assert.equal(notices[0].sender_id,alex);
  assert.match(notices[0].body,/❤️/);

  await asUser(alex,"update workspace_notices set reaction='👍' where id=$1",[source]);
  notices=await asUser(sam,"select id,body,read_at from workspace_notices where related_notice_id=$1",[source]);
  assert.equal(notices.length,1);
  assert.equal(notices[0].id,notificationId);
  assert.match(notices[0].body,/👍/);

  await asUser(alex,"update workspace_notices set reaction=null where id=$1",[source]);
  notices=await asUser(sam,"select id,body from workspace_notices where related_notice_id=$1",[source]);
  assert.equal(notices.length,1);
  assert.equal(notices[0].id,notificationId);
  assert.match(notices[0].body,/👍/);
});


test('Goal categories are owner-managed, reusable and cascade to uncategorised goals safely', async () => {
 const [{id:category}] = await asUser(alex,"insert into goal_categories(workspace_id,owner_id,name,colour) values($1,$2,'Education','purple') returning id",[space,alex]);
 await asUser(alex,"update annual_goals set category_id=$1,is_shared=true,progress=60,status='in_progress' where id=$2",[category,annual]);
 await asUser(alex,"update monthly_goals set category_id=$1,progress=25,status='at_risk' where id=$2",[category,monthly]);
 assert.equal((await asUser(alex,"select id from goal_categories where id=$1",[category])).length,1);
 assert.equal((await asUser(sam,"select id from goal_categories where id=$1",[category])).length,1);
 assert.deepEqual(await asUser(sam,"update goal_categories set name='Changed' where id=$1 returning id",[category]),[]);
 await assert.rejects(asUser(alex,"insert into goal_categories(workspace_id,owner_id,name) values($1,$2,'education')",[space,alex]),{code:'23505'});
 await asUser(alex,"delete from goal_categories where id=$1",[category]);
 assert.equal((await asUser(alex,"select category_id from annual_goals where id=$1",[annual]))[0].category_id,null);
 assert.equal((await asUser(alex,"select category_id from monthly_goals where id=$1",[monthly]))[0].category_id,null);
});

test('Goal sharing controls partner visibility and reflections remain scoped to shared goals', async () => {
 const privateGoal='30000000-0000-4000-8000-000000000001';
 const [{id:privateCategory}] = await asUser(alex,"insert into goal_categories(workspace_id,owner_id,name) values($1,$2,'Private label') returning id",[space,alex]);
 await asUser(alex,"insert into annual_goals(id,workspace_id,owner_id,title,year,category_id,is_shared) values($1,$2,$3,'Private plan',2027,$4,false)",[privateGoal,space,alex,privateCategory]);
 await asUser(alex,"insert into goal_reflections(workspace_id,goal_owner_id,author_id,annual_goal_id,body) values($1,$2,$2,$3,'Private note')",[space,alex,privateGoal]);
 assert.equal((await asUser(sam,"select id from annual_goals where id=$1",[privateGoal])).length,0);
 assert.equal((await asUser(sam,"select id from goal_categories where id=$1",[privateCategory])).length,0);
 assert.equal((await asUser(sam,"select id from goal_reflections where annual_goal_id=$1",[privateGoal])).length,0);
 await asUser(alex,"update annual_goals set is_shared=true where id=$1",[privateGoal]);
 assert.equal((await asUser(sam,"select id from goal_categories where id=$1",[privateCategory])).length,1);
 assert.equal((await asUser(sam,"select body from goal_reflections where annual_goal_id=$1",[privateGoal]))[0].body,'Private note');
 await asUser(sam,"insert into goal_reflections(workspace_id,goal_owner_id,author_id,annual_goal_id,body) values($1,$2,$3,$4,'Partner encouragement')",[space,alex,sam,privateGoal]);
 assert.equal((await asUser(alex,"select body from goal_reflections where annual_goal_id=$1 order by created_at",[privateGoal])).length,2);
 await assert.rejects(asUser(stranger,"insert into goal_reflections(workspace_id,goal_owner_id,author_id,annual_goal_id,body) values($1,$2,$3,$4,'No access')",[space,alex,stranger,privateGoal]),{code:'42501'});
});


test('Partner monthly reflections require both the monthly goal and its annual parent to be shared',async()=>{
 const [{id:annual}] = (await db.query("insert into annual_goals(workspace_id,owner_id,title,year,is_shared) values($1,$2,'Private annual parent',2027,false) returning id",[space,alex])).rows;
 const [{id:monthly}] = (await db.query("insert into monthly_goals(workspace_id,owner_id,annual_goal_id,title,month,is_shared) values($1,$2,$3,'Accidentally shared child','2027-01-01',true) returning id",[space,alex,annual])).rows;
 const insert="insert into goal_reflections(workspace_id,goal_owner_id,author_id,monthly_goal_id,body) values($1,$2,$3,$4,'Partner note')";
 await assert.rejects(asUser(sam,insert,[space,alex,sam,monthly]),{code:'42501'});
 await asUser(alex,"update annual_goals set is_shared=true where id=$1",[annual]);
 await asUser(sam,insert,[space,alex,sam,monthly]);
});


test('New annual and monthly goals are shared with the partner by default',async()=>{
 const [{id:parent,is_shared:annualShared}] = await asUser(alex,"insert into annual_goals(workspace_id,owner_id,title,year) values($1,$2,'Default shared annual',2027) returning id,is_shared",[space,alex]);
 assert.equal(annualShared,true);
 const [{is_shared:monthlyShared}] = await asUser(alex,"insert into monthly_goals(workspace_id,owner_id,annual_goal_id,title,month) values($1,$2,$3,'Default shared monthly','2027-01-01') returning is_shared",[space,alex,parent]);
 assert.equal(monthlyShared,true);
 assert.equal((await asUser(sam,"select id from annual_goals where id=$1",[parent])).length,1);
});
