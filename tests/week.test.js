import test from 'node:test';
import assert from 'node:assert/strict';
import { lagosWeek, moveWeek, proposerPosition, summarize } from '../app/week.js';

test('The week rolls over at midnight on Monday in Lagos', () => {
  assert.equal(lagosWeek(new Date('2026-12-13T22:59:59Z')), '2026-12-07');
  assert.equal(lagosWeek(new Date('2026-12-13T23:00:00Z')), '2026-12-14');
  assert.equal(moveWeek('2026-12-28', 1), '2027-01-04');
});

test('Progress combines or isolates each person and handles no priorities', () => {
  const items = [
    { owner_id: 'me', status: 'done' },
    { owner_id: 'me', status: 'on_track' },
    { owner_id: 'partner', status: 'blocked' },
  ];
  assert.deepEqual(summarize(items, 'me', 'own'), { complete: 1, count: 2, blocked: [] });
  assert.deepEqual(summarize(items, 'me', 'partner'), { complete: 0, count: 1, blocked: [items[2]] });
  assert.deepEqual(summarize(items, 'me', 'together'), { complete: 1, count: 3, blocked: [items[2]] });
  assert.deepEqual(summarize([], 'me', 'together'), { complete: 0, count: 0, blocked: [] });
});

test('The proposer rotates by calendar week even when weeks are skipped', () => {
  assert.equal(proposerPosition('2026-12-07'),1);
  assert.equal(proposerPosition('2026-12-14'),2);
  assert.equal(proposerPosition('2026-12-28'),2);
  assert.equal(proposerPosition('2026-11-30'),2);
});

test('weekly focus follows Lagos time, overrides, own check-ins and unresolved priorities', async () => {
  const {weeklyAgenda,weekFocus}=await import('../app/week.js');
  const week='2026-12-07', user='alex', now=new Date('2026-12-13T00:30:00+01:00');
  const schedule=[{kind:'friday',scheduled_for:'2026-12-12'}];
  const checkins=[{kind:'wednesday',owner_id:'alex'},{kind:'sunday',owner_id:'sam'}];
  const tasks=[{owner_id:'alex',status:'blocked',slot:1}];
  const agenda=weeklyAgenda(week,schedule,checkins,user,now);
  assert.equal(agenda[1].date,'2026-12-12');
  assert.equal(agenda[1].status,'Overdue');
  assert.equal(weekFocus(agenda,tasks,week,user,now).kind,'sunday');
  assert.equal(weekFocus(agenda.map(x=>({...x,complete:true})),tasks,week,user,now).type,'decisions');
  assert.equal(weekFocus(agenda.map(x=>({...x,complete:true})),[],week,user,now).type,'complete');
  const monday=new Date('2026-12-07T09:00:00Z');
  assert.equal(weekFocus(weeklyAgenda(week,[],[],user,monday),[],week,user,monday).type,'plan');
});
