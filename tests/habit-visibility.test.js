import {test} from 'node:test';
import assert from 'node:assert/strict';
import {habitDayStatus} from '../app/week.js';
import {habitCard} from '../app/views.js';
const week='2026-12-14';
const now=new Date('2026-12-17T16:00:00Z');
test('Past unrecorded dates are missed, today and upcoming dates remain neutral',()=>{
 assert.deepEqual(Array.from({length:7},(_,i)=>habitDayStatus(week,i,2,now)),['missed','completed','missed','today','upcoming','upcoming','upcoming']);
});
test('Habit date comparison follows Lagos midnight, including week boundaries',()=>{
 assert.equal(habitDayStatus(week,3,0,new Date('2026-12-17T22:59:59Z')),'today');
 assert.equal(habitDayStatus(week,3,0,new Date('2026-12-17T23:00:00Z')),'missed');
 assert.equal(habitDayStatus('2026-12-07',6,0,now),'missed');
 assert.equal(habitDayStatus('2026-12-21',0,0,now),'upcoming');
 assert.equal(habitDayStatus(week,0,1,now),'completed');
});
const owner={id:'own',owner_id:'me',title:'Wake early',ticks:2};
const partner={id:'other',owner_id:'them',title:'Read daily',ticks:1};
const state=habits=>({week,user:{id:'me'},data:{habits,partner:{name:'Alex'}}});
test('Partner habit is visible even before a habit exists',()=>{
 const html=habitCard(state([owner]),now);
 assert.match(html,/Alex’s habit/);
 assert.match(html,/Your partner hasn’t set a habit for this week yet/);
 assert.equal((html.match(/data-action="habit-tick"/g)||[]).length,7);
});
test('Both habits show day states, only owner can edit, and missed marks are correctable',()=>{
 const html=habitCard(state([owner,partner]),now);
 assert.match(html,/Read daily/);
 assert.equal((html.match(/data-action="habit-tick"/g)||[]).length,7);
 assert.equal((html.match(/class="habit-day missed"|class="btn quiet habit-day missed"/g)||[]).length,4);
 assert.equal((html.match(/habit-day-mark" aria-hidden="true">✓/g)||[]).length,2);
 assert.equal((html.match(/habit-day-mark" aria-hidden="true">×/g)||[]).length,4);
 assert.equal((html.match(/role="img"/g)||[]).length,7);
 assert.match(html,/Thursday, today, not yet completed/);
});
test('No partner joined has an informative placeholder',()=>{
 const html=habitCard({...state([]),data:{habits:[],partner:null}},now);
 assert.match(html,/once they join and set one/);
 assert.doesNotMatch(html,/habit-day-mark/);
});

test('Future days are disabled, even with previously set bits',()=>{
 const html=habitCard(state([{...owner,ticks:127}]),now);
 const buttons=[...html.matchAll(/<button[^>]*data-action="habit-tick"[^>]*>/g)].map(m=>m[0]);
 assert.equal(buttons.length,7);
 assert.deepEqual(buttons.map(b=>b.includes(' disabled')),[false,false,false,false,true,true,true]);
 assert.equal(habitDayStatus(week,6,127,now),'upcoming');
});
