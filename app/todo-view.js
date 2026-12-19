import {completedTodos,sortOptions,todoSort,taskToday,taskCounts,taskLists,visibleTasks,taskSortOptions,priorityLabels,repeatLabels,taskReminderLocal,detectedTaskDraft,taskDueLocal,canRemindAtDue} from './todo.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const icons={
 menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',plus:'<path d="M12 5v14M5 12h14"/>',
 close:'<path d="m6 6 12 12M18 6 6 18"/>',star:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-3-5.5 3 1-6.2L3 9.6l6.2-.9z"/>',
 search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
 sort:'<path d="M8 4v16m-4-4 4 4 4-4M16 20V4m-4 4 4-4 4 4"/>',
 list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
 today:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>',
 clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
 check:'<path d="m5 12 4 4L19 6"/>',trash:'<path d="M3 6h18M8 6V3h8v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>',
 folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3z"/>',
 repeat:'<path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>',
 bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
 grip:'<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/>',
 more:'<path d="M5 12h.01M12 12h.01M19 12h.01"/>',arrow:'<path d="m9 18 6-6-6-6"/>'
};
const icon=name=>'<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]??icons.list)+'</svg>';
const attr=(action,id,value)=>' data-action="'+esc(action)+'"'+(id?' data-id="'+esc(id)+'"':'')+(value!==undefined?' data-value="'+esc(value)+'"':'');
const btn=(label,action,{id,value,kind='quiet',glyph,only=false,extra=''}={})=>'<button type="button" class="btn task-btn '+kind+(only?' task-icon':'')+'"'+attr(action,id,value)+(only?' aria-label="'+esc(label)+'" title="'+esc(label)+'"':'')+(extra?' '+extra:'')+'>'+(glyph?icon(glyph):'')+(only?'':esc(label))+'</button>';
const input=(label,control)=>'<label>'+esc(label)+control.replace(/^(<(?:input|select|textarea)\b)/,'$1 aria-label="'+esc(label)+'"')+'</label>';
const hidden=(name,value)=>'<input type="hidden" name="'+esc(name)+'" value="'+esc(value)+'">';
const option=(value,label,selected)=>'<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
const options=(entries,value)=>entries.map(([v,l])=>option(v,l,v===value)).join('');
const viewMap={all:['All tasks','list'],today:['My Day','today'],overdue:['Overdue','clock'],upcoming:['Upcoming','calendar'],important:['Important','star'],completed:['Completed','check'],trash:['Trash','trash']};
const dateFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const formatDate=(date,today=taskToday())=>{if(!date)return '';if(date===today)return 'Today';const d=new Date(date+'T00:00:00Z');return Number.isFinite(+d)?dateFormat.format(d):date;};
const titleFor=view=>view.startsWith('list:')?view.slice(5):(viewMap[view]?.[0]??'All tasks');
const listsFor=state=>taskLists(state.data.todos,state.data.todo_lists??[]);
const searchFor=state=>state.todoView==='completed'?(state.todoSearch??''):(state.todoActiveSearch??'');
export function taskRows(state){
 const view=state.todoView??'all',query=searchFor(state),items=state.data.todos??[];
 if(view==='completed')return completedTodos(items,query,todoSort(state.user.id));
 if(view==='trash'){const q=query.toLocaleLowerCase().trim();return items.filter(t=>t.deleted_at&&(!q||t.title.toLocaleLowerCase().includes(q))).sort((a,b)=>String(b.deleted_at).localeCompare(String(a.deleted_at)));}
 return visibleTasks(items,view,query,state.todoActiveSort??'newest');
}
function taskRow(t,state){
 const view=state.todoView??'all',complete=Boolean(t.completed_at),trash=Boolean(t.deleted_at),selected=(state.todoSelected??[]).includes(t.id),manual=state.todoActiveSort==='manual'&&!complete&&!trash;
 const date=t.due_date?formatDate(t.due_date)+(t.due_time?' · '+t.due_time.slice(0,5):''):'';
 const steps=Array.isArray(t.steps)?t.steps:[];
 const meta=[date?'<span class="'+(t.due_date<taskToday()&&!complete?'task-late':'')+'">'+icon('calendar')+esc(date)+'</span>':'',t.list_name&&!view.startsWith('list:')?'<span>'+icon('folder')+esc(t.list_name)+'</span>':'',steps.length?'<span>'+icon('check')+steps.filter(s=>s.done).length+'/'+steps.length+'</span>':'',t.repeat_rule&&t.repeat_rule!=='none'?'<span title="'+esc(repeatLabels[t.repeat_rule])+'">'+icon('repeat')+'</span>':'',t.reminder_at?'<span title="Reminder set">'+icon('bell')+'</span>':''].filter(Boolean).join('');
 const check=trash?'':state.todoSelecting?'<label class="task-check"><input type="checkbox" data-todo-select="'+esc(t.id)+'" aria-label="Select '+esc(t.title)+'"'+(selected?' checked':'')+'></label>':'<label class="task-check"><input type="checkbox" data-todo-id="'+esc(t.id)+'" aria-label="'+(complete?'Reopen ':'Complete ')+esc(t.title)+'"'+(complete?' checked':'')+'></label>';
 const trailing=trash?btn('Restore','todo-restore',{id:t.id,glyph:'repeat'}):complete?'':state.todoSelecting?'':btn(t.priority==='high'?'Remove importance':'Mark important','todo-star',{id:t.id,glyph:'star',only:true,kind:t.priority==='high'?'task-important':'task-plain',extra:'aria-pressed="'+(t.priority==='high')+'"'});
 return '<li class="task-row'+(complete?' task-done':'')+(trash?' task-trashed':'')+'" data-task-row="'+esc(t.id)+'"'+(manual?' draggable="true"':'')+'>'+check+'<button class="task-row-body" type="button"'+attr('todo-detail',t.id)+'><span class="task-row-title">'+(complete?'<del>'+esc(t.title)+'</del>':esc(t.title))+'</span>'+(meta?'<span class="task-meta">'+meta+'</span>':'')+'</button>'+trailing+(manual?'<div class="task-reorder">'+btn('Move up','todo-reorder',{id:t.id,value:'up',only:true,glyph:'sort',kind:'task-plain'})+btn('Move down','todo-reorder',{id:t.id,value:'down',only:true,glyph:'sort',kind:'task-plain'})+'</div>':'')+'</li>';
}
export function todoOpen(state){
 const items=taskRows(state),view=state.todoView??'all';
 if(items.length)return '<ul class="task-list todo-clean-list">'+items.map(t=>taskRow(t,state)).join('')+'</ul>';
 const filtered=Boolean(searchFor(state).trim());
 const title=filtered?'No matching tasks.':view==='completed'?'No completed to-dos yet.':view==='trash'?'Trash is empty.':view==='all'?'No open to-dos.':'No tasks in this view.';
 return '<div class="task-empty">'+icon(viewMap[view]?.[1]??'folder')+'<h3>'+esc(title)+'</h3><p>'+esc(filtered?'Try another search.':view==='completed'?'Completed tasks will appear here.':view==='trash'?'Deleted tasks can be restored here.':'Add a task above when you’re ready.')+'</p></div>';
}
export function todoHistory(state){return todoOpen({...state,todoView:'completed'});}
function drawer(state){
 if(!state.todoMenu)return '';
 const items=state.data.todos,counts=taskCounts(items),lists=listsFor(state),view=state.todoView??'all',operation=state.todoListAction;
 const nav=(key,label,glyph,count)=>'<button type="button" class="task-nav-row"'+attr('todo-view',null,key)+' aria-current="'+(view===key?'page':'false')+'">'+icon(glyph)+'<span>'+esc(label)+'</span><small>'+esc(count)+'</small></button>';
 const listNav=lists.map(name=>nav('list:'+name,name,'folder',items.filter(t=>!t.deleted_at&&!t.completed_at&&t.list_name===name).length)).join('');
 const current=view.startsWith('list:')?view.slice(5):null;
 const management=operation==='create'||operation==='rename'?'<form data-form="todo-list" class="task-list-form">'+hidden('operation',operation)+hidden('old',current??'')+input(operation==='create'?'List name':'New list name','<input name="name" maxlength="60" required placeholder="e.g. Work" value="'+esc(operation==='rename'?current:'')+'">')+'<div class="task-inline-actions"><button type="submit" class="btn">'+(operation==='create'?'Create list':'Rename list')+'</button>'+btn('Cancel','todo-list-action',{value:''})+'</div></form>':'';
 return '<dialog id="todo-drawer" class="task-dialog task-drawer" aria-labelledby="todo-drawer-title"><div class="task-dialog-header"><h2 id="todo-drawer-title">Your tasks</h2>'+btn('Close menu','todo-close-menu',{glyph:'close',only:true,kind:'task-plain'})+'</div><div class="task-drawer-body"><nav aria-label="Task views">'+Object.entries(viewMap).map(([key,[label,glyph]])=>nav(key,label,glyph,counts[key])).join('')+'</nav><div class="task-drawer-lists"><div class="task-list-heading"><h3>My lists</h3>'+btn('New list','todo-list-action',{glyph:'plus',value:'create'})+'</div>'+listNav+(!lists.length?'<p class="task-muted">Create a list to organise your tasks.</p>':'')+management+(current&&!operation?'<div class="task-inline-actions">'+btn('Rename list','todo-list-action',{value:'rename'})+btn('Delete list','todo-list-delete',{value:current,kind:'text'})+'</div>':'')+'</div></div></dialog>';
}
export function stepEditorRow(step={},index=0){return '<div class="task-step" data-step-row="'+esc(index)+'"><input type="checkbox" name="step_done_'+esc(index)+'" aria-label="Step '+(Number(index)+1)+' completed"'+(step.done?' checked':'')+'><input name="step_title_'+esc(index)+'" maxlength="160" placeholder="Step description" aria-label="Step '+(Number(index)+1)+'" value="'+esc(step.title)+'">'+btn('Remove step','todo-step-remove',{glyph:'close',only:true,kind:'task-plain',value:index})+'</div>';}
export function taskCaptureHint(task){
 if(!task?.due_date)return '';
 const when=formatDate(task.due_date)+(task.due_time?' · '+task.due_time:'');
 return (task.reminder_at?'Reminder: ':'Due: ')+when;
}
function detailRow(key,label,glyph,value,body){
 return '<details id="task-editor-'+key+'" class="task-setting" name="task-settings"><summary><span class="task-setting-icon">'+icon(glyph)+'</span><span class="task-setting-label">'+esc(label)+'</span><span class="task-setting-value" data-task-summary="'+key+'">'+esc(value)+'</span><span class="task-setting-chevron">'+icon('arrow')+'</span></summary><div class="task-setting-body">'+body+'</div></details>';
}
const clockLabel=time=>time?time.slice(0,5):'';
const dueLabel=(date,time)=>date?formatDate(date)+(time?' · '+clockLabel(time):''):'Not set';
const reminderLabel=local=>local?formatDate(local.slice(0,10))+' · '+local.slice(11,16):'Off';
export function updateTaskDetailSummaries(form){
 if(!form)return;
 const f=form.elements;
 const dueButton=form.querySelector('[data-action="todo-reminder-due"]');
 if(dueButton){const available=canRemindAtDue(f.due_date.value,f.due_time.value);dueButton.disabled=!available;dueButton.title=available?'':'Choose a future due date and time first';}
 const hint=form.querySelector('[data-due-reminder-hint]');if(hint)hint.hidden=canRemindAtDue(f.due_date.value,f.due_time.value);
 const clear=form.querySelector('[data-action="todo-reminder-clear"]');if(clear)clear.disabled=!f.reminder_at.value;
 const steps=[...form.querySelectorAll('[data-step-row]')].filter(el=>el.querySelector('input:not([type=checkbox])')?.value.trim());
 const repeat=f.repeat_rule.value==='custom'?'Selected days':repeatLabels[f.repeat_rule.value]??'Never';
 const values={due:dueLabel(f.due_date.value,f.due_time.value),reminder:f.reminder_at.value&&f.reminder_at.value===taskDueLocal(f.due_date.value,f.due_time.value)?'At due time':reminderLabel(f.reminder_at.value),repeat,list:f.list_name.value||'No list',priority:priorityLabels[f.priority.value]??'Normal',calendar:f.calendar_sync.checked?'On':'Off',steps:steps.length?steps.filter(el=>el.querySelector('input[type=checkbox]').checked).length+'/'+steps.length:'Add steps',notes:f.notes.value.trim()?'Added':'Add note'};
 for(const [key,value] of Object.entries(values)){const el=form.querySelector('[data-task-summary="'+key+'"]');if(el)el.textContent=value;}
}
function details(state){
 const saved=state.data.todos.find(t=>t.id===state.todoDetail);if(!saved)return '';
 const proposed=detectedTaskDraft(saved),t=proposed??saved;
 const steps=Array.isArray(t.steps)?t.steps:[],lists=listsFor(state),trash=Boolean(t.deleted_at);
 const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,i)=>'<label class="task-day"><input type="checkbox" name="repeat_days" value="'+(i+1)+'"'+((t.repeat_days??[]).includes(i+1)?' checked':'')+'><span>'+day+'</span></label>').join('');
 const suggestion=proposed?'<p class="task-detected-note">'+icon('check')+'<span>Schedule detected from your task name. Save to confirm.</span></p>':'';
 const dateEditor='<div class="task-fields">'+input('Due date','<input type="date" name="due_date" value="'+esc(t.due_date)+'">')+input('Time (WAT)','<input type="time" name="due_time" value="'+esc(clockLabel(t.due_time))+'">')+'</div><div class="task-date-shortcuts">'+btn('Today','todo-pick-date',{value:'today',kind:'quiet'})+btn('Tomorrow','todo-pick-date',{value:'tomorrow',kind:'quiet'})+btn('Clear date','todo-pick-date',{value:'clear',kind:'text'})+'</div>';
 const reminderEditor=input('Remind me (WAT)','<input type="datetime-local" name="reminder_at" value="'+esc(taskReminderLocal(t.reminder_at))+'">')+'<div class="task-date-shortcuts">'+btn('At due time','todo-reminder-due',{kind:'quiet',extra:canRemindAtDue(t.due_date,t.due_time)?'':'disabled'})+btn('Clear reminder','todo-reminder-clear',{kind:'text',extra:t.reminder_at?'':'disabled'})+'</div><p class="task-muted" data-due-reminder-hint'+(canRemindAtDue(t.due_date,t.due_time)?' hidden':'')+'>Set a future due date and time to use this shortcut.</p><p class="task-muted">Enable phone notifications in workspace settings to receive reminders.</p>';
 const repeatEditor=input('Repeat','<select name="repeat_rule">'+options(Object.entries(repeatLabels),t.repeat_rule??'none')+'</select>')+'<fieldset class="task-weekdays"'+(t.repeat_rule==='custom'?'':' hidden')+'><legend>Repeat on</legend><div>'+days+'</div></fieldset>';
 const calendarEditor='<label class="task-toggle"><input type="checkbox" name="calendar_sync"'+(t.calendar_sync?' checked':'')+'><span>Sync to connected Google Calendar</span></label><p class="task-muted">Only your own connected calendar will receive this task.</p>'+(t.due_date?btn('Export calendar event','todo-calendar',{id:t.id,glyph:'calendar',kind:'text'}):'');
 const form=trash?'<p class="task-trash-note">This task is in Trash. Restore it to edit it.</p><div class="task-inline-actions">'+btn('Restore task','todo-restore',{id:t.id,glyph:'repeat'})+btn('Delete permanently','todo-purge',{id:t.id,kind:'text'})+'</div>':
 '<form id="todo-edit-form" data-form="todo-edit" class="task-edit-form task-compact-form">'+hidden('id',t.id)+'<label class="task-title-label"><span class="sr-only">Task name</span><textarea class="task-name-input" aria-label="Task name" name="title" maxlength="160" required rows="1" placeholder="Task name">'+esc(t.title)+'</textarea></label>'+suggestion+
 '<div class="task-setting-group" aria-label="Schedule">'+
 detailRow('due','Due date','calendar',dueLabel(t.due_date,t.due_time),dateEditor)+
 detailRow('reminder','Reminder','bell',t.reminder_at&&taskReminderLocal(t.reminder_at)===taskDueLocal(t.due_date,t.due_time)?'At due time':reminderLabel(taskReminderLocal(t.reminder_at)),reminderEditor)+
 detailRow('repeat','Repeat','repeat',repeatLabels[t.repeat_rule]??'Never',repeatEditor)+
 '</div><div class="task-setting-group" aria-label="Organise">'+
 detailRow('list','List','folder',t.list_name??'No list',input('List','<select name="list_name">'+options([['','No list'],...lists.map(n=>[n,n])],t.list_name??'')+'</select>'))+
 detailRow('priority','Priority','star',priorityLabels[t.priority]??'Normal',input('Priority','<select name="priority">'+options(Object.entries(priorityLabels),t.priority??'normal')+'</select>'))+
 '<label class="task-setting task-day-toggle"><span class="task-setting-icon">'+icon('today')+'</span><span class="task-setting-label">Add to My Day</span><input type="checkbox" name="my_day" aria-label="Add to My Day"'+(t.my_day===taskToday()?' checked':'')+'></label>'+
 detailRow('calendar','Google Calendar','calendar',t.calendar_sync?'On':'Off',calendarEditor)+
 '</div><div class="task-setting-group" aria-label="Task content">'+
 detailRow('steps','Steps','check',steps.length?steps.filter(s=>s.done).length+'/'+steps.length:'Add steps','<div id="todo-steps">'+steps.map((s,i)=>stepEditorRow(s,i)).join('')+'</div>'+btn('Add step','todo-step-add',{glyph:'plus',kind:'text'}))+
 detailRow('notes','Notes','list',t.notes?.trim()?'Added':'Add note','<label><span class="sr-only">Notes</span><textarea aria-label="Notes" name="notes" maxlength="4000" rows="3" placeholder="Add a note…">'+esc(t.notes)+'</textarea></label>')+
 '</div></form>';
 const footer=trash?'':'<footer class="task-sheet-footer">'+btn('Move to Trash','todo-trash',{id:t.id,glyph:'trash',only:true,kind:'task-plain'})+'<button type="submit" form="todo-edit-form" class="btn">Save task</button></footer>';
 return '<dialog id="todo-detail-dialog" class="task-dialog task-sheet task-compact-sheet" aria-labelledby="todo-detail-title"><div class="task-dialog-header"><h2 id="todo-detail-title">Task details</h2>'+btn('Close task','todo-close-detail',{glyph:'close',only:true,kind:'task-plain'})+'</div><div class="task-sheet-body">'+form+'</div>'+footer+'</dialog>';
}
function bulk(state){
 if(!state.todoSelecting)return '';
 const selected=(state.todoSelected??[]).length,disabled=selected?'':'disabled',lists=listsFor(state);
 return '<div class="task-bulk"><div class="task-inline-actions"><strong>'+selected+' selected</strong>'+btn('Select all','todo-select-all',{kind:'text'})+btn('Cancel','todo-select-mode',{kind:'text'})+'</div><div class="task-inline-actions">'+btn('Complete','todo-bulk',{value:'complete',extra:disabled})+btn('Tomorrow','todo-bulk',{value:'tomorrow',extra:disabled})+btn('Trash','todo-bulk',{value:'trash',extra:disabled})+'</div><div class="task-inline-actions"><select id="todo-bulk-list" aria-label="Move selected tasks to list">'+options([['','No list'],...lists.map(n=>[n,n])],'')+'</select>'+btn('Move','todo-bulk',{value:'move',extra:disabled})+'</div></div>';
}
export function todos(state){
 if(!state.data?.todos)return '<header class="heading"><h1>Daily to-do</h1></header><section class="panel"><p>Couldn’t load your to-dos.</p>'+btn('Try again','refresh')+'</section>';
 const view=state.todoView??'all',counts=taskCounts(state.data.todos),rows=taskRows(state),archived=['completed','trash'].includes(view),title=titleFor(view);
 const quick=archived?'':'<form data-form="todo-add" class="task-capture"><label class="sr-only" for="new-todo">New to-do</label><input name="title" id="new-todo" maxlength="160" required placeholder="Add a task…" autocomplete="off"><button type="submit" class="btn task-add" aria-label="Add task">'+icon('plus')+'</button><p id="todo-capture-hint" class="task-capture-hint" aria-live="polite" hidden></p></form>';
 const sort=archived?todoSort(state.user.id):(state.todoActiveSort??'newest');
 const controls=state.todoTools?'<div class="task-tools">'+input(view==='completed'?'Search history':'Search tasks','<input id="'+(view==='completed'?'todo-search':'todo-active-search')+'" type="search" placeholder="Search…" value="'+esc(searchFor(state))+'">')+(view==='trash'?'':input(view==='completed'?'Sort history':'Sort tasks','<select id="'+(view==='completed'?'todo-sort':'todo-active-sort')+'">'+options(Object.entries(view==='completed'?sortOptions:taskSortOptions),sort)+'</select>'))+'</div>':'';
 const total=archived?counts[view]:view.startsWith('list:')?state.data.todos.filter(t=>!t.deleted_at&&!t.completed_at&&t.list_name===view.slice(5)).length:counts[view];
 return '<div class="task-page"><header class="task-page-header"><div class="task-page-name">'+btn('Task menu','todo-menu',{glyph:'menu',only:true,kind:'task-plain'})+'<div><h1>Daily to-do</h1><p>Only visible to you</p></div></div></header>'+quick+
 '<section class="task-main" aria-labelledby="todo-view-title"><div class="task-list-heading task-current-heading"><div><h2 id="todo-view-title">'+esc(title)+'</h2><p class="task-muted" id="todo-count">'+rows.length+(rows.length===total?'':' of '+total)+(rows.length===1?' task':' tasks')+'</p></div><div class="task-toolbar">'+btn('Search and sort','todo-tools',{glyph:'search',only:true,kind:'task-plain',extra:'aria-expanded="'+Boolean(state.todoTools)+'"'})+(!archived?btn('Select tasks','todo-select-mode',{glyph:'check',only:true,kind:'task-plain',extra:'aria-pressed="'+Boolean(state.todoSelecting)+'"'}):'')+'</div></div>'+controls+bulk(state)+'<div id="todo-open">'+todoOpen(state)+'</div></section>'+
 (state.todoUndo&&state.todoUndo.owner===state.user.id?'<div class="task-undo" role="status"><span>'+esc(state.todoUndo.label)+'</span>'+btn('Undo','todo-undo',{kind:'quiet'})+btn('Dismiss','todo-dismiss-undo',{glyph:'close',only:true,kind:'task-plain'})+'</div>':'')+drawer(state)+details(state)+'</div>';
}
