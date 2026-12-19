import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONNECTION_WAIT_MS,withinConnection,connectionFailure} from '../app/connection.js';
import {detectedTaskDraft,taskDueLocal,linkedTaskReminder,canRemindAtDue,quickTask,taskCounts,visibleTasks,completedTodos,taskLists,taskFields,taskReminderLocal,tomorrowFields,moveTaskOrder,taskCalendarFile} from '../app/todo.js';
import {desiredAccountEvents,reconcile} from '../supabase/functions/google-calendar/calendar-model.mjs';

test('Connection deadline is five seconds, clears quickly completed work and aborts timed out work',async()=>{
 assert.equal(CONNECTION_WAIT_MS,5000);assert.equal(await withinConnection(Promise.resolve('ready'),10),'ready');
 let signal;await assert.rejects(withinConnection(s=>{signal=s;return new Promise(()=>{});},15),e=>e.code==='BW_CONNECTION_TIMEOUT');assert.equal(signal.aborted,true);
 assert.equal(connectionFailure({status:403,name:'TypeError'}),false);assert.equal(connectionFailure({code:'42501'}),false);assert.equal(connectionFailure({status:0}),true);assert.equal(connectionFailure({status:503}),true);
});
test('Quick capture recognizes dates and WAT times without corrupting invalid date or time text',()=>{
 assert.deepEqual(quickTask('Call John tomorrow at 4pm','2026-12-18'),{title:'Call John',due_date:'2026-12-19',due_time:'16:00'});
 assert.equal(quickTask('Check today at 12am','2026-12-18').due_time,'00:00');
 assert.equal(quickTask('Check today at 12pm','2026-12-18').due_time,'12:00');
 assert.equal(quickTask('Check 2026-02-30','2026-12-18').due_date,null);
 assert.equal(quickTask('Check today at 25pm','2026-12-18').title,'Check today at 25pm');
});
test('Smart views, active search, completion history and trash remain disjoint',()=>{
 const rows=[{id:'a',title:'Call',due_date:'2026-12-18',priority:'high',notes:'doctor'},{id:'b',title:'File',due_date:'2026-12-17',list_name:'Work'},{id:'c',title:'Future',due_date:'2026-12-20'},{id:'d',title:'Done',completed_at:'2026-12-18T12:00Z'},{id:'e',title:'Deleted',deleted_at:'2026-12-18T12:00Z',priority:'high'}];
 assert.deepEqual(taskCounts(rows,'2026-12-18'),{all:3,today:1,overdue:1,upcoming:1,important:1,completed:1,trash:1});
 assert.deepEqual(visibleTasks(rows,'today','doctor','due','2026-12-18').map(t=>t.id),['a']);
 assert.deepEqual(visibleTasks(rows,'overdue','','due','2026-12-18').map(t=>t.id),['b']);
 assert.deepEqual(visibleTasks(rows,'important').map(t=>t.id),['a']);
 assert.deepEqual(completedTodos(rows,'done','newest').map(t=>t.id),['d']);
 assert.deepEqual(taskLists(rows,['Empty']),['Empty','Work']);
});
test('Task detail preserves ordered, individually checked steps, selected repeat days and private calendar opt-in',()=>{
 const fields=new FormData();for(const [k,v] of Object.entries({title:'Plan',due_date:'2026-12-19',due_time:'16:00',priority:'high',repeat_rule:'custom',step_title_0:'Read',step_done_0:'on',step_title_3:'Write',notes:'Private',calendar_sync:'on',reminder_at:'2026-12-19T15:30'}))fields.append(k,v);
 fields.append('repeat_days','1');fields.append('repeat_days','5');
 const task=taskFields(fields);
 assert.deepEqual(task.steps,[{title:'Read',done:true},{title:'Write',done:false}]);assert.deepEqual(task.repeat_days,[1,5]);assert.equal(task.calendar_sync,true);
 assert.equal(task.reminder_at,'2026-12-19T14:30:00.000Z');assert.equal(taskReminderLocal(task.reminder_at),'2026-12-19T15:30');
 assert.equal(tomorrowFields(task,'2026-12-20').reminder_at,'2026-12-21T14:30:00.000Z');
 fields.delete('repeat_days');assert.throws(()=>taskFields(fields),/at least one repeat day/);
});
test('Manual reorder updates stable task positions, and calendar file escapes text',()=>{
 assert.deepEqual(moveTaskOrder([{id:'a'},{id:'b'},{id:'c'}],'a','c'),[{id:'b',sort_order:0},{id:'c',sort_order:1},{id:'a',sort_order:2}]);
 assert.deepEqual(moveTaskOrder([{id:'a'}],'a','missing'),[]);
 const file=taskCalendarFile({id:'a',title:'A, B; C',due_date:'2026-12-19',due_time:'16:00',notes:'line1\nline2'});
 assert.match(file,/SUMMARY:A\\, B\\; C/);assert.match(file,/DESCRIPTION:line1\\nline2/);
});
test('Only explicitly opted-in open future tasks are reconciled into the owner’s calendar',()=>{
 const id='10000000-0000-4000-8000-000000000001',owner='owner',now=new Date('2026-12-18T10:00:00Z');
 const task={id,title:'Private deadline',due_date:'2026-12-19',due_time:'16:00',calendar_sync:true};
 const wanted=desiredAccountEvents({ownerId:owner,workspaces:[],now,tasks:[task,{...task,id:'10000000-0000-4000-8000-000000000002',deleted_at:now.toISOString()},{...task,id:'10000000-0000-4000-8000-000000000003',calendar_sync:false}]});
 assert.equal(wanted.size,1);const event=wanted.get('task:'+id);
 assert.equal(event.start.dateTime,'2026-12-19T15:00:00.000Z');assert.equal(event.extendedProperties.private.bwOwner,owner);assert.match(event.description,/#personal$/);
 const remote={...event,id:'remote-event'};assert.equal(reconcile([remote],wanted,owner,now).length,0);
 assert.deepEqual(reconcile([remote],new Map(),owner,now),[{method:'DELETE',id:'remote-event'}]);
 assert.equal(reconcile([{...remote,extendedProperties:{private:{...remote.extendedProperties.private,bwOwner:'another-user'}}}],new Map(),owner,now).length,0);
});

test('Reminder phrases recognise by/at, next occurrence, explicit dates and the Lagos clock',()=>{
 const now=new Date('2026-12-18T23:23:00Z'),today='2026-12-19';
 assert.deepEqual(quickTask('Remind me to call Kiitan by 8am',today,now),{title:'Call Kiitan',due_date:today,due_time:'08:00',reminder_at:'2026-12-19T07:00:00.000Z'});
 assert.deepEqual(quickTask('Remind me to call Kiitan at 8am',today,new Date('2026-12-19T10:00:00Z')),{title:'Call Kiitan',due_date:'2026-12-20',due_time:'08:00',reminder_at:'2026-12-20T07:00:00.000Z'});
 assert.deepEqual(quickTask('Pay rent by 6pm tomorrow',today,now),{title:'Pay rent',due_date:'2026-12-20',due_time:'18:00'});
 assert.deepEqual(quickTask('Pay rent at 18:00 tomorrow',today,now),{title:'Pay rent',due_date:'2026-12-20',due_time:'18:00'});
 assert.deepEqual(quickTask('Multiply by 8',today,now),{title:'Multiply by 8',due_date:null,due_time:null});
 assert.deepEqual(quickTask('Remind me to call today at 8am',today,new Date('2026-12-19T10:00:00Z')),{title:'Call',due_date:today,due_time:'08:00'});
});
test('An entered task time cannot silently disappear without a due date',()=>{
 const f=new FormData();f.set('title','Call');f.set('due_time','08:00');assert.throws(()=>taskFields(f),/Choose a due date/);
});

test('Legacy reminder drafts agree with their schedule without mutating saved data',()=>{
 const now=new Date('2026-12-19T00:43:00Z'),today='2026-12-19';
 const saved={title:'Remind me to call Kiitan by 8am',id:'legacy',due_date:null,reminder_at:null};
 const draft=detectedTaskDraft(saved,today,now);
 assert.equal(draft.title,'Call Kiitan');assert.equal(draft.due_date,today);assert.equal(draft.due_time,'08:00');assert.equal(draft.reminder_at,'2026-12-19T07:00:00.000Z');
 assert.equal(saved.due_date,null);assert.equal(saved.title,'Remind me to call Kiitan by 8am');
 for(const patch of [{due_date:today},{reminder_at:'2026-12-19T06:00:00Z'},{completed_at:now.toISOString()},{deleted_at:now.toISOString()}])assert.equal(detectedTaskDraft({...saved,...patch},today,now),null);
 assert.equal(detectedTaskDraft({title:'Buy groceries'},today,now),null);
});
test('Only reminders linked to a due time move with the deadline',()=>{
 const now=new Date('2026-12-19T00:43:00Z'),old=taskDueLocal('2026-12-19','08:00:00'),next=taskDueLocal('2026-12-20','09:00');
 assert.equal(linkedTaskReminder(old,next,old),next);
 assert.equal(linkedTaskReminder(old,'',old),'');
 assert.equal(linkedTaskReminder(old,next,'2026-12-19T07:30'),'2026-12-19T07:30');
 assert.equal(linkedTaskReminder('',next,''),'');
 assert.equal(canRemindAtDue('2026-12-19','08:00',now),true);
 assert.equal(canRemindAtDue('2026-12-19','',now),false);
 assert.equal(canRemindAtDue('','08:00',now),false);
 assert.equal(canRemindAtDue('2026-12-18','08:00',now),false);
});
