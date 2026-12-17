import {userError} from './user-errors.js';
// A small, resumable welcome guide. Metadata is presentation state only,
// never a permission, and no preferences are changed without a user action.
import {defaultReminderChannels,channelNames} from './reminders.js';
export const GUIDE_VERSION='bw_onboarding_v1';
const titles=['Your accountability spaces','One personal to-do list','Your weekly rhythm','Set your reminders','Enable push notifications'];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const mini=(name,desc,icon)=>'<div class="guide-mini"><span class="guide-mini-icon" aria-hidden="true">'+icon+'</span><div><strong>'+name+'</strong><p>'+desc+'</p></div></div>';
const button=(label,action,style='quiet')=>'<button type="button" class="btn '+style+'" data-guide="'+action+'">'+label+'</button>';
export function guideBody(step,ctx){
 const workspace=ctx.workspace;
 if(step===0)return '<p>Better Weekly helps you stay accountable with someone you trust. A workspace is a private space for you and one accountability partner.</p><div class="guide-preview">'+mini('Workspaces','Choose or switch between your relationships.','▦')+mini('Invitations','Accept an invitation or invite someone by email or a one-use link.','↗')+'</div><p class="caption">Goals, weekly priorities and reviews belong to that relationship. You manage your own goals and your partner can see them. You can start a workspace on your own.</p>';
 if(step===1)return '<p>Keep everyday tasks in one private list, wherever you are in the app.</p><div class="guide-preview">'+mini('To-do','Add tasks, tick them off and find completed tasks in your history.','✓')+'<div class="guide-private">Only you can see this list.</div></div><p class="caption">Your personal to-do list follows your account across every workspace. Weekly priorities, on the other hand, belong to the selected workspace and are visible to your partner.</p>';
 if(step===2)return '<p>Use the main navigation to move between planning, action and reflection.</p><div class="guide-preview guide-rhythm">'+mini('Goals','Set annual goals, break them into monthly goals, then select up to three weekly priorities.','◎')+mini('Week','See your next step, priorities, daily habit and shared activity.','▤')+mini('Reviews','Check progress, review blockers and reflect on the quarter.','▥')+mini('Inbox','Receive reminders, updates and notes from your partner.','✉')+'</div><p class="caption"><strong>Weekly check-ins:</strong> Wednesday — progress; Friday — review and next steps; Sunday — reflection. Open the Week page to follow the next step.</p><div class="guide-nudge"><strong>Quick nudge</strong><p>Send your partner a short encouragement, reminder or request for support at any time. It goes straight to their Inbox — no need to wait for the next scheduled check-in.</p></div>';
 if(!workspace)return '<p>Reminder preferences belong to each workspace, so choose or create one before setting them up.</p><div class="guide-preview">'+mini('Continue when ready','Open a workspace or accept your partner’s invitation. This guide will pick up here.','→')+'</div>';
 if(step===3){
  const prefs=ctx.preferences,channels=prefs?.channels??defaultReminderChannels,time=prefs?.reminder_time?.slice(0,5)??'19:00';
  return '<p>Choose when and how Better Weekly reminds you about check-ins in <strong>'+esc(workspace.label)+'</strong>.</p><form class="guide-preferences"><label>Default reminder time (Lagos)<input name="reminder_time" type="time" required value="'+esc(time)+'"></label><fieldset><legend>Reminder channels</legend>'+['in_app','push','email'].map(id=>'<label class="checkbox"><input name="channels" type="checkbox" value="'+id+'"'+(channels.includes(id)?' checked':'')+'> '+channelNames[id]+'</label>').join('')+'</fieldset><p class="caption">You can customize Wednesday, Friday and Sunday separately in Settings. Existing individual overrides are kept.</p></form>';
 }
 return '<p>Push notifications help you receive reminders even when you are away from the Week page.</p><div class="guide-preview">'+mini('Better Weekly','Time for your midweek check-in.','◉')+'<p class="caption">Example notification</p></div><p class="caption">Allow permission on each phone or desktop you use. On supported iPhones and iPads, install the app on your Home Screen first. You can change this at any time in Settings.</p><div class="guide-push-state" role="status"></div><aside class="guide-extra"><strong>After onboarding</strong><div class="guide-install-option"><p>Install Better Weekly for one-tap access from your Home Screen or desktop, a dedicated app window and supported offline access.</p>'+button('Finish & install app','install','quiet')+'</div><p>Optional: sync your check-ins, shared activities and reviews to Google Calendar.</p>'+button('Set up Google Calendar','calendar','text')+'</aside>';
}
export function createOnboarding({context,savePreferences,enablePush,checkPush,recordComplete,onClose,installApp,openCalendar}){
 const dialog=document.createElement('dialog');dialog.className='welcome-guide';dialog.setAttribute('aria-labelledby','guide-title');dialog.setAttribute('aria-describedby','guide-description');document.body.append(dialog);
 let owner=null,step=0,working=false,manual=false,origin=null,workspaceId=null,sequence=0,opener=null,highlight=[],pushReady=false;
 const session=new Map();
 const key=id=>'better-weekly:'+GUIDE_VERSION+':'+id;
 function read(id){if(session.has(id))return session.get(id);try{const raw=localStorage.getItem(key(id));if(raw==='done')return 'done';const n=Number(raw??0);return Number.isInteger(n)&&n>=0&&n<5?n:0;}catch{return 0;}}
 function write(id,value){if(!id)return;session.set(id,value);try{localStorage.setItem(key(id),String(value));}catch{}}
 function clearHighlight(){for(const el of highlight)el.classList.remove('guide-highlight');highlight=[];}
 function mark(ctx){clearHighlight();const selectors=step===0?(ctx.workspace?['.workspace-picker']:['.account-workspaces']):step===1?['.personal-shortcut','nav a[href="#personal"]']:step===2?['.sidebar nav']:[];for(const selector of selectors){const el=document.querySelector(selector);if(el&&el.getBoundingClientRect().width){el.classList.add('guide-highlight');highlight.push(el);}}}
 function feedback(msg,error=false){const node=dialog.querySelector('.guide-feedback');if(!node)return;node.textContent=msg;node.className='guide-feedback'+(error?' guide-error':'');node.setAttribute('role',error?'alert':'status');}
 function buttonsBusy(value){working=value;dialog.setAttribute('aria-busy',String(value));for(const el of dialog.querySelectorAll('button,input'))el.disabled=value;}
 function render(){
  const ctx=context();if(!ctx.user||ctx.user.id!==owner)return;
  const setup=step>=3,hasSpace=Boolean(ctx.workspace),primary=step<3?'Next':!hasSpace?'Choose a workspace':step===3?'Save and continue':pushReady?'Finish':'Enable notifications';
  dialog.innerHTML='<div class="guide-top"><div class="guide-brand"><span class="mark" aria-hidden="true"></span> Better Weekly</div>'+button('Skip guide','skip','text')+'</div><div class="guide-progress"><span>Step '+(step+1)+' of 5</span><span>'+ (setup?'Setup':'Getting to know Better Weekly')+'</span></div><div class="guide-track" aria-hidden="true">'+titles.map((_,i)=>'<span class="'+(i<=step?'filled':'')+'"></span>').join('')+'</div><h2 id="guide-title" tabindex="-1">'+titles[step]+'</h2><div id="guide-description">'+guideBody(step,ctx)+'</div><p class="guide-feedback" role="status"></p><footer class="guide-actions">'+(step?button('Back','back','text'):'<span></span>')+'<div>'+ (setup&&hasSpace?button(step===4?'Finish for now':'Skip this step','later','text'):'')+button(primary,step===4&&pushReady?'finish':'next','')+'</div></footer>';
  mark(ctx);dialog.querySelector('#guide-title').focus({preventScroll:true});
  if(step===4&&hasSpace&&!pushReady){
   const seq=++sequence;checkPush().then(result=>{if(!dialog.open||seq!==sequence||step!==4||owner!==context().user?.id||working)return;const box=dialog.querySelector('.guide-push-state'),next=dialog.querySelector('[data-guide=next]');if(result.connected){pushReady=true;box.textContent='Notifications are already enabled on this device.';next.textContent='Finish';next.dataset.guide='finish';dialog.querySelector('[data-guide=later]')?.remove();}else if(!result.available){box.textContent=result.reason||'Push is unavailable on this device. You can finish now and enable it later.';}}).catch(()=>{});
  }
 }
 function close(){sequence++;working=false;clearHighlight();if(dialog.open)dialog.close();if(opener?.isConnected)opener.focus({preventScroll:true});opener=null;onClose();}
 function open(ctx,start,isManual=false){owner=ctx.user.id;step=start;manual=isManual;pushReady=false;origin=ctx.route;workspaceId=ctx.workspace?.id??null;opener=document.activeElement;render();dialog.showModal();dialog.querySelector('#guide-title').focus({preventScroll:true});}
 async function finish(after){
  const id=owner;write(id,'done');close();if(after)after();try{await recordComplete(id);}catch{/* Local completion still prevents repeated welcome prompts on this device. */}
 }
 function advance(){step++;if(!manual)write(owner,step);render();}
 function sync(){
  const ctx=context(),id=ctx.user?.id;
  if(dialog.open){if(id!==owner||!ctx.eligible||ctx.route!==origin||(ctx.workspace?.id??null)!==workspaceId){close();return;}mark(ctx);return;}
  if(!id||!ctx.eligible||!ctx.auto||(!ctx.workspace&&ctx.pendingInvitations))return;
  const stored=read(id);if(stored==='done'||(ctx.user.user_metadata?.[GUIDE_VERSION]==='done'&&stored<3))return;
  if(stored>=3&&!ctx.workspace)return;
  open(ctx,stored);
 }
 function start(){const ctx=context();if(!ctx.eligible||!ctx.user||dialog.open)return;open(ctx,0,true);}
 dialog.addEventListener('cancel',e=>{e.preventDefault();if(!working)finish();});
 dialog.addEventListener('submit',e=>{e.preventDefault();dialog.querySelector('[data-guide=next]')?.click();});
 dialog.addEventListener('click',async e=>{
  const btn=e.target.closest('[data-guide]');if(!btn||working)return;
  const action=btn.dataset.guide,ctx=context(),id=owner,space=workspaceId;
  if(ctx.user?.id!==id||(ctx.workspace?.id??null)!==space){close();return;}
  if(action==='skip'||action==='finish'){await finish();return;}
  if(action==='install'&&step===4){await finish(()=>installApp());return;}
  if(action==='calendar'&&step===4&&space){await finish(()=>openCalendar(id,space));return;}
  if(action==='back'){step--;if(!manual)write(id,step);render();return;}
  if(action==='later'){if(step===4)await finish();else advance();return;}
  if(action!=='next')return;
  if(step<3){advance();return;}
  if(!ctx.workspace){write(id,step);close();location.hash=ctx.pendingInvitations?'#invitations':ctx.hasWorkspaces?'#home':'#create-workspace';return;}
  if(step===3){const form=dialog.querySelector('form');if(!form.reportValidity())return;const values=new FormData(form);buttonsBusy(true);feedback('Saving reminder preferences…');
   try{await savePreferences({reminder_time:String(values.get('reminder_time')),channels:values.getAll('channels')},id,space);if(!dialog.open||context().user?.id!==id||context().workspace?.id!==space)return;buttonsBusy(false);advance();}
   catch{buttonsBusy(false);feedback('Couldn’t save your preferences. Try again, or skip this step.',true);}return;
  }
  buttonsBusy(true);feedback('Waiting for notification permission…');
  try{await enablePush(id,space);buttonsBusy(false);if(dialog.open&&context().user?.id===id&&context().workspace?.id===space){pushReady=true;render();dialog.querySelector('[data-guide=later]')?.remove();dialog.querySelector('.guide-push-state').textContent='Notifications are enabled. Your onboarding is complete; finish or choose an optional next step.';}}
  catch(error){buttonsBusy(false);feedback(userError(error,'push-onboarding',navigator.onLine)+' You can finish and try again in Settings.',true);}
 });
 return {sync,start};
}
