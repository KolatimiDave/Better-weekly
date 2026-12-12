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
  const items = priorities.filter(({ owner_id }) => scope === 'together' ||
    (scope === 'own' ? owner_id === userId : owner_id !== userId));
  return {
    count: items.length,
    complete: items.filter(({ status }) => status === 'done').length,
    blocked: items.filter(({ status }) => status === 'blocked'),
  };
}
