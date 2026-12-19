export const sortOptions = { newest: 'Newest first', oldest: 'Oldest first', alphabetical: 'A to Z' };

export function todoSort(userId) {
  try {
    const value = localStorage.getItem('better-weekly-todo-sort:' + userId);
    return Object.hasOwn(sortOptions, value) ? value : 'newest';
  } catch {
    return 'newest';
  }
}

export function saveTodoSort(userId, value) {
  try { localStorage.setItem('better-weekly-todo-sort:' + userId, value); }
  catch {}
}

export function completedTodos(items, search, sort) {
  const query = search.trim().toLocaleLowerCase();
  return items.filter(item =>
    item.completed_at && !item.deleted_at && [item.title,item.notes,item.list_name,...(item.steps??[]).map(x=>x.title)].some(v=>String(v??'').toLocaleLowerCase().includes(query))).sort((left, right) => {
    const dateOrder = new Date(right.completed_at) - new Date(left.completed_at) || left.id.localeCompare(right.id);
    if (sort === 'oldest') return -dateOrder;
    if (sort === 'alphabetical') return left.title.localeCompare(right.title, undefined, { sensitivity: 'base' }) || dateOrder;
    return dateOrder;
  });
}

export const taskToday=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export const priorityLabels={normal:'Normal',low:'Low',medium:'Medium',high:'High'};
export const repeatLabels={none:'Never',daily:'Daily',weekdays:'Weekdays',weekly:'Weekly',monthly:'Monthly',custom:'Selected days'};
export const taskSortOptions={manual:'Manual order',newest:'Newest first',oldest:'Oldest first',alphabetical:'A to Z',due:'Due date',priority:'Priority'};
export function taskDateOffset(date,days){const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
// Explicit date/time phrases only. Unqualified times use the next occurrence in Lagos.
export function quickTask(text,today=taskToday(),now=new Date()){
 const original=text.trim(),none={title:original,due_date:null,due_time:null};
 let title=original,due_date=null,due_time=null;
 const reminder=/^remind me to\s+/i.test(title);
 const timePattern=/\s+(?:at|by)\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?=\s*(?:today|tomorrow|\d{4}-\d{2}-\d{2})?$)/i;
 const time=title.match(timePattern);
 let body=title;
 if(time){
  const hours=Number(time[1]),period=time[3]?.toLowerCase();
  if((period&&(hours<1||hours>12))||(!period&&hours>23))return none;
  due_time=String(period?hours%12+(period==='pm'?12:0):hours).padStart(2,'0')+':'+(time[2]??'00');
  body=[title.slice(0,time.index).trim(),title.slice(time.index+time[0].length).trim()].filter(Boolean).join(' ');
 }
 const date=body.match(/\s+(today|tomorrow|\d{4}-\d{2}-\d{2})$/i);
 if(date){
  const token=date[1].toLowerCase();
  due_date=token==='today'?today:token==='tomorrow'?taskDateOffset(today,1):token;
  if(!Number.isFinite(Date.parse(due_date))||new Date(due_date+'T00:00:00Z').toISOString().slice(0,10)!==due_date)return none;
  body=body.slice(0,date.index).trim();
 }else if(time){
  // Avoid guessing that "by 8" is a clock time rather than an amount.
  if(!time[2]&&!time[3])return none;
  due_date=Date.parse(today+'T'+due_time+':00+01:00')>+now?today:taskDateOffset(today,1);
 }else return none;
 if(reminder)body=body.replace(/^remind me to\s+/i,'').trim();
 if(!body)return none;
 title=reminder?body.charAt(0).toUpperCase()+body.slice(1):body;
 const result={title,due_date,due_time};
 if(reminder&&due_time){
  const at=new Date(due_date+'T'+due_time+':00+01:00');
  if(+at>+now)result.reminder_at=at.toISOString();
 }
 return result;
}
// Legacy text-only tasks are interpreted as an editable draft, never written on open.
export function detectedTaskDraft(task,today=taskToday(),now=new Date()){
 if(!task||task.completed_at||task.deleted_at||task.due_date||task.due_time||task.reminder_at)return null;
 const parsed=quickTask(task.title,today,now);
 return parsed.due_date?{...task,...parsed,reminder_at:parsed.reminder_at??null}:null;
}
export function taskDueLocal(date,time){return date&&time?date+'T'+time.slice(0,5):'';}
export function linkedTaskReminder(previousDue,nextDue,reminder){
 return previousDue&&reminder===previousDue?nextDue:reminder;
}
export function canRemindAtDue(date,time,now=new Date()){
 const local=taskDueLocal(date,time);
 return Boolean(local&&Date.parse(local+':00+01:00')>+now);
}
export function taskCounts(items,today=taskToday()){
 const open=items.filter(t=>!t.completed_at&&!t.deleted_at);
 return {all:open.length,today:open.filter(t=>t.my_day===today||t.due_date===today).length,overdue:open.filter(t=>t.due_date&&t.due_date<today).length,upcoming:open.filter(t=>t.due_date&&t.due_date>today).length,important:open.filter(t=>t.priority==='high').length,completed:items.filter(t=>t.completed_at&&!t.deleted_at).length,trash:items.filter(t=>t.deleted_at).length};
}
export function visibleTasks(items,view='all',query='',sort='newest',today=taskToday()){
 const term=query.trim().toLocaleLowerCase(),rank={high:3,medium:2,normal:1,low:0};
 return items.filter(t=>!t.completed_at&&!t.deleted_at&&(!term||[t.title,t.notes,t.list_name,...(Array.isArray(t.steps)?t.steps.map(x=>x.title):[])].some(v=>String(v??'').toLocaleLowerCase().includes(term)))&&(
 view==='all'||(view==='today'&&(t.my_day===today||t.due_date===today))||
 (view==='overdue'&&t.due_date&&t.due_date<today)||(view==='upcoming'&&t.due_date&&t.due_date>today)||
 (view==='important'&&t.priority==='high')||(view.startsWith('list:')&&t.list_name===view.slice(5))
 )).sort((a,b)=>{
 const fallback=new Date(b.created_at)-new Date(a.created_at)||String(a.id).localeCompare(String(b.id));
 if(sort==='manual')return (a.sort_order??2147483647)-(b.sort_order??2147483647)||fallback;
 if(sort==='oldest')return -fallback;
 if(sort==='alphabetical')return a.title.localeCompare(b.title,undefined,{sensitivity:'base'})||fallback;
 if(sort==='due')return String(a.due_date??'9999-12-31').localeCompare(String(b.due_date??'9999-12-31'))||String(a.due_time??'23:59').localeCompare(String(b.due_time??'23:59'))||fallback;
 if(sort==='priority')return (rank[b.priority??'normal']??1)-(rank[a.priority??'normal']??1)||fallback;
 return fallback;
 });
}
export function taskLists(items,lists=[]){return [...new Set([...lists,...items.map(t=>t.list_name).filter(Boolean)])].sort((a,b)=>a.localeCompare(b));}
export function taskFields(fields,existing={}){
 const get=k=>String(fields.get(k)??'').trim();
 const due_date=get('due_date')||null;
 const due_time=get('due_time')||null;
 if(due_time&&!due_date)throw new Error('Choose a due date for the task time.');
 const priority=get('priority')||'normal';
 const repeat_rule=get('repeat_rule')||'none';
 if(!Object.hasOwn(priorityLabels,priority)||!Object.hasOwn(repeatLabels,repeat_rule)||(!due_date&&repeat_rule!=='none'))throw new Error('Choose a due date before setting a repeat schedule.');
 const repeat_days=repeat_rule==='custom'?fields.getAll('repeat_days').map(Number):[];
 if(repeat_rule==='custom'&&!repeat_days.length)throw new Error('Choose at least one repeat day.');
 const previous=Array.isArray(existing.steps)?existing.steps:[];
 const entries=[...fields.entries()].filter(([key])=>/^step_title_\d+$/.test(key));
 const steps=entries.length?entries.map(([key,value])=>({title:String(value).trim(),done:Boolean(fields.get(key.replace('step_title_','step_done_')))})).filter(x=>x.title):get('steps').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map((title,index)=>({title,done:previous[index]?.title===title?Boolean(fields.get('step_done_'+index)):Boolean(previous.find(x=>x.title===title)?.done)}));
 if(steps.length>50||steps.some(x=>x.title.length>160))throw new Error('Use up to 50 steps, each at most 160 characters.');
 const reminder=get('reminder_at');
 const reminder_at=reminder?new Date(reminder+':00+01:00').toISOString():null;
 return {title:get('title'),due_date,due_time,priority,repeat_rule,repeat_days,list_name:get('list_name')||null,notes:get('notes'),steps,my_day:fields.get('my_day')?taskToday():null,reminder_at,calendar_sync:Boolean(due_date&&fields.get('calendar_sync'))};
}
export function taskCalendarFile(task){
 if(!task.due_date)return null;
 const esc=s=>String(s??'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/;/g,'\\;').replace(/,/g,'\\,');
 const date=task.due_date.replace(/-/g,'');
 const stamp=new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
 let start=task.due_time?date+'T'+task.due_time.slice(0,5).replace(':','')+'00':date;
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Better Weekly//Personal Tasks//EN','BEGIN:VEVENT','UID:'+task.id+'@better-weekly','DTSTAMP:'+stamp,task.due_time?'DTSTART;TZID=Africa/Lagos:'+start:'DTSTART;VALUE=DATE:'+start,'SUMMARY:'+esc(task.title),'DESCRIPTION:'+esc(task.notes),'END:VEVENT','END:VCALENDAR'];
 return lines.join('\r\n')+'\r\n';
}

export function taskReminderLocal(value){if(!value)return '';const d=new Date(value);return Number.isFinite(+d)?new Date(+d+3600000).toISOString().slice(0,16):'';}
export function moveTaskOrder(items,id,target){const ordered=items.map(t=>t.id);const from=ordered.indexOf(id),to=ordered.indexOf(target);if(from<0||to<0||from===to)return [];ordered.splice(from,1);ordered.splice(to,0,id);return ordered.map((id,sort_order)=>({id,sort_order}));}

export function tomorrowFields(task,today=taskToday()){const due_date=taskDateOffset(today,1);let reminder_at=task.reminder_at??null;if(reminder_at&&task.due_date){const days=(Date.parse(due_date)-Date.parse(task.due_date))/86400000;reminder_at=new Date(Date.parse(reminder_at)+days*86400000).toISOString();}return {due_date,my_day:null,reminder_at};}
