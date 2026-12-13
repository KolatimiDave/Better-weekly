export const pushReady = import.meta.env?.VITE_PHONE_PUSH_ENABLED === 'true';
export const emailReady = import.meta.env?.VITE_EMAIL_REMINDERS_ENABLED === 'true';
const dayOffsets = { wednesday:2, friday:4, sunday:6 };
export const reminderKinds = { wednesday:'Midweek check-in', friday:'Friday review', sunday:'Sunday reflection' };
export const channelNames = { in_app:'In-app', calendar:'Calendar', push:'Phone push', email:'Email' };

export function preferencesFor(preferences,kind) {
  const event = preferences?.event_reminders?.[kind];
  return { time:event?.time ?? preferences?.reminder_time?.slice(0,5) ?? '19:00',
    channels:event?.channels ?? preferences?.channels ?? ['in_app'] };
}

export function calendarFile(week, kind, date, time, workspace, origin) {
  const slug = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time);
  if (!slug || !Object.hasOwn(dayOffsets,kind)) throw new Error('Invalid event date');
  const start = new Date(date + 'T' + time + ':00+01:00');
  const compact = value => value.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  const eventUrl = new URL('/#checkins/' + week + '/' + kind,origin).href;
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Better Weekly//Check-ins//EN','CALSCALE:GREGORIAN',
    'BEGIN:VEVENT','UID:' + workspace + '-' + week + '-' + kind + '@better-weekly',
    'DTSTAMP:' + compact(new Date()),'DTSTART:' + compact(start),
    'DTEND:' + compact(new Date(start.getTime()+15*60000)),
    'SUMMARY:' + reminderKinds[kind], 'URL:' + eventUrl,'BEGIN:VALARM','TRIGGER:-PT10M',
    'ACTION:DISPLAY','DESCRIPTION:' + reminderKinds[kind],'END:VALARM','END:VEVENT','END:VCALENDAR',''].join('\r\n');
}

export async function setPush(client,state,enabled) {
  if (!('Notification' in window) || !('PushManager' in window) || !navigator.serviceWorker) {
    throw new Error('This browser doesn’t support phone push. Try the installed app.');
  }
  if (enabled && await Notification.requestPermission() !== 'granted') {
    throw new Error('Push permission was denied. You can change it in your browser settings.');
  }
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker?.active) throw new Error('Open the installed app again before turning on push.');
  const previous = await worker.pushManager.getSubscription();
  if (!enabled) {
    if (previous) {
      if (navigator.onLine) {
        const { error } = await client.from('push_devices').delete().eq('endpoint',previous.endpoint);
        if (error) throw error;
      }
      await previous.unsubscribe();
    }
    return;
  }
  const { data:key,error:keyError } = await client.rpc('push_application_key');
  if (keyError || !key) throw new Error('Phone push is unavailable right now.');
  const subscription = previous ?? await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  const { error } = await client.from('push_devices').upsert({
    workspace_id:state.data.membership.workspace_id,owner_id:state.user.id,
    endpoint:subscription.endpoint,subscription:subscription.toJSON(),
  },{onConflict:'owner_id,endpoint',ignoreDuplicates:true});
  if (error) throw error;
}

export function currentPush(connected) {
  if (!('Notification' in window) || !('PushManager' in window)) return 'Unavailable in this browser';
  if (connected) return 'Enabled on this device';
  return { denied:'Permission blocked', granted:'Permission granted · enable on this device', default:'Permission needed' }[Notification.permission];
}
