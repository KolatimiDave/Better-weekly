export const types=['wednesday','friday','sunday','activities','quarter'];
export const titleByKind={wednesday:'Midweek check-in',friday:'Friday review',sunday:'Sunday reflection'};
const app='https://better-weekly.vercel.app';
const browserOrigins=new Set([app,'https://betterweekly.davidolukolatimi.cv','https://better-weekly-git-release-multi-workspace-gptplusgroup5-6319.vercel.app']);
export function calendarBrowserOrigin(origin){return origin==null?app:browserOrigins.has(origin)?origin:null;}
export function calendarCallback(origin){const allowed=calendarBrowserOrigin(origin);return allowed?allowed+'/api/google-calendar/callback':null;}
const tz='Africa/Lagos';
const day=(date,offset)=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);};
export function bounds(now=new Date()){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const monday=day(today,-((new Date(today+'T00:00:00Z').getUTCDay()+6)%7));
  return {today,monday,until:day(today,180)};
}
const quarterStart=date=>date.slice(0,4)+'-'+String(1+3*Math.floor((Number(date.slice(5,7))-1)/3)).padStart(2,'0')+'-01';
function nextQuarter(date){const d=new Date(date+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+3);return d.toISOString().slice(0,10);}
const time=(value,fallback='19:00')=>/^([01]\d|2[0-3]):[0-5]\d/.test(value??'')?value.slice(0,5):fallback;
export function desiredEvents({ownerId,preferences,overrides=[],plans=[],eventTypes=types,reminderMinutes=10,now=new Date()}){
  const {today,monday,until}=bounds(now);
  const wanted=new Map();
  const slotTime=kind=>time(preferences?.event_reminders?.[kind]?.time,time(preferences?.reminder_time));
  const add=(key,date,clock,title,route,duration=15)=>{
    if(!date||date<today||date>until)return;
    const start=new Date(date+'T'+clock+':00+01:00');
    if(!Number.isFinite(+start))return;
    const event={summary:title,description:'Manage this event in Better Weekly: '+app+'/#'+route,
      start:{dateTime:start.toISOString(),timeZone:tz},end:{dateTime:new Date(+start+duration*60000).toISOString(),timeZone:tz},
      reminders:{useDefault:false,overrides:reminderMinutes===0?[]:[{method:'popup',minutes:reminderMinutes}]},
      extendedProperties:{private:{bwManaged:'1',bwKey:key,bwOwner:ownerId}}};
    wanted.set(key,event);
  };
  for(let w=0;w<12;w++){
    const week=day(monday,w*7);
    for(const [kind,offset] of Object.entries({wednesday:2,friday:4,sunday:6})){
      if(!eventTypes.includes(kind))continue;
      const date=overrides.find(x=>x.week_start===week&&x.kind===kind)?.scheduled_for??day(week,offset);
      add('checkin:'+week+':'+kind,date,slotTime(kind),'Better Weekly · '+titleByKind[kind],'checkins/'+week+'/'+kind);
    }
  }
  if(eventTypes.includes('activities'))for(const plan of plans){
    if(plan.timeline!=='weekly')continue;
    if(!['agreed','completed'].includes(plan.state)&&!plan.last_agreed)continue;
    const agreed=['agreed','completed'].includes(plan.state)?{title:plan.title,date:plan.scheduled_for,time:plan.scheduled_time}:plan.last_agreed;
    if(!agreed?.date)continue;
    // A date-only plan is all-day; no invented start time.
    const route='activity/'+plan.period;
    const key='activity:'+plan.id;
    if(!agreed.time){
      if(agreed.date<today||agreed.date>until)continue;
      wanted.set(key,{summary:'Better Weekly · '+agreed.title,description:'Manage this event in Better Weekly: '+app+'/#'+route,
        start:{date:agreed.date},end:{date:day(agreed.date,1)},reminders:{useDefault:false,overrides:reminderMinutes===0?[]:[{method:'popup',minutes:reminderMinutes}]},
        extendedProperties:{private:{bwManaged:'1',bwKey:key,bwOwner:ownerId}}});
    }else add(key,agreed.date,time(agreed.time), 'Better Weekly · '+agreed.title,route,60);
  }
  if(eventTypes.includes('quarter'))for(let q=quarterStart(today);q<=until;q=nextQuarter(q)){
    add('quarter:'+q,day(nextQuarter(q),-1),slotTime('sunday'),'Better Weekly · Quarterly review','quarter/'+q,30);
  }
  return wanted;
}
export function eventMatches(remote,desired){
  const moment=v=>v?.date??(v?.dateTime?new Date(v.dateTime).toISOString():null);
  const reminders=v=>JSON.stringify((v?.overrides??[]).map(x=>[x.method,x.minutes]).sort());
  return remote.summary===desired.summary&&remote.description===desired.description&&
    remote.extendedProperties?.private?.bwWorkspace===desired.extendedProperties?.private?.bwWorkspace&&
    moment(remote.start)===moment(desired.start)&&moment(remote.end)===moment(desired.end)&&
    remote.reminders?.useDefault===false&&reminders(remote.reminders)===reminders(desired.reminders);
}
// Only events with the exact owner marker are managed. Never remove historical events.
export function reconcile(remote,wanted,ownerId,now=new Date()){
  const actions=[],seen=new Set(),today=bounds(now).today;
  for(const event of remote){
    const p=event.extendedProperties?.private;
    if(p?.bwManaged!=='1'||p.bwOwner!==ownerId||!p.bwKey||!event.id||event.status==='cancelled')continue;
    const desired=wanted.get(p.bwKey);
    const date=event.start?.date??(event.start?.dateTime?new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(event.start.dateTime)):null);
    if(desired&&!seen.has(p.bwKey)){
      seen.add(p.bwKey);if(!eventMatches(event,desired))actions.push({method:'PUT',id:event.id,event:desired});
    }else if(date&&date>=today)actions.push({method:'DELETE',id:event.id});
  }
  for(const [key,event] of wanted)if(!seen.has(key))actions.push({method:'POST',key,event});
  return actions;
}

// One connection per account, with stable workspace-specific event identities.
// Keep the original workspace's keys so existing Google events are updated,
// not recreated. Every other workspace uses its own prefix.
export function desiredAccountEvents({ownerId,workspaces=[],anchorWorkspaceId,eventTypes=types,reminderMinutes=10,now=new Date(),tasks=[]}){
 const wanted=new Map(),seen=new Set();
 for(const workspace of workspaces){
  const id=workspace.id;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||seen.has(id))throw Error('Invalid workspace schedule');
  seen.add(id);
  const events=desiredEvents({ownerId,preferences:workspace.preferences,overrides:workspace.overrides,plans:workspace.plans,eventTypes,reminderMinutes,now});
  for(const [oldKey,event] of events){
   const key=id===anchorWorkspaceId?oldKey:'w:'+id+':'+oldKey;
   const label=String(workspace.label??'Accountability').trim().slice(0,80)||'Accountability';
   const scoped={...event,summary:event.summary.replace('Better Weekly · ','Better Weekly · '+label+' · '),
    description:event.description.replace(app+'/#',app+'/#w/'+id+'/'),
    extendedProperties:{private:{...event.extendedProperties.private,bwKey:key,bwWorkspace:id}}};
   if(wanted.has(key))throw Error('Duplicate calendar event identity');
   wanted.set(key,scoped);
  }
 }
 // Personal tasks are explicitly opted in per task. They never inherit a
 // relationship label or another account's calendar preferences.
 const {today,until}=bounds(now);
 for(const task of tasks){
  if(!task.calendar_sync||task.completed_at||task.deleted_at||!task.due_date||task.due_date<today||task.due_date>until||!/^[0-9a-f-]{36}$/i.test(task.id))continue;
  const key='task:'+task.id;
  const event={summary:'Better Weekly · Task · '+String(task.title).slice(0,160),description:'Manage this private task in Better Weekly: '+app+'/#personal',
    reminders:{useDefault:false,overrides:reminderMinutes===0?[]:[{method:'popup',minutes:reminderMinutes}]},
    extendedProperties:{private:{bwManaged:'1',bwKey:key,bwOwner:ownerId}}};
  if(task.due_time){
   const start=new Date(task.due_date+'T'+time(task.due_time)+':00+01:00');
   if(!Number.isFinite(+start))continue;
   event.start={dateTime:start.toISOString(),timeZone:tz};event.end={dateTime:new Date(+start+15*60000).toISOString(),timeZone:tz};
  }else{event.start={date:task.due_date};event.end={date:day(task.due_date,1)};}
  wanted.set(key,event);
 }
 return wanted;
}
