// Push readiness is read from the hosted VAPID public key, not a build-time flag.
export async function emailStatus(client){
  const {data,error}=await client.rpc('email_delivery_status');
  if(error)throw error;
  return data??{ready:false,test_status:null};
}
export async function testEmail(client,workspace=null){
  const {error}=workspace?await client.rpc('test_email_delivery_v2',{p_workspace:workspace}):await client.rpc('test_email_delivery');
  if(error)throw new Error('Could not queue a test email. Check availability or try again later (maximum five tests per day, one per minute).');
}
const dayOffsets = { wednesday:2, friday:4, sunday:6 };
export const reminderKinds = { wednesday:'Midweek check-in', friday:'Friday review', sunday:'Sunday reflection' };
export const channelNames = { in_app:'In-app', calendar:'Calendar', push:'Push notifications', email:'Email' };

export const defaultReminderChannels=Object.freeze(['in_app','push']);

export function preferencesFor(preferences,kind) {
  const event = preferences?.event_reminders?.[kind];
  return { time:event?.time ?? preferences?.reminder_time?.slice(0,5) ?? '19:00',
    channels:event?.channels ?? preferences?.channels ?? defaultReminderChannels };
}

export function calendarFile(week, kind, date, time, workspace, origin, scoped=false) {
  const slug = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time);
  if (!slug || !Object.hasOwn(dayOffsets,kind)) throw new Error('Invalid event date');
  const start = new Date(date + 'T' + time + ':00+01:00');
  const compact = value => value.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  const eventUrl = new URL('/#'+(scoped?'w/'+workspace+'/':'')+'checkins/' + week + '/' + kind,origin).href;
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Better Weekly//Check-ins//EN','CALSCALE:GREGORIAN',
    'BEGIN:VEVENT','UID:' + workspace + '-' + week + '-' + kind + '@better-weekly',
    'DTSTAMP:' + compact(new Date()),'DTSTART:' + compact(start),
    'DTEND:' + compact(new Date(start.getTime()+15*60000)),
    'SUMMARY:' + reminderKinds[kind], 'URL:' + eventUrl,'BEGIN:VALARM','TRIGGER:-PT10M',
    'ACTION:DISPLAY','DESCRIPTION:' + reminderKinds[kind],'END:VALARM','END:VEVENT','END:VCALENDAR',''].join('\r\n');
}

export async function setPush(client,state,enabled) {
  if (!('Notification' in window) || !('PushManager' in window) || !navigator.serviceWorker) {
    throw new Error('This browser doesn’t support push notifications. Try a supported browser or the installed app.');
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
  if (keyError || !key) throw new Error('Push notifications are unavailable right now.');
  const applicationServerKey = decodePublicKey(key);
  let subscription = previous;
  const existingKey = previous?.options?.applicationServerKey;
  if (previous && (!existingKey || !equalBytes(new Uint8Array(existingKey),applicationServerKey))) {
    await previous.unsubscribe();
    subscription = null;
  }
  subscription ??= await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
  const { error } = await client.from('push_devices').upsert({
    workspace_id:state.data.membership.workspace_id,owner_id:state.user.id,
    endpoint:subscription.endpoint,subscription:subscription.toJSON(),
  },{onConflict:'owner_id,endpoint'});
  if (error) { await subscription.unsubscribe().catch(()=>{}); throw error; }
}

export function currentPush(connected) {
  if (!('Notification' in window) || !('PushManager' in window)) return 'Unavailable in this browser';
  if (connected && Notification.permission === 'granted') return 'Push notifications are enabled on this device.';
  return { denied:'Permission blocked in browser settings', granted:'Permission granted · enable on this device', default:'Permission needed on this device' }[Notification.permission];
}

export function decodePublicKey(key) {
  const base64=key.replace(/-/g,'+').replace(/_/g,'/');
  const bytes=Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'=')),c=>c.charCodeAt(0));
  if(bytes.length!==65||bytes[0]!==4) throw new Error('Invalid push notification key.');
  return bytes;
}
function equalBytes(a,b){return a.length===b.length && a.every((value,index)=>value===b[index]);}

export async function pushStatus(client) {
  const {data:key,error}=await client.rpc('push_application_key');
  const available=!error&&typeof key==='string'&&key.length>0;
  if(!available)return {available:false,connected:false,reason:error?'Could not check the notification service. Try again when online.':'Push service is not configured.'};
  if(!('Notification' in window)||!('PushManager' in window)||!navigator.serviceWorker)return {available:false,connected:false,reason:'This browser does not support push notifications. Try a supported browser or installed app.'};
  if(Notification.permission!=='granted')return {available,connected:false};
  const worker=await navigator.serviceWorker.getRegistration();
  const subscription=await worker?.pushManager.getSubscription();
  if(!subscription)return {available,connected:false};
  const {data:device,error:deviceError}=await client.from('push_devices').select('id').eq('endpoint',subscription.endpoint).maybeSingle();
  return {available,connected:!deviceError&&Boolean(device)};
}
export async function testPush(client) {
  const worker=await navigator.serviceWorker?.getRegistration();
  const subscription=await worker?.pushManager.getSubscription();
  if(!subscription||Notification.permission!=='granted')throw new Error('Enable push notifications first.');
  const {error}=await client.rpc('test_phone_push',{device_endpoint:subscription.endpoint});
  if(error)throw new Error('Unable to queue a test. Wait a minute and try again.');
}

export async function pushTestStatus(client){
 const worker=await navigator.serviceWorker?.getRegistration();const subscription=await worker?.pushManager?.getSubscription();if(!subscription)return null;
 const {data,error}=await client.rpc('push_test_status',{device_endpoint:subscription.endpoint});if(error)throw error;return data;
}
