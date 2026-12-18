// Same-route UI continuity. Never persist form values or passwords across accounts.
export const formKey=form=>[form.dataset.form,...Array.from(form.querySelectorAll('input[type=hidden]')).filter(x=>x.name!=='revision').map(x=>x.name+'='+x.value)].join('|');
const controls=form=>[...form.elements].filter(x=>x.name&&!['hidden','submit','button','password','file'].includes(x.type)&&!x.name.includes('password'));
export function captureDirty(forms){
 return [...forms].filter(f=>f.isConnected).map(f=>({key:formKey(f),values:controls(f).map(x=>({name:x.name,type:x.type,value:x.value,checked:x.checked}))}));
}
export function restoreDirty(root,snapshots){
 const restored=new Set();
 for(const entry of snapshots){
  const f=[...root.querySelectorAll('form[data-form]')].find(x=>formKey(x)===entry.key);
  if(!f)continue;
  const fields=controls(f);
  for(const [i,old] of entry.values.entries()){
   const el=fields[i];if(!el||el.name!==old.name||el.type!==old.type)continue;
   if(el.type==='checkbox'||el.type==='radio'){if(el.value===old.value)el.checked=old.checked;}
   else if(el.tagName!=='SELECT'||[...el.options].some(o=>o.value===old.value))el.value=old.value;
  }
  restored.add(f);
 }
 return restored;
}
export function captureFocus(root){
 const el=document.activeElement;
 if(!el||!root.contains(el))return null;
 const form=el.closest('form[data-form]');
 return {id:el.id||null,form:form?formKey(form):null,name:el.name||null,action:el.dataset.action??null,value:el.dataset.value??null,item:el.dataset.id??null,todo:el.dataset.todoId??null,submit:el.type==='submit',start:el.selectionStart??null,end:el.selectionEnd??null};
}
export function restoreFocus(root,info){
 if(!info)return;
 const form=info.form?[...root.querySelectorAll('form[data-form]')].find(f=>formKey(f)===info.form):null;
 const el=(info.id?document.getElementById(info.id):null)||(form?(info.submit?form.querySelector('[type=submit]'):[...form.elements].find(x=>x.name===info.name)):null)||
  (info.action?[...root.querySelectorAll('[data-action]')].find(x=>x.dataset.action===info.action&&(x.dataset.id??null)===info.item&&(x.dataset.value??null)===info.value):null)||
  (info.todo?[...root.querySelectorAll('[data-todo-id]')].find(x=>x.dataset.todoId===info.todo):null);
 if(el&&!el.disabled){el.focus({preventScroll:true});if(info.start!==null)try{el.setSelectionRange(info.start,info.end);}catch{}}
}
export function enhanceFields(root){
 for(const el of root.querySelectorAll('textarea[maxlength]')){
  const label=el.closest('label');if(!label||label.nextElementSibling?.classList.contains('character-count'))continue;
  const count=document.createElement('span');count.className='character-count caption';count.id='character-count-'+Math.random().toString(36).slice(2);el.setAttribute('aria-describedby',[el.getAttribute('aria-describedby'),count.id].filter(Boolean).join(' '));label.after(count);
  const update=()=>{count.textContent=el.value.length+' / '+el.maxLength+' characters';};update();el.addEventListener('input',update);
 }
 for(const el of root.querySelectorAll('input[type=password]')){
  if(el.closest('label')?.nextElementSibling?.classList.contains('password-toggle'))continue;
  const btn=document.createElement('button');btn.type='button';btn.className='password-toggle btn text';btn.textContent='Show';btn.setAttribute('aria-label','Show password');btn.setAttribute('aria-pressed','false');el.closest('label')?.after(btn);
  btn.addEventListener('click',()=>{const visible=el.type==='password';el.type=visible?'text':'password';btn.textContent=visible?'Hide':'Show';btn.setAttribute('aria-label',visible?'Hide password':'Show password');btn.setAttribute('aria-pressed',String(visible));});
 }
}
export function setBusy(root,busy){
 root.classList.toggle('is-busy',busy);
 if(busy)root.setAttribute('aria-busy','true');else root.removeAttribute('aria-busy');
 for(const el of root.querySelectorAll('button, input, select, textarea')){
  if(busy&&!el.disabled){el.dataset.busyDisabled='true';el.disabled=true;}
  else if(!busy&&el.dataset.busyDisabled){delete el.dataset.busyDisabled;el.disabled=false;}
 }
}
export function offlineControls(root,offline){
 const allow=new Set(['todo-view','todo-calendar','todo-tomorrow','todo-menu','todo-close-menu','todo-detail','todo-close-detail','todo-step-add','todo-step-remove','todo-apply-schedule','todo-pick-date','todo-reminder-due','todo-reminder-clear','todo-tools','todo-star','todo-trash','todo-restore','todo-undo','todo-dismiss-undo','todo-select-mode','todo-select-all','todo-bulk','todo-reorder','scope','week-scope','goal-scope','week','current-week','status','calendar','focus-todo','focus-annual','focus-checkin','plan-priority','open-quarter-review','signout','dismiss-sync','copy-recovery','refresh']);
 const forms=new Set(['priority-edit','todo-add','todo-edit','signin','signup','public-signup','recover','reset-password']);
 for(const el of root.querySelectorAll('button[data-action],form[data-form] button[type=submit]')){
  const ok=el.dataset.action?allow.has(el.dataset.action):forms.has(el.form?.dataset.form);
  if(!ok&&offline&&!el.disabled){el.disabled=true;el.dataset.offlineDisabled='true';el.title='Reconnect to use this action';}
  else if(!offline&&el.dataset.offlineDisabled){el.disabled=false;delete el.dataset.offlineDisabled;el.removeAttribute('title');}
 }
}
