const isoDate = date => date.toISOString().slice(0, 10);
const lagos = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
});
const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});

function dateAt(value) {
  return new Date(value + 'T00:00:00Z');
}

export function moveDays(value, days) {
  const date = dateAt(value);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
}

export const moveWeek = (value, weeks) => moveDays(value, weeks * 7);

export function lagosWeek(now = new Date()) {
  const today = lagos.format(now);
  const offset = (dateAt(today).getUTCDay() + 6) % 7;
  return moveDays(today, -offset);
}

export function weekLabel(start) {
  return shortDate.format(dateAt(start)) + ' – ' +
    shortDate.format(dateAt(moveDays(start, 6))) + ' ' + moveDays(start, 6).slice(0, 4);
}

export function summarize(priorities, userId, scope) {
  const items = priorities.filter(({ owner_id, status }) => status !== 'dropped' && (scope === 'together' ||
    (scope === 'own' ? owner_id === userId : owner_id !== userId)));
  return {
    count: items.length,
    complete: items.filter(({ status }) => status === 'done').length,
    blocked: items.filter(({ status }) => status === 'blocked'),
  };
}

export function quarterStart(date) {
  const month = Number(date.slice(5, 7));
  return date.slice(0, 4) + '-' + String(month - (month - 1) % 3).padStart(2, '0') + '-01';
}

export function proposerPosition(start) {
  const weeks = (Date.parse(start) - Date.parse('2026-12-07')) / 604800000;
  return ((weeks % 2 + 2) % 2) + 1;
}

export function validDate(value) {
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value ?? '') &&
    Number.isFinite(Date.parse(value)) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
}

export function weeklyAgenda(week, schedule, checkins, userId, now = new Date()) {
  const today = lagos.format(now);
  return Object.entries({wednesday:2,friday:4,sunday:6}).map(([kind,offset])=>{
    const date = schedule.find(item=>item.kind===kind)?.scheduled_for ?? moveDays(week,offset);
    const complete = checkins.some(item=>item.kind===kind && item.owner_id===userId);
    return {kind,date,complete,status:complete?'Done':date===today?'Today':date<today?'Overdue':'Upcoming'};
  }).sort((a,b)=>a.date.localeCompare(b.date));
}

export function weekFocus(agenda, tasks, week, userId, now = new Date()) {
  const today=lagos.format(now);
  const open=tasks.filter(item=>item.owner_id===userId && item.slot!=null && ['on_track','blocked'].includes(item.status));
  const pending=agenda.filter(item=>!item.complete);
  const due=pending.filter(item=>item.date<=today).at(-1);
  if(pending.length && !due && !tasks.some(item=>item.owner_id===userId && item.slot!=null) && week>=lagosWeek(now)) return {type:'plan'};
  const next=due||pending[0];
  if(next) return {type:'checkin',...next,open:open.length};
  if(open.length) return {type:'decisions',open:open.length};
  return {type:'complete'};
}

// Habit ticks are recorded per selected week. Today's unchecked habit is
// still actionable; only earlier dates in Lagos are marked missed.
export function habitDayStatus(week,index,ticks,now=new Date()) {
  const date=moveDays(week,index),today=lagos.format(now);
  if(date>today)return 'upcoming';
  if(Boolean(ticks & (1 << index)))return 'completed';
  return date<today?'missed':date===today?'today':'upcoming';
}
