import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {inviteDigest,legacyInviteDigest} from '../supabase/functions/accountability/invite-model.mjs';
const db=new PGlite(),key='k'.repeat(64);
const ids=Array.from({length:5},(_,i)=>'b0000000-0000-4000-8000-00000000000'+(i+1));
const [a,b,c,d,e]=ids;
const addresses=Object.fromEntries(ids.map((id,i)=>[id,'person'+i+'@example.test']));
const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
before(async()=>{
 await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema vault; create table vault.secrets(name text primary key); create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb); create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$; grant usage on schema auth to authenticated;");
 for(const id of ids)await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() else null end)',[id,addresses[id],id!==e]);
 for(const path of ['001_weekly_loop','002_invite_signup','003_auth_metadata_signup','004_daily_todos','005_short_invites','006_workspace_flows','007_offline_actions','008_reminders','010_review_decisions','011_review_events','012_default_reminders','013_link_requests','014_private_quarter_review','016_shared_reflections','017_google_calendar','019_workspace_live_snapshot','021_weekly_shared_activity_only','022_email_reminders','023_partner_invite_email'])await db.exec(await read('db/'+path+'.sql'));
 const legacy=await db.query('insert into workspaces default values returning id');
 await db.query("insert into workspace_members(workspace_id,user_id,position,display_name) values($1,$2,1,'Legacy A'),($1,$3,2,'Legacy B')",[legacy.rows[0].id,a,b]);
 await db.exec(await read('db/staged/024_multi_workspace_foundation.sql'));
 await db.exec(await read('db/staged/025_explicit_workspace_context.sql'));
 await db.exec(await read('db/staged/026_account_profiles_and_personal_todos.sql'));
 await db.exec(await read('db/staged/027_workspace_integrations.sql'));
 await db.exec(await read('db/staged/028_workspace_lifecycle.sql'));
 await db.exec(await read('db/staged/029_account_export.sql'));
 await db.exec(await read('db/staged/030_wrapped_and_deletion_requests.sql'));
 await db.exec(await read('db/staged/031_invite_transition.sql'));
 await db.exec(await read('db/staged/032_invite_email.sql'));
});
after(()=>db.close());
async function rpc(role,name,params){
 return db.transaction(async tx=>{
  await tx.exec('set local role '+role);
  const r=await tx.query('select public.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') result',params);
  return r.rows[0].result;
 });
}
const svc=(name,...params)=>rpc('service_role',name,params);
const digest=(who,code)=>inviteDigest(key,addresses[who],code);
async function issue(who,target,code,workspace=null){
 return svc('accountability_issue',who,workspace,'New workspace','Owner',addresses[target],await digest(target,code));
}
async function join(who,code){return svc('accountability_redeem',who,'Partner',await digest(who,code));}
test('Staged migration preserves legacy membership and supports multiple independent pairs',async()=>{
 const first=await issue(a,c,'AA-1234');
 assert.ok(first.workspace_id);
 const joined=await join(c,'AA-1234');assert.equal(joined.workspace_id,first.workspace_id);
 const second=await issue(a,d,'AB-1234');assert.ok(second.workspace_id);
 assert.equal((await join(d,'AB-1234')).workspace_id,second.workspace_id);
 const owner=(await svc('accountability_list',a)).workspaces;
 assert.equal(owner.length,3);
 assert.equal((await svc('accountability_list',c)).workspaces.length,1);
 assert.equal((await svc('accountability_list',d)).workspaces.length,1);
 assert.equal((await join(c,'AA-1234')).error,'invalid_invite');
 const signals=(await db.query('select workspace_id from workspace_change_signals where owner_id=$1',[a])).rows;
 assert.equal(signals.length,3);
 const expiry=(await db.query('select extract(epoch from expires_at-created_at) seconds from private.accountability_invites where workspace_id=$1',[second.workspace_id])).rows[0];
 assert.equal(Number(expiry.seconds),604800);
 await assert.rejects(rpc('authenticated','accountability_list',[a]),{code:'42501'});
 await assert.rejects(rpc('anon','accountability_list',[a]),{code:'42501'});
});
test('Only the intended verified account may join; duplicate pair is rejected',async()=>{
 const x=await issue(a,c,'AC-1234');assert.ok(x.workspace_id);
 assert.equal((await join(d,'AC-1234')).error,'invalid_invite');
 assert.equal((await join(c,'AC-1234')).error,'already_connected');
 assert.equal((await issue(a,a,'AD-1234')).error,'invalid_input');
 assert.equal((await issue(e,a,'AE-1234')).error,'verification_required');
 assert.equal((await join(e,'AB-1234')).error,'verification_required');
});
test('Revocation and rotation invalidate previous codes without enabling third members',async()=>{
 const x=await issue(b,d,'BA-1234');assert.ok(x.workspace_id);
 assert.equal((await svc('accountability_revoke',a,x.workspace_id)).error,'unavailable');
 assert.equal((await issue(b,d,'BB-1234',x.workspace_id)).workspace_id,x.workspace_id);
 assert.equal((await join(d,'BA-1234')).error,'invalid_invite');
 assert.equal((await svc('accountability_revoke',b,x.workspace_id)).revoked,true);
 assert.equal((await join(d,'BB-1234')).error,'invalid_invite');
 assert.equal((await issue(a,d,'BC-1234',(await svc('accountability_list',a)).workspaces.find(w=>w.partner_name==='Partner'&&w.id!==x.workspace_id).id)).error,'unavailable');
});
test('Expired and repeated guesses cannot redeem; rate limit survives rejected transactions',async()=>{
 const x=await issue(b,c,'CA-1234');
 await db.query("update private.accountability_invites set expires_at=now()-interval '1 second' where workspace_id=$1",[x.workspace_id]);
 assert.equal((await join(c,'CA-1234')).error,'invalid_invite');
 assert.equal((await join(c,'ZZ-9999')).error,'invalid_invite');
 assert.equal((await join(c,'ZZ-9998')).error,'rate_limited');
 assert.equal((await svc('accountability_list',e)).error,'verification_required');
});

async function asUser(user,sql,params=[]){
 return db.transaction(async tx=>{
  await tx.exec('set local role authenticated');
  await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
  return (await tx.query(sql,params)).rows;
 });
}
test('Multi-member snapshots and actions require explicit authorized workspace context',async()=>{
 const all=(await svc('accountability_list',a)).workspaces;
 const paired=all.filter(w=>w.partner_name==='Partner');
 assert.equal(paired.length,2);
 const first=paired[0].id,second=paired[1].id;
 const goal=(await asUser(a,"insert into annual_goals(workspace_id,owner_id,title,year) values($1,$2,'First only',2026) returning id",[first,a]))[0].id;
 const readSnapshot=async(user,workspace)=>(await asUser(user,"select public.workspace_snapshot_v2($1,'2026-12-07') result",[workspace]))[0].result;
 assert.equal((await readSnapshot(a,first)).annual[0].id,goal);
 assert.equal((await readSnapshot(a,second)).annual.length,0);
 const firstPartner=(await db.query('select user_id from workspace_members where workspace_id=$1 and position=2',[first])).rows[0].user_id;
 const secondPartner=(await db.query('select user_id from workspace_members where workspace_id=$1 and position=2',[second])).rows[0].user_id;
 assert.equal((await readSnapshot(firstPartner,first)).annual[0].id,goal);
 await assert.rejects(readSnapshot(secondPartner,first),{code:'42501'});
 await assert.rejects(asUser(a,"select public.workspace_snapshot('2026-12-07')"),{code:'42501'});
 await assert.rejects(asUser(a,"select public.workspace_action('partner','{}')"),{code:'42501'});
 assert.equal((await asUser(secondPartner,'select id from annual_goals where id=$1',[goal])).length,0);
 const own=(await asUser(a,"select public.workspace_action('partner',$1) result",[{workspace_id:first}]))[0].result;
 assert.equal(own.name,'Partner');
});
test('Cross-workspace predecessor and offline mutations fail without changing the original record',async()=>{
 const paired=(await svc('accountability_list',a)).workspaces.filter(w=>w.partner_name==='Partner');
 const w1=paired[0].id,w2=paired[1].id;
 async function createPriority(w,title){
  const annual=(await asUser(a,"insert into annual_goals(workspace_id,owner_id,title,year) values($1,$2,$3,2026) returning id",[w,a,title]))[0].id;
  const monthly=(await asUser(a,"insert into monthly_goals(workspace_id,owner_id,annual_goal_id,title,month) values($1,$2,$3,$4,'2026-12-01') returning id",[w,a,annual,title]))[0].id;
  return {monthly,priority:(await asUser(a,"insert into weekly_priorities(workspace_id,owner_id,monthly_goal_id,title,week_start,slot) values($1,$2,$3,$4,'2026-12-07',1) returning id",[w,a,monthly,title]))[0].id};
 }
 const one=await createPriority(w1,'First'),two=await createPriority(w2,'Second');
 await assert.rejects(asUser(a,"insert into weekly_priorities(workspace_id,owner_id,monthly_goal_id,title,week_start,slot,predecessor_id) values($1,$2,$3,'Invalid','2026-12-07',2,$4)",[w2,a,two.monthly,one.priority]),{code:'23503'});
 const op={id:crypto.randomUUID(),action:'priority',target:one.priority,values:{title:'Edited'},editedAt:new Date().toISOString()};
 await assert.rejects(asUser(a,'select public.sync_workspace_edit($1)',[{...op,workspace_id:w2}]),{code:'23514'});
 await asUser(a,'select public.sync_workspace_edit($1)',[{...op,workspace_id:w1}]);
 await assert.rejects(asUser(a,'select public.sync_workspace_edit($1)',[{...op,workspace_id:w2}]),{code:'23514'});
 assert.equal((await asUser(a,'select title from weekly_priorities where id=$1',[two.priority]))[0].title,'Second');
});

test('Personal profile and to-dos remain private and usable without any workspace',async()=>{
 const outsider='b0000000-0000-4000-8000-000000000006';
 await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,'solo@example.test',now(),$2)",[outsider,{display_name:'Solo'}]);
 assert.equal((await asUser(outsider,'select public.personal_snapshot() result'))[0].result.profile.display_name,'Solo');
 const todo=(await asUser(outsider,"insert into daily_todos(owner_id,title) values($1,'Private list') returning id",[outsider]))[0].id;
 assert.equal((await asUser(a,'select id from daily_todos where id=$1',[todo])).length,0);
 const op={id:crypto.randomUUID(),action:'todo-add',target:crypto.randomUUID(),values:{title:'Offline solo'},editedAt:new Date().toISOString()};
 await asUser(outsider,'select public.sync_workspace_edit($1)',[op]);
 await asUser(outsider,'select public.sync_workspace_edit($1)',[op]);
 assert.equal((await asUser(outsider,'select public.personal_snapshot() result'))[0].result.todos.length,2);
 await assert.rejects(asUser(outsider,'select public.sync_workspace_edit($1)',[{...op,target:crypto.randomUUID()}]),{code:'23514'});
 const edit={...op,id:crypto.randomUUID(),action:'todo-edit',target:todo,values:{title:'Changed by other'}};
 await assert.rejects(asUser(a,'select public.sync_workspace_edit($1)',[edit]),{code:'23514'});
 assert.equal((await asUser(outsider,'select title from daily_todos where id=$1',[todo]))[0].title,'Private list');
 assert.ok(Number((await asUser(outsider,'select public.personal_snapshot() result'))[0].result.revision)>0);
});
test('One personal to-do list follows the account across multiple workspaces',async()=>{
 const paired=(await svc('accountability_list',a)).workspaces.filter(w=>w.partner_name==='Partner');
 const todo=(await asUser(a,"insert into daily_todos(owner_id,title) values($1,'Personal everywhere') returning id",[a]))[0].id;
 for(const w of paired){
  const snap=(await asUser(a,"select public.workspace_snapshot_v2($1,'2026-12-07') result",[w.id]))[0].result;
  assert.ok(snap.todos.some(t=>t.id===todo));
 }
 await asUser(a,"update account_profiles set display_name='Updated name' where user_id=$1",[a]);
 const names=(await db.query('select distinct display_name from workspace_members where user_id=$1',[a])).rows;
 assert.deepEqual(names,[{display_name:'Updated name'}]);
});

test('One registered device receives notices from each workspace and delivery links retain context',async()=>{
 const pairs=(await svc('accountability_list',a)).workspaces.filter(w=>w.partner_name==='Partner');
 const [w1,w2]=pairs;
 const endpoint='https://fcm.googleapis.com/fcm/send/fixture';
 await db.query("insert into push_devices(workspace_id,owner_id,endpoint,subscription) values($1,$2,$3,$4)",[w1.id,a,endpoint,{endpoint}]);
 for(const w of pairs){
  const partner=(await db.query('select user_id from workspace_members where workspace_id=$1 and position=2',[w.id])).rows[0].user_id;
  await asUser(partner,"select public.workspace_action('nudge',$1)",[{workspace_id:w.id,note:'Test nudge'}]);
 }
 const jobs=await svc('claim_delivery_jobs');
 const selected=jobs.filter(j=>j.title.startsWith('Note from'));
 assert.equal(selected.length,2);
 assert.deepEqual(new Set(selected.map(j=>j.destination)),new Set(['w/'+w1.id+'/week','w/'+w2.id+'/week']));
 assert.equal(new Set(selected.map(j=>j.device)).size,1);
 assert.equal((await svc('claim_delivery_jobs')).length,0);
 await assert.rejects(asUser(a,'select public.test_email_delivery()'),{code:'42501'});
 await assert.rejects(asUser(c,'select public.test_email_delivery_v2($1)',[w2.id]),{code:'42501'});
});

test('Archive is personal; ending revokes shared access without deleting records',async()=>{
 const pairs=(await svc('accountability_list',a)).workspaces.filter(w=>w.partner_name==='Updated name'||w.partner_name==='Partner');
 const w=pairs[0],partner=(await db.query('select user_id from workspace_members where workspace_id=$1 and position=2',[w.id])).rows[0].user_id;
 const goal=(await asUser(a,"insert into annual_goals(workspace_id,owner_id,title,year) values($1,$2,'Retained goal',2026) returning id",[w.id,a]))[0].id;
 assert.equal((await svc('accountability_manage',partner,w.id,'archive',null)).ok,true);
 assert.ok((await svc('accountability_list',partner)).workspaces.find(x=>x.id===w.id).archived_at);
 assert.equal((await svc('accountability_list',a)).workspaces.find(x=>x.id===w.id).archived_at,null);
 assert.equal((await svc('accountability_manage',partner,w.id,'restore',null)).ok,true);
 assert.equal((await svc('accountability_manage',e,w.id,'end',null)).error,'verification_required');
 assert.equal((await svc('accountability_manage',b,w.id,'end',null)).error,'unavailable');
 await assert.rejects(rpc('authenticated','accountability_manage',[a,w.id,'end',null]),{code:'42501'});
 assert.equal((await svc('accountability_manage',a,w.id,'rename','Renamed')).ok,true);
 assert.equal((await svc('accountability_list',partner)).workspaces.find(x=>x.id===w.id).label,'Renamed');
 assert.equal((await svc('accountability_manage',a,w.id,'block',null)).ok,true);
 assert.ok((await svc('accountability_list',a)).workspaces.find(x=>x.id===w.id).blocked);
 assert.equal((await asUser(a,'select id from annual_goals where id=$1',[goal])).length,0);
 assert.equal((await asUser(partner,'select id from annual_goals where id=$1',[goal])).length,0);
 assert.equal((await db.query('select id from annual_goals where id=$1',[goal])).rows.length,1);
 await assert.rejects(asUser(a,"select public.workspace_snapshot_v2($1,'2026-12-07')",[w.id]),{code:'42501'});
 await assert.rejects(asUser(a,"select public.commit_goal_decision($1,'2026-10-01','Bad','')",[goal]),{code:'42501'});
 assert.equal((await issue(a,partner,'EE-1234',w.id)).error,'unavailable');
 assert.equal((await svc('accountability_manage',a,w.id,'unblock',null)).ok,true);
 assert.equal((await svc('accountability_list',a)).workspaces.find(x=>x.id===w.id).blocked,false);
 assert.ok((await svc('accountability_list',a)).workspaces.find(x=>x.id===w.id).ended_at);
});

test('Personal export includes own authored history but excludes other users, tokens and invitation digests',async()=>{
 const aExport=await svc('accountability_export',a),bExport=await svc('accountability_export',b);
 assert.equal(aExport.profile.user_id,a);assert.equal(bExport.profile.user_id,b);
 assert.ok(aExport.daily_todos.some(t=>t.title==='Personal everywhere'));
 assert.ok(!bExport.daily_todos.some(t=>t.title==='Personal everywhere'));
 assert.ok(aExport.annual_goals.some(t=>t.title==='Retained goal'));
 assert.ok(!bExport.annual_goals.some(t=>t.title==='Retained goal'));
 assert.ok(!JSON.stringify(aExport).includes('refresh_cipher'));
 assert.ok(!JSON.stringify(aExport).includes('digest'));
 assert.equal((await svc('accountability_export',e)).error,'verification_required');
 await assert.rejects(rpc('authenticated','accountability_export',[b]),{code:'42501'});
});

test('Quarter Wrapped uses recorded scoped data, distinguishes missing history, and denies outsiders',async()=>{
 const w=(await svc('accountability_list',a)).workspaces.find(w=>w.partner_name==='Partner'&&!w.ended_at);
 const partner=(await db.query('select user_id from workspace_members where workspace_id=$1 and user_id<>$2',[w.id,a])).rows[0].user_id;
 const outsider=partner===c?d:c;
 const [before]=await asUser(a,"select public.workspace_wrapped($1,'2025-10-01') result",[w.id]);assert.equal(before.result.has_history,false);
 const [year]=await asUser(a,"insert into annual_goals(workspace_id,owner_id,title,year) values($1,$2,'Wrapped goal',2025) returning id",[w.id,a]);
 const [month]=await asUser(a,"insert into monthly_goals(workspace_id,owner_id,annual_goal_id,title,month) values($1,$2,$3,'Wrapped month','2025-10-01') returning id",[w.id,a,year.id]);
 const [priority]=await asUser(a,"insert into weekly_priorities(workspace_id,owner_id,monthly_goal_id,title,week_start,slot) values($1,$2,$3,'Wrapped priority','2025-10-06',1) returning id",[w.id,a,month.id]);
 await asUser(a,"update weekly_priorities set status='done' where id=$1",[priority.id]);
 await asUser(a,"insert into weekly_habits(workspace_id,owner_id,week_start,title,ticks) values($1,$2,'2025-10-06','Walk',5)",[w.id,a]);
 await asUser(a,"insert into checkins(workspace_id,owner_id,week_start,kind,body) values($1,$2,'2025-10-06','sunday','Shared recap')",[w.id,a]);
 const [after]=await asUser(a,"select public.workspace_wrapped($1,'2025-10-01') result",[w.id]);
 assert.equal(after.result.has_history,true);assert.equal(Number(after.result.own.completed),1);assert.equal(Number(after.result.own.commitments),1);
 assert.equal(Number(after.result.own.habit_days),7);assert.equal(Number(after.result.own.habit_ticks),2);assert.equal(Number(after.result.own.checkins),1);
 assert.equal(Number(after.result.partner.completed),0);
 await assert.rejects(asUser(outsider,"select public.workspace_wrapped($1,'2025-10-01')",[w.id]),{code:'42501'});
});
test('Deletion request persists, can be cancelled, is account-bound and does not delete data prematurely',async()=>{
 assert.equal((await svc('accountability_deletion',a,'status')).state,'none');
 const r=await svc('accountability_deletion',a,'request');assert.equal(r.state,'pending');
 assert.equal((await svc('accountability_deletion',a,'request')).requested_at,r.requested_at);
 assert.equal((await svc('accountability_deletion',b,'status')).state,'none');
 assert.equal((await svc('accountability_deletion',e,'request')).error,'verification_required');
 assert.ok((await svc('accountability_export',a)).profile);
 await assert.rejects(rpc('authenticated','accountability_deletion',[b,'request']),{code:'42501'});
 assert.equal((await svc('accountability_deletion',a,'cancel')).state,'cancelled');
});

test('Verified users preview and confirm an existing legacy invitation without losing the reserved seat',async()=>{
 const creator='b0000000-0000-4000-8000-000000000006',recipient='b0000000-0000-4000-8000-000000000007';
 const email='legacy-recipient@example.test',code='OD-1839';
 await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",[recipient,email]);
 const w=(await db.query("insert into workspaces(label,created_by) values('Legacy reserved workspace',$1) returning id",[creator])).rows[0].id;
 await db.query("insert into workspace_members(workspace_id,user_id,position,display_name) values($1,$2,1,'Legacy creator')",[w,creator]);
 const modern=await inviteDigest(key,email,code),legacy=await legacyInviteDigest(email,code);
 await db.query("insert into workspace_invites(workspace_id,position,email,code_hash,expires_at) values($1,2,$2,$3,now()+interval '7 days')",[w,email,legacy]);
 assert.ok((await svc('accountability_list',creator)).workspaces.find(x=>x.id===w).invite_pending);
 const preview=await svc('accountability_preview',recipient,modern,legacy);
 assert.equal(preview.workspace_id,w);assert.equal(preview.inviter_name,'Legacy creator');
 assert.equal((await svc('accountability_preview',b,modern,legacy)).error,'invalid_invite');
 assert.equal((await svc('accountability_join_confirmed',recipient,'Recipient',modern,legacy,crypto.randomUUID())).error,'invalid_invite');
 assert.equal((await svc('accountability_join_confirmed',recipient,'Recipient',modern,legacy,w)).joined,true);
 assert.equal((await svc('accountability_join_confirmed',recipient,'Recipient',modern,legacy,w)).error,'invalid_invite');
 await assert.rejects(rpc('authenticated','accountability_preview',[recipient,modern,legacy]),{code:'42501'});
});
test('Rotating a pending legacy invitation explicitly retires the old code',async()=>{
 const creator='b0000000-0000-4000-8000-000000000006',email='new-invite@example.test';
 const w=(await db.query("insert into workspaces(label,created_by) values('Waiting',$1) returning id",[creator])).rows[0].id;
 await db.query("insert into workspace_members(workspace_id,user_id,position,display_name) values($1,$2,1,'Creator')",[w,creator]);
 await db.query("insert into workspace_invites(workspace_id,position,email,code_hash,expires_at) values($1,2,$2,$3,now()+interval '7 days')",[w,email,await legacyInviteDigest(email,'AA-6666')]);
 const result=await svc('accountability_issue',creator,w,'Waiting','Creator',email,await inviteDigest(key,email,'BB-6666'));
 assert.equal(result.workspace_id,w);
 assert.equal((await db.query('select expires_at<=now() expired from workspace_invites where workspace_id=$1',[w])).rows[0].expired,true);
});

test('Optional invitation email reservation binds the exact issuer, code and recipient, and is rate limited',async()=>{
 const creator='b0000000-0000-4000-8000-000000000006',email='mail-recipient@example.test';
 const digest=await inviteDigest(key,email,'EF-5678');
 const x=await svc('accountability_issue',creator,null,'Mail test','Creator',email,digest);
 assert.ok(x.workspace_id);
 assert.equal((await svc('accountability_reserve_email',a,x.workspace_id,digest)).error,'unavailable');
 assert.equal((await svc('accountability_reserve_email',creator,x.workspace_id,'0'.repeat(64))).error,'unavailable');
 const reserved=await svc('accountability_reserve_email',creator,x.workspace_id,digest);
 assert.equal(reserved.email,email);assert.ok(reserved.attempt_id);
 assert.equal((await svc('accountability_reserve_email',creator,x.workspace_id,digest)).error,'rate_limited');
 assert.equal(await svc('accountability_finish_email',reserved.id,crypto.randomUUID(),true),false);
 assert.equal(await svc('accountability_finish_email',reserved.id,reserved.attempt_id,true),true);
 assert.equal((await svc('accountability_reserve_email',creator,x.workspace_id,digest)).already_accepted,true);
 await assert.rejects(rpc('authenticated','accountability_reserve_email',[creator,x.workspace_id,digest]),{code:'42501'});
});
test('Revoking a pending legacy invitation also invalidates the original code',async()=>{
 const creator='b0000000-0000-4000-8000-000000000006',email='revoked@example.test';
 const w=(await db.query("insert into workspaces(label,created_by) values('Waiting',$1) returning id",[creator])).rows[0].id;
 await db.query("insert into workspace_members(workspace_id,user_id,position,display_name) values($1,$2,1,'Creator')",[w,creator]);
 await db.query("insert into workspace_invites(workspace_id,position,email,code_hash,expires_at) values($1,2,$2,$3,now()+interval '7 days')",[w,email,await legacyInviteDigest(email,'AB-5678')]);
 assert.equal((await svc('accountability_revoke',creator,w)).revoked,true);
 assert.equal((await db.query('select expires_at<=now() expired from workspace_invites where workspace_id=$1',[w])).rows[0].expired,true);
});
