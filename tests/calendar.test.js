import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bounds,desiredEvents,reconcile,desiredAccountEvents,calendarBrowserOrigin,calendarCallback} from '../supabase/functions/google-calendar/calendar-model.mjs';
const now=new Date('2026-12-13T12:00:00Z'),ownerId='alex';
test('Calendar schedule uses Lagos time and stable keys for moved check-ins',()=>{
 const a={ownerId,now,preferences:{reminder_time:'18:00',event_reminders:{sunday:{time:'20:30'}}}};
 const normal=desiredEvents(a);
 const shifted=desiredEvents({...a,overrides:[{week_start:'2026-12-14',kind:'wednesday',scheduled_for:'2026-12-17'}]});
 const key='checkin:2026-12-14:wednesday';
 assert.equal(normal.get(key).start.dateTime,'2026-12-16T17:00:00.000Z');
 assert.equal(shifted.get(key).start.dateTime,'2026-12-17T17:00:00.000Z');
 assert.equal(normal.get('checkin:2026-12-07:sunday').start.dateTime,'2026-12-13T19:30:00.000Z');
 assert.equal(bounds(now).monday,'2026-12-07');
 assert.ok(normal.has('quarter:2026-10-01'));
});
test('Only agreed plans sync, unscheduled plans are omitted, pending revision keeps last agreement',()=>{
 const events=desiredEvents({ownerId,now,eventTypes:['activities'],plans:[
 {id:'one',timeline:'weekly',period:'2026-12-14',state:'pending',title:'Unagreed',scheduled_for:'2026-12-19'},
 {id:'two',timeline:'weekly',period:'2026-12-14',state:'agreed',title:'Walk',scheduled_for:'2026-12-19'},
 {id:'three',timeline:'weekly',period:'2027-01-04',state:'pending',title:'New',last_agreed:{title:'Original',date:'2027-01-09',time:'15:00:00'}},
 {id:'legacy-quarter',timeline:'quarterly',period:'2027-01-01',state:'agreed',title:'Legacy quarter',scheduled_for:'2027-01-09'},
 {id:'four',timeline:'weekly',period:'2026-12-21',state:'agreed',title:'Not dated'}
 ]});
 assert.equal(events.size,2);assert.equal(events.get('activity:two').start.date,'2026-12-19');
 assert.equal(events.get('activity:three').summary,'Better Weekly · Original');
 assert.equal(events.get('activity:three').start.dateTime,'2027-01-09T14:00:00.000Z');
});
test('Reconciliation updates without duplicates, deletes only future owned events, and keeps unrelated and past events',()=>{
 const desired=desiredEvents({ownerId,now,eventTypes:['sunday']});
 const key='checkin:2026-12-07:sunday',e=desired.get(key);
 const remote=[{...e,id:'existing',summary:'Old'}, {...e,id:'duplicate'},
 {...e,id:'other',extendedProperties:{private:{bwManaged:'1',bwKey:key,bwOwner:'sam'}}},
 {...e,id:'past',start:{date:'2026-12-01'},extendedProperties:{private:{bwManaged:'1',bwKey:'old',bwOwner:ownerId}}},
 {...e,id:'cancelled-plan',extendedProperties:{private:{bwManaged:'1',bwKey:'cancelled',bwOwner:ownerId}}}];
 const actions=reconcile(remote,desired,ownerId,now);
 assert.ok(actions.some(a=>a.method==='PUT'&&a.id==='existing'));
 assert.ok(actions.some(a=>a.method==='DELETE'&&a.id==='duplicate'));
 assert.ok(actions.some(a=>a.method==='DELETE'&&a.id==='cancelled-plan'));
 assert.ok(!actions.some(a=>a.id==='other'||a.id==='past'||a.key===key));
 assert.equal(reconcile([{...e,id:'existing'}],new Map([[key,e]]),ownerId,now).length,0);
});

test('Account calendar isolates simultaneous workspace events and updates original Google event IDs',()=>{
 const first='a0000000-0000-4000-8000-000000000001',second='b0000000-0000-4000-8000-000000000001';
 const input={ownerId,now,eventTypes:['wednesday'],anchorWorkspaceId:first,workspaces:[
  {id:first,label:'Career',preferences:{reminder_time:'18:00'}},
  {id:second,label:'Fitness',preferences:{reminder_time:'20:00'}}
 ]};
 const key='checkin:2026-12-14:wednesday',scoped='w:'+second+':'+key;
 const result=desiredAccountEvents(input);
 assert.equal(result.get(key).start.dateTime,'2026-12-16T17:00:00.000Z');
 assert.equal(result.get(scoped).start.dateTime,'2026-12-16T19:00:00.000Z');
 assert.match(result.get(key).description,new RegExp('/#w/'+first+'/checkins/'));
 assert.match(result.get(scoped).summary,/Fitness/);
 const legacy=desiredEvents({ownerId,now,eventTypes:['wednesday'],preferences:{reminder_time:'18:00'}}).get(key);
 const actions=reconcile([{...legacy,id:'existing'}],result,ownerId,now);
 assert.ok(actions.some(a=>a.method==='PUT'&&a.id==='existing'));
 assert.ok(!actions.some(a=>a.method==='POST'&&a.key===key));
 assert.ok(actions.some(a=>a.method==='POST'&&a.key===scoped));
 assert.equal(reconcile([...result.values()].map((e,i)=>({...e,id:'event'+i})),result,ownerId,now).length,0);
 assert.throws(()=>desiredAccountEvents({...input,workspaces:[input.workspaces[0],input.workspaces[0]]}));
});


test('Calendar permits only explicit browser origins and keeps OAuth callbacks on their own host',()=>{
 const origins=['https://better-weekly.vercel.app','https://betterweekly.davidolukolatimi.cv','https://better-weekly-git-release-multi-workspace-gptplusgroup5-6319.vercel.app'];
 for(const origin of origins){assert.equal(calendarBrowserOrigin(origin),origin);assert.equal(calendarCallback(origin),origin+'/api/google-calendar/callback');}
 assert.equal(calendarCallback(null),origins[0]+'/api/google-calendar/callback');
 for(const origin of ['https://better-weekly.vercel.app.attacker.test','http://better-weekly.vercel.app','https://untrusted.example.test','null']){assert.equal(calendarBrowserOrigin(origin),null);assert.equal(calendarCallback(origin),null);}
});
