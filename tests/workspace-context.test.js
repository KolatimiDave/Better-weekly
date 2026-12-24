import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rememberWorkspace,cachedWorkspace,queueEdit,queuedEdits,flushEdits,adoptLegacyEdits,clearWorkspace,rememberPersonal,cachedPersonal,purgeInaccessibleWorkspaces} from '../app/offline.js';
import {parseRoute,resolveRoute,workspaceRoute} from '../app/workspace-routes.js';
const a='a0000000-0000-4000-8000-000000000001',b='b0000000-0000-4000-8000-000000000001',owner='c0000000-0000-4000-8000-000000000001';
function storage(){const map={};return Object.assign(map,{getItem(k){return Object.hasOwn(map,k)?map[k]:null;},setItem(k,v){map[k]=String(v);},removeItem(k){delete map[k];}});}
test('Routes keep the selected workspace explicit and never guess among multiple memberships',()=>{
 const ws=[{id:a},{id:b}];
 assert.equal(workspaceRoute(a,'checkins/2026-12-07/sunday'),'#w/'+a+'/checkins/2026-12-07/sunday');
 assert.deepEqual(parseRoute(workspaceRoute(a,'priority/'+b)).args,[b]);
 assert.equal(resolveRoute('#week',ws).choose,true);
 assert.equal(resolveRoute('#week',[{id:a}]).canonical,'#w/'+a+'/week');
 assert.equal(resolveRoute(workspaceRoute(b),[{id:a}]).denied,true);
 assert.throws(()=>workspaceRoute(a,'https://example.com'));
});
test('Offline snapshots are isolated; queued operations retain their original workspace',async()=>{
 globalThis.localStorage=storage();
 const week='2026-12-07',user={id:owner};
 const snap=(w,id)=>({membership:{workspace_id:w},priorities:[{id,title:w}],todos:[]});
 rememberWorkspace(user,week,snap(a,'p1'),a);rememberWorkspace(user,week,snap(b,'p2'),b);
 queueEdit(owner,'priority','p1',{title:'First updated'},a);
 queueEdit(owner,'priority','p2',{title:'Second updated'},b);
 const personal=queueEdit(owner,'todo-add','todo',{title:'Private'},a);
 assert.equal(personal.workspace_id,undefined);
 assert.equal(cachedWorkspace(owner,week,null,a).priorities[0].title,'First updated');
 assert.equal(cachedWorkspace(owner,week,null,b).priorities[0].title,'Second updated');
 assert.equal(queuedEdits(owner,a).length,2);
 const calls=[];
 await flushEdits({rpc:async(name,{mutation})=>{calls.push(mutation);return {data:true};}},owner);
 assert.deepEqual(calls.map(x=>x.workspace_id),[a,b,undefined]);
 rememberPersonal(owner,{profile:{user_id:owner},todos:[{id:'x',title:'Private'}]});
 assert.equal(cachedPersonal(owner).todos[0].title,'Private');
 clearWorkspace(owner);assert.equal(cachedWorkspace(owner,week,null,a),null);assert.equal(cachedPersonal(owner),null);
});
test('Legacy offline edits are adopted only when the original cached record proves their workspace',()=>{
 globalThis.localStorage=storage();
 const user={id:owner},week='2026-12-07';
 rememberWorkspace(user,week,{membership:{workspace_id:a},priorities:[{id:'known',title:'Legacy'}],todos:[]});
 queueEdit(owner,'priority','known',{title:'Updated'});
 queueEdit(owner,'priority','unknown',{title:'Unlocated'});
 assert.deepEqual(adoptLegacyEdits(owner,[a,b]),{adopted:1,quarantined:1});
 assert.equal(queuedEdits(owner)[0].workspace_id,a);
 assert.equal(cachedWorkspace(owner,week,null,b),null);
});

test('Ended workspaces lose cached shared data while unsent edits are quarantined',()=>{
 globalThis.localStorage=storage();
 const user={id:owner},week='2026-12-07';
 rememberWorkspace(user,week,{membership:{workspace_id:a},priorities:[{id:'p1',title:'Shared'}],todos:[]},a);
 rememberWorkspace(user,week,{membership:{workspace_id:b},priorities:[{id:'p2',title:'Other'}],todos:[]},b);
 queueEdit(owner,'priority','p1',{title:'My unsent edit'},a);
 queueEdit(owner,'todo-add','todo',{title:'Personal'},a);
 assert.equal(purgeInaccessibleWorkspaces(owner,[b],[a]),1);
 assert.equal(cachedWorkspace(owner,week,null,a),null);
 assert.ok(cachedWorkspace(owner,week,null,b));
 assert.equal(queuedEdits(owner).length,1);
 assert.equal(resolveRoute(workspaceRoute(a),[{id:a,ended_at:'2026-12-15'},{id:b}]).denied,true);
 assert.equal(resolveRoute(workspaceRoute(a),[{id:a,archived_at:'2026-12-15'}]).denied,true);
});

test('Create and invitation flows are account routes regardless of workspace membership',()=>{
 for(const route of ['create-workspace','invitations'])for(const memberships of [[],[{id:a}],[{id:a},{id:b}]]){
  const result=resolveRoute('#'+route,memberships);
  assert.equal(result.page,route);assert.equal(result.workspace,null);assert.equal(result.denied,undefined);
 }
});

test('Workspace management routes require membership and identify the exact target workspace',()=>{
 const route=workspaceRoute(b,'workspace-settings');
 assert.equal(parseRoute(route).workspace,b);
 assert.equal(parseRoute(route).page,'workspace-settings');
 assert.equal(resolveRoute(route,[{id:a},{id:b}]).workspace,b);
 assert.equal(resolveRoute(route,[{id:a}]).denied,true);
 assert.equal(resolveRoute(route,[{id:b,archived_at:'2026-12-16'}]).denied,true);
 assert.equal(resolveRoute(route,[{id:b,ended_at:'2026-12-16'}]).denied,true);
});

test('Obsolete join-code route redirects to the account invitation centre',()=>{
 const result=resolveRoute('#join-workspace',[{id:a}]);
 assert.equal(result.page,'invitations');assert.equal(result.canonical,'#invitations');assert.equal(result.workspace,null);
});

test('Startup opens exactly one active workspace without intercepting manual navigation',()=>{
 const start={autoOpen:true},inactive=[{id:b,archived_at:'2026-12-16'},{id:owner,ended_at:'2026-12-16'}];
 for(const hash of ['','#home']){
  const result=resolveRoute(hash,[{id:a},...inactive],start);
  assert.equal(result.page,'week');
  assert.equal(result.workspace,a);
  assert.equal(result.canonical,workspaceRoute(a));
  for(const memberships of [[],inactive,[{id:a},{id:b}]]){
   assert.equal(resolveRoute(hash,memberships,start).workspace,null);
  }
 }
 assert.equal(resolveRoute('#home',[{id:a}]).workspace,null);
 for(const hash of ['#workspaces','#personal','#profile','#invitations','#create-workspace','#reset','#join-workspace']){
  assert.equal(resolveRoute(hash,[{id:a}],start).workspace,null);
 }
 assert.equal(resolveRoute(workspaceRoute(a,'goals'),[{id:a}],start).page,'goals');
 assert.equal(resolveRoute(workspaceRoute(b),[{id:a}],start).denied,true);
 assert.equal(resolveRoute('#unrecognized',[{id:a}],start).invalid,true);
});
