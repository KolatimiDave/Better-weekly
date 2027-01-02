import {requestInstall} from './install.js';
import {CONNECTION_WAIT_MS,withinConnection,connectionFailure,connectionTimeout} from './connection.js';
import {userError,friendlyError} from './user-errors.js';
import {createOnboarding,GUIDE_VERSION} from './onboarding.js';
import {captureDirty,restoreDirty,captureFocus,restoreFocus,enhanceFields,setBusy,offlineControls} from './ui-continuity.js';
import {accountShell,accountHome,workspaceFlow,workspaceSettings,invitationsView,invitationBanner,profileView,authView,scopeWorkspaceLinks} from './account-views.js';
import {parseRoute,resolveRoute,workspaceRoute} from './workspace-routes.js';
import {loadPersonal,accountabilityAction} from './data.js';
import {adoptLegacyEdits,rememberPersonal,cachedPersonal,clearScopedWorkspace,purgeInaccessibleWorkspaces} from './offline.js';
const MULTI=import.meta.env.VITE_MULTI_WORKSPACE==='true';
const PUBLIC_SIGNUP=MULTI&&import.meta.env.VITE_SELF_SERVICE_ENABLED==='true';
import {subscribeWorkspace,subscribeAccount} from './live.js';
import {confirmAction} from './confirm.js';
import {runWorkspaceManagement} from './workspace-management.js';
import {manageUpdates} from './updates.js';
import {createFeedback,captureDisclosures,restoreDisclosures} from './feedback.js';
import {calendarAction,readCalendarCallback} from './google-calendar.js';
let calendarCallback=readCalendarCallback();
import { clearAccountDrafts, clearScopedDrafts, clearCheckinDraft, readCheckinForm, saveCheckinDraft } from './checkin-draft.js';
import { authStorageKey, commitGoalDecision, loadWeek, redeemInvite, removeTodo, saveRecord, supabase, workspaceAction } from './data.js';
import { activeOfflineKey, cachedWorkspace, clearFailedEdit, clearWorkspace, flushEdits, offlineUser, projectEdits, queueEdit, queuedEdits, rememberWorkspace, restoreVersion } from './offline.js';
import { calendarFile, preferencesFor, setPush, pushStatus, testPush, emailStatus, testEmail, pushTestStatus } from './reminders.js';
import {saveTodoSort,quickTask,taskFields,taskToday,taskDateOffset,taskCalendarFile,taskReminderLocal,taskDueLocal,linkedTaskReminder,canRemindAtDue,tomorrowFields,visibleTasks,moveTaskOrder} from './todo.js';
import {taskRows,stepEditorRow,taskCaptureHint,updateTaskDetailSummaries} from './todo-view.js';
import { lagosWeek, moveWeek, quarterStart, validDate, weekLabel, habitDayStatus } from './week.js';
import { activity, checkins, goals, inbox, priority, progress, quarter, settings, shell, signIn, signUp, sync, loadingView, todoHistory, todoOpen, todos, weekPage, wrapped } from './views.js';

// The launch screen is independent of the main stylesheet. Never display
// an unstyled app view while the nonblocking stylesheet is still arriving.
const appStyles=[...document.querySelectorAll('link[data-app-style]')];
await Promise.all(appStyles.map(link=>new Promise(resolve=>{
  if(link.media==='all'||link.dataset.failed==='true'){resolve();return;}
  const done=()=>{link.removeEventListener('load',done);link.removeEventListener('error',done);resolve();};
  link.addEventListener('load',done);link.addEventListener('error',done);
})));
const root = document.getElementById('app');
const announcement = document.getElementById('announcement');
const feedback=createFeedback(root,announcement);
let renderedRoute=null,renderedOwner=null;
const pages = { week: weekPage, todos, goals, checkins, progress, inbox, activity, priority, quarter, wrapped, settings, 'workspace-settings':workspaceSettings, sync };
const state = { user: null, data: null, week: lagosWeek(), scope: 'own', todoSearch: '', offline: false, workspaceId:null,workspaces:[],personal:null,inviteReceipt:null,invitations:[],outgoing:[],linkInvalid:false };
// A share token is a bearer credential. Keep it in this tab only, never in the URL after capture or in persistent account caches.
const linkKey='better-weekly-invite-link';
let linkToken=null;
try{const saved=sessionStorage.getItem(linkKey);if(/^[0-9a-f]{64}$/.test(saved??''))linkToken=saved;}catch{}
function clearLink(){linkToken=null;try{sessionStorage.removeItem(linkKey);}catch{}}
function captureInviteLink(){
 const hash=location.hash;
 if(!MULTI||!hash.startsWith('#invite/'))return false;
 const raw=hash.slice(8);clearLink();state.linkInvalid=!/^[0-9a-f]{64}$/.test(raw);
 if(!state.linkInvalid){linkToken=raw;try{sessionStorage.setItem(linkKey,raw);}catch{}}
 history.replaceState(null,'','#invitations');return true;
}
captureInviteLink();
let requestVersion = 0;
let busy = false;
let loading=false,loadedKey=null,loadedAt=0,settingsAt=0,liveOwner=null,stopLive=null,liveTimer=null,liveRevision=-1,accountRevision=-1,livePending=false,updatePending=false,callbackInProgress=false;
let dirty=new Set(),actionFocus=null,lastSyncAt=null,emailPoll=null,pushPoll=null,calendarPoll=null,calendarRequestedAt=null,refreshProblem=false;
const viewPositions=new Map();
let updateView=null;try{updateView=JSON.parse(sessionStorage.getItem('bw-update-view')??'null');sessionStorage.removeItem('bw-update-view');}catch{}
const offline=()=>state.offline||!navigator.onLine;
function beginBusy(){actionFocus=captureFocus(root);busy=true;setBusy(root,true);}
function endBusy(){busy=false;setBusy(root,false);updateTaskDetailSummaries(root.querySelector('.task-compact-form'));offlineControls(root,offline());if(document.activeElement===document.body&&actionFocus)restoreFocus(root,actionFocus);actionFocus=null;guide.sync();settle();}
function statusPanel(selector){const old=root.querySelector(selector);if(!old||page()!=='settings')return;const template=document.createElement('template');template.innerHTML=settings(state);const fresh=template.content.querySelector(selector);if(!fresh)return;const focus=captureFocus(root),scroll=window.scrollY;const drafts=captureDirty([...dirty].filter(f=>old.contains(f)));const open=captureDisclosures(old);feedback.detach();old.replaceWith(fresh);dirty=new Set([...dirty].filter(f=>f.isConnected));for(const form of restoreDirty(fresh,drafts))dirty.add(form);restoreDisclosures(fresh,open);enhanceFields(fresh);offlineControls(root,offline());feedback.place();window.scrollTo(0,scroll);restoreFocus(root,focus);if(busy)setBusy(root,true);}
async function checkEmailStatus(announce=false){const user=state.user?.id,workspace=state.workspaceId;const email=await emailStatus(supabase);if(user!==state.user?.id||workspace!==state.workspaceId||page()!=='settings')return;state.email=email;statusPanel('.settings-email');if(announce)message(email.test_status==='accepted'?'Status checked: accepted by the email provider. Inbox delivery is not confirmed.':email.test_status==='pending'?'Status checked: delivery is pending.':email.test_status==='failed'?'Status checked: delivery failed.':email.ready?'Status checked: no test email yet.':'Email service is unavailable.',email.test_status==='failed'||!email.ready);scheduleEmailCheck();}
function scheduleEmailCheck(){clearTimeout(emailPoll);if(page()==='settings'&&state.email?.test_status==='pending'&&!offline())emailPoll=setTimeout(()=>{if(page()==='settings'&&!busy)checkEmailStatus().catch(()=>scheduleEmailCheck());else if(page()==='settings')scheduleEmailCheck();},5000);}
function schedulePushCheck(){clearTimeout(pushPoll);if(page()==='settings'&&state.pushTest?.test_status==='pending'&&!offline())pushPoll=setTimeout(()=>checkPushTest().catch(()=>schedulePushCheck()),5000);}
async function checkPushTest(){const user=state.user?.id,workspace=state.workspaceId;const result=await pushTestStatus(supabase);if(user!==state.user?.id||workspace!==state.workspaceId||page()!=='settings')return;state.pushTest=result;statusPanel('.settings-phone');clearTimeout(pushPoll);if(result?.test_status==='pending'&&!offline())pushPoll=setTimeout(()=>{if(page()==='settings'&&!offline())checkPushTest().catch(()=>schedulePushCheck());},5000);}
async function refreshPermission(){if(!state.user||page()!=='settings'||busy||offline())return;const user=state.user.id,workspace=state.workspaceId;try{const result=await pushStatus(supabase);if(user!==state.user?.id||workspace!==state.workspaceId||page()!=='settings'||busy)return;state.pushAvailable=result.available;state.pushConnected=result.connected;state.pushReason=result.reason;statusPanel('.settings-phone');}catch{}}
async function checkCalendarStatus(){
 const user=state.user?.id,workspace=state.workspaceId;if(!user||page()!=='settings'||offline())return;
 const result=await calendarAction(supabase,'status',MULTI?{workspaceId:workspace}:{});
 if(user!==state.user?.id||workspace!==state.workspaceId||page()!=='settings')return;
 state.calendar=result;
 if(result.error||!result.connected||!calendarRequestedAt||Date.parse(result.lastSync??'')>=calendarRequestedAt||Date.now()-calendarRequestedAt>360000){state.calendarQueued=false;calendarRequestedAt=null;}
 statusPanel('.settings-calendar');scheduleCalendarCheck();
}
function scheduleCalendarCheck(){clearTimeout(calendarPoll);if(state.calendarQueued&&page()==='settings'&&!offline())calendarPoll=setTimeout(()=>{if(busy)scheduleCalendarCheck();else checkCalendarStatus().catch(()=>scheduleCalendarCheck());},5000);}
window.addEventListener('focus',refreshPermission);window.addEventListener('focus',()=>{if(state.connectionSlow&&state.user&&navigator.onLine&&canAutoRefresh())refresh();});document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshPermission();});
let recoveryOwner=null;
let applyUpdate=()=>{};
const contextKey=()=>[state.user?.id,state.workspaceId,state.week,page()==='priority'?routeContext():'',['quarter','wrapped'].includes(page())?(state.reviewPeriod??quarterStart(state.week)):''].join('|');
function canAutoRefresh(){return !busy&&!loading&&!callbackInProgress&&!dirty.size&&!root.querySelector('.profile[open],.workspace-picker[open]')&&!document.querySelector('dialog[open]')&&!document.activeElement?.matches('input,textarea,select');}
function banners(){const host=root.querySelector('#live-banners');if(!host)return;host.innerHTML=(state.connectionSlow&&state.user&&offline()?'<div class="connection-prompt" role="status"><div><strong>Connection is weak</strong><p>Offline mode · Check your internet connection and try again.</p></div><button class="btn quiet" data-action="refresh">Retry</button></div>':'')+(MULTI&&state.user&&!state.workspaceId&&offline()&&!state.connectionSlow?'<p class="connection-state" role="status">Offline · previously loaded account data</p>':'')+(MULTI&&state.user&&!state.accountError&&page()!=='invitations'&&page()!=='reset'?invitationBanner(state):'')+(livePending?'<p class="live-note" role="status">New updates received. Finish your current edits to see them.</p>':'')+(updatePending?'<p class="live-note" role="status">An app update is ready. It will install after you finish editing and sync your changes.</p>':'');}
function scheduleLive(){clearTimeout(liveTimer);if(!state.user||!livePending)return;liveTimer=setTimeout(async()=>{if(!canAutoRefresh()||!navigator.onLine){banners();return;}await refresh({background:true});},250);}
function connectLive(){
 const owner=state.user?.id??null,workspace=MULTI?state.workspaceId:null,key=owner+(workspace?':'+workspace:'');
 if(key===liveOwner)return;
 stopLive?.();clearTimeout(liveTimer);liveOwner=key;liveRevision=-1;accountRevision=-1;livePending=false;stopLive=null;
 if(!owner||!supabase)return;
 const onRevision=revision=>{
  if(!Number.isFinite(revision)||owner!==state.user?.id||(MULTI&&workspace!==state.workspaceId))return;
  liveRevision=Math.max(liveRevision,revision);
  if(revision>Number(state.data?.revision??-1)){livePending=true;scheduleLive();banners();}
 };
 const onAccount=revision=>{
  if(!Number.isFinite(revision)||owner!==state.user?.id)return;
  accountRevision=Math.max(accountRevision,revision);
  if(revision>Number(state.personal?.revision??-1)){livePending=true;scheduleLive();banners();}
 };
 const stopWorkspace=!MULTI||workspace?subscribeWorkspace(supabase,owner,onRevision,{workspace}):null;
 const stopAccount=MULTI?subscribeAccount(supabase,owner,onAccount):null;
 stopLive=()=>{stopWorkspace?.();stopAccount?.();};
}
function settle(){scheduleLive();applyUpdate();}
let guideCalendarTarget=null;
function focusGuideCalendar(){
 if(!guideCalendarTarget)return;
 const target=guideCalendarTarget;guideCalendarTarget=null;
 if(state.user?.id!==target.owner||state.workspaceId!==target.workspace||page()!=='settings')return;
 const panel=root.querySelector('.settings-calendar');if(panel){panel.tabIndex=-1;panel.focus({preventScroll:true});panel.scrollIntoView({block:'start',behavior:'instant'});}
}
const guide=createOnboarding({
 context:()=>{
  const workspace=state.workspaceId&&state.data?.membership?.workspace_id===state.workspaceId?state.workspaces.find(w=>w.id===state.workspaceId&&!w.archived_at&&!w.ended_at):null;
  const eligible=Boolean(MULTI&&state.user&&state.personal?.profile?.user_id===state.user.id&&!state.accountError&&!loading&&!busy&&!offline()&&!callbackInProgress&&page()!=='reset'&&(!state.workspaceId||workspace));
  return {user:state.user,workspace,preferences:workspace?state.data.preferences:null,route:location.hash,eligible,auto:['home','workspaces','week','workspace-settings'].includes(page()),pendingInvitations:state.invitations.length>0||Boolean(linkToken)||page()==='invitations',hasWorkspaces:state.workspaces.some(w=>!w.archived_at&&!w.ended_at)};
 },
 savePreferences:async(values,owner,workspace)=>{
  if(state.user?.id!==owner||state.workspaceId!==workspace||state.data?.membership?.workspace_id!==workspace||offline())throw new Error('Workspace unavailable');
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(values.reminder_time)||!values.channels.every(c=>['in_app','push','email'].includes(c)))throw new Error('Invalid reminder preferences');
  const existing=state.data.preferences;
  const result=await saveRecord(supabase,'workspace_preferences',existing?values:{workspace_id:workspace,owner_id:owner,...values},existing?.id,workspace);
  if(state.user?.id===owner&&state.workspaceId===workspace){state.data.preferences={...existing,...values,id:existing?.id??result.id};}
 },
 checkPush:()=>pushStatus(supabase),
 enablePush:async(owner,workspace)=>{
  if(state.user?.id!==owner||state.workspaceId!==workspace||state.data?.membership?.workspace_id!==workspace||offline())throw new Error('Open your workspace while online to enable notifications.');
  await setPush(supabase,state,true);
  if(state.user?.id===owner&&state.workspaceId===workspace){state.pushAvailable=true;state.pushConnected=true;}
 },
 recordComplete:async owner=>{
  if(state.user?.id!==owner)return;
  const {data,error}=await supabase.auth.updateUser({data:{[GUIDE_VERSION]:'done'}});
  if(error)throw error;
  if(state.user?.id===owner&&data?.user?.id===owner)state.user=data.user;
 },
 installApp:()=>{requestInstall();},
 openCalendar:(owner,workspace)=>{if(state.user?.id!==owner||state.workspaceId!==workspace)return;guideCalendarTarget={owner,workspace};const route=workspaceRoute(workspace,'settings');if(location.hash===route)focusGuideCalendar();else location.hash=route;},
 onClose:()=>{settle();}
});
// The independent HTML overlay controls its own one-second lifetime.
const launchOverlay=document.getElementById('launch-overlay');
function syncGuideAfterLaunch(){
  if(launchOverlay?.isConnected&&document.documentElement.classList.contains('bw-intro')&&getComputedStyle(launchOverlay).visibility!=='hidden')return;
  guide.sync();
}
launchOverlay?.addEventListener('animationend',event=>{if(event.target===launchOverlay&&event.animationName==='launch-dismiss')syncGuideAfterLaunch();});

function message(text, error = false,tone=null) {
  feedback.show(text,error,tone);
}

function page() {
  if(MULTI)return parseRoute(location.hash).page;
  const [name] = location.hash.slice(1).split('/');
  return Object.hasOwn(pages, name) ? name : 'week';
}

function draw() {
  if(renderedOwner!==state.user?.id)Object.assign(state,{todoView:'all',todoSearch:'',todoActiveSearch:'',todoActiveSort:'newest',todoMenu:false,todoDetail:null,todoListAction:null,todoTools:false,todoSelecting:false,todoSelected:[],todoUndo:null});
  const sameView=renderedRoute===location.hash&&renderedOwner===state.user?.id;
  const open=sameView?captureDisclosures(root):new Set();
  const previousScroll=window.scrollY;
  const draftForms=sameView?captureDirty(dirty):[];
  const focus=sameView?captureFocus(root):null;
  feedback.detach();
  if (!supabase) {
    root.innerHTML = signIn('The private workspace hasn’t been connected yet.', false);
  } else if (!state.user) {
    if(MULTI){
      const auth=authView(page(),PUBLIC_SIGNUP);
      root.innerHTML=auth??signIn('Welcome back to your accountability space.',true,false,{recovery:true,publicSignup:PUBLIC_SIGNUP});
    }else root.innerHTML=location.hash==='#signup'?signUp():signIn();
  } else if(MULTI&&page()==='reset'){
    root.innerHTML=authView('reset',PUBLIC_SIGNUP);
  } else if(MULTI&&state.accountError){
    root.innerHTML=accountShell(state,'<section class="panel account-error"><h1>Couldn’t load your account</h1><p class="caption">Your account data is unavailable right now. Try again, or sign out and sign back in.</p><div class="actions"><button class="btn" data-action="refresh">Try again</button><button class="btn text" data-action="signout">Sign out</button></div></section>');
  } else if(MULTI&&!state.workspaceId){
    const current=page();
    root.innerHTML=accountShell(state,loading&&!state.personal?'<section class="panel connection-loading" role="status"><h1>Connecting…</h1><p>Check your internet connection. If it takes longer than five seconds, we’ll open your saved data offline.</p></section>':current==='personal'&&state.personal?todos({...state,data:state.personal}):current==='profile'?profileView({...state,allowEmailChange:PUBLIC_SIGNUP}):current==='create-workspace'?workspaceFlow(state):current==='invitations'?invitationsView(state):accountHome(state));
  } else if(MULTI&&parseRoute(location.hash).workspace!==state.workspaceId){
    root.innerHTML=accountShell(state,'<p role="status">Opening workspace…</p>');
  } else if (loading && (!state.data || loadedKey!==contextKey())) {
    root.innerHTML = shell(state,page(),loadingView(page()),weekLabel);
  } else if (!state.data) {
    root.innerHTML = MULTI ? accountShell(state,'<section class="panel account-error"><h1>Workspace unavailable</h1><p class="caption">Try opening the workspace again, or return to your account to choose another.</p><div class="actions"><button class="btn" data-action="refresh">Try again</button><a class="btn text" href="#home">Back to workspaces</a></div></section>') : shell(state, page(), '<section class="panel"><h1>Workspace setup</h1><p>Your account needs to be paired before you can open Better Weekly.</p></section>', weekLabel);
  } else {
    const current = page();
    const pending = queuedEdits(state.user.id,MULTI?state.workspaceId:undefined).length;
    const status = state.offline || pending ? '<p class="connection-state" role="status">' +
      (state.offline ? 'Offline' : 'Sync pending') + (pending ? ' · ' + pending + (pending === 1 ? ' edit queued' : ' edits queued') : '') +
      '</p>' : '';
    root.innerHTML = shell(state, current, status + pages[current](state), weekLabel);
  }
  const themeBanner=root.querySelector('.theme-year-banner');
  if(themeBanner){
    const themeKey='bw-theme-year-seen:'+String(state.data?.preferences?.theme_year??new Date().getFullYear());
    let seen=false;try{seen=sessionStorage.getItem(themeKey)==='1';}catch{}
    if(!seen&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      themeBanner.classList.add('theme-year-animate');try{sessionStorage.setItem(themeKey,'1');}catch{}
      setTimeout(()=>themeBanner.classList.remove('theme-year-animate'),5000);
    }
  }
  if(MULTI&&state.workspaceId&&parseRoute(location.hash).workspace===state.workspaceId)scopeWorkspaceLinks(root,state.workspaceId,state);
  renderedRoute=location.hash;renderedOwner=state.user?.id;
  restoreDisclosures(root,open);
  for(const id of ['todo-drawer','todo-detail-dialog']){const modal=root.querySelector('#'+id);if(modal&&!modal.open)modal.showModal();}
  dirty=restoreDirty(root,draftForms);const taskForm=root.querySelector('.task-compact-form');if(taskForm)taskForm.dataset.previousDue=taskDueLocal(taskForm.elements.due_date.value,taskForm.elements.due_time.value);updateTaskDetailSummaries(taskForm);enhanceFields(root);offlineControls(root,offline());feedback.place();banners();
  if(sameView){window.scrollTo(0,previousScroll);restoreFocus(root,focus);}
  if(updateView&&state.user?.id===updateView.owner&&location.hash===updateView.route&&!loading){restoreDisclosures(root,new Set(updateView.open));window.scrollTo(0,updateView.scroll);restoreFocus(root,updateView.focus);updateView=null;}
  if(busy)setBusy(root,true);
  syncGuideAfterLaunch();
}

function routeContext() {
  const parsed=MULTI?parseRoute(location.hash):null;
  const [screen, reference, kind] = parsed?[parsed.page,...(parsed.args??[])]:location.hash.slice(1).split('/');
  if (['week','activity','checkins','progress','quarter','wrapped'].includes(screen) && validDate(reference)) {
    state.week = ['quarter','wrapped'].includes(screen) && new Date(reference + 'T00:00:00Z').getUTCDay() !== 1
      ? lagosWeek(new Date(reference + 'T12:00:00Z')) : reference;
    if (['quarter','wrapped'].includes(screen)) state.reviewPeriod = quarterStart(reference);
  }
  state.routeKind = screen === 'checkins' && ['wednesday','friday','sunday'].includes(kind) ? kind : null;
  return screen === 'priority' && /^[0-9a-f-]{36}$/i.test(reference ?? '') ? reference : undefined;
}

async function refreshLegacy({background=false,settingsForce=false,forceOffline=false,deadline=Date.now()+CONNECTION_WAIT_MS}={}) {
  const read=work=>withinConnection(work,Math.max(1,deadline-Date.now()));
  refreshProblem=false;
  const priorityId=routeContext(), key=contextKey(), version=++requestVersion;
  connectLive();
  if(!state.user){state.connectionSlow=false;state.offline=false;loading=false;loadedKey=null;state.data=null;if(version===requestVersion)draw();return;}
  const account=state.user,week=state.week,screen=page(),period=['quarter','wrapped'].includes(screen)?(state.reviewPeriod??quarterStart(week)):undefined;
  loading=true;
  if(!background&&loadedKey!==key){draw();}
  try{
    if(forceOffline||!navigator.onLine)throw connectionTimeout();
    const rejected=queuedEdits(account.id).length?await read(signal=>flushEdits(supabase,account.id,{signal})):0;
    const data=await read(loadWeek(supabase,account.id,week,priorityId,period,MULTI?state.workspaceId:null,MULTI&&screen==='wrapped'));
    if(version!==requestVersion||state.user?.id!==account.id)return;
    // An edit may have started while the background request was in flight.
    if(background&&(busy||dirty.size||document.activeElement?.matches('input,textarea,select')||document.querySelector('dialog[open]')||root.querySelector('.profile[open],.workspace-picker[open]'))){livePending=true;return;}
    state.offline=false;state.connectionSlow=false;state.data=data;lastSyncAt=Date.now();state.lastSyncAt=lastSyncAt;try{localStorage.setItem('bw-last-sync:'+account.id,String(lastSyncAt));}catch{}
    if(['settings','checkins'].includes(screen)&&data&&(!settingsAt||settingsForce||Date.now()-settingsAt>60000)){
      const [status,calendar,email,invite]=await read(Promise.all([pushStatus(supabase).catch(()=>({available:false,connected:false})),calendarAction(supabase,'status',MULTI?{workspaceId:state.workspaceId}:{}).catch(()=>({ready:false,connected:false})),emailStatus(supabase).catch(()=>null),MULTI?Promise.resolve(null):supabase.rpc('partner_invite_status').then(x=>x.error?null:x.data).catch(()=>null)])).catch(()=>[{available:false,connected:false},{ready:false,connected:false},null,null]);
      if(version!==requestVersion||state.user?.id!==account.id)return;
      state.pushAvailable=status.available;state.pushConnected=status.connected;state.pushReason=status.reason;state.calendar=calendar;state.email=email;state.invite=invite;settingsAt=Date.now();
    }
    loadedKey=key;loadedAt=Date.now();loading=false;
    if(data){rememberWorkspace(account,week,data,MULTI?state.workspaceId:null);livePending=liveRevision>Number(data.revision??liveRevision)||(MULTI&&accountRevision>Number(state.personal?.revision??accountRevision));}
    draw();scheduleEmailCheck();if(screen==='settings')checkPushTest().catch(()=>{});
    if(rejected)message('Some edits need attention. Open Sync and recovery to retrieve them.',true);
  }catch(error){
    if(version!==requestVersion)return;
    loading=false;
    refreshProblem=true;
    const expired=error.status===401||['PGRST301','PGRST303','session_not_found'].includes(error.code);
    if(expired){
      clearAccountDrafts(account.id);clearWorkspace(account.id);dirty.clear();
      state.user=null;state.data=null;state.offline=false;loadedKey=null;settingsAt=0;connectLive();
      await supabase.auth.signOut({scope:'local'}).catch(()=>{});
      if(authStorageKey)localStorage.removeItem(authStorageKey);
      draw();message('Your session ended. Sign in again to reopen your workspace.',true);return;
    }
    if(background&&!connectionFailure(error)){livePending=true;return;}
    const slow=connectionFailure(error)||!navigator.onLine;
    const authorized=error.status!==403&&error.code!=='42501';
    refreshProblem=true;
    if(!slow&&navigator.onLine&&authorized&&state.data&&loadedKey===key&&renderedOwner===account.id&&renderedRoute===location.hash){message('Couldn’t refresh. Your current view and unsaved changes are still here. Try again.',true);return;}
    state.data=authorized?(cachedWorkspace(account.id,week,priorityId,MULTI?state.workspaceId:null)??(loadedKey===key?state.data:null)):null;
    if(state.data){loadedKey=key;state.offline=true;state.connectionSlow=slow&&navigator.onLine;livePending=false;draw();return;}
    state.offline=slow;state.connectionSlow=slow&&navigator.onLine;root.innerHTML=shell(state,page(),'<section class="panel"><h1>Couldn’t load this week</h1><p>Connect to the internet to load a week you haven’t opened before.</p><button data-action="refresh" class="btn">Try again</button></section>',weekLabel);
  }finally{
    if(version===requestVersion){loading=false;banners();applyUpdate();}
  }
}

function resetContext(){state.data=null;loadedKey=null;settingsAt=0;state.scope='own';state.weekScope='own';state.goalScope='own';state.reviewPeriod=null;state.routeKind=null;state.week=lagosWeek();state.invite=null;state.calendar=null;state.email=null;state.pushAvailable=false;state.pushConnected=false;state.pushTest=null;state.calendarQueued=false;calendarRequestedAt=null;clearTimeout(calendarPoll);connectLive();}
async function refresh(options={}){
 const deadline=Date.now()+CONNECTION_WAIT_MS,read=work=>withinConnection(work,Math.max(1,deadline-Date.now()));
 if(!MULTI)return refreshLegacy(options);
 if(!state.user){state.accountError=false;state.connectionSlow=false;recoveryOwner=null;state.workspaceId=null;state.workspaces=[];state.personal=null;state.inviteReceipt=null;state.invitations=[];state.outgoing=[];return refreshLegacy(options);}
 if(['signin','signup','recover','verify-resend'].includes(page())||!location.hash)history.replaceState(null,'',linkToken?'#invitations':'#home');
 state.accountError=false;refreshProblem=false;
 const version=++requestVersion,account=state.user,hash=location.hash;
 if(options.background)loading=true;
 if(recoveryOwner===account.id&&page()!=='reset')history.replaceState(null,'','#reset');
 if(page()==='reset'){if(recoveryOwner===account.id){loading=false;draw();return;}history.replaceState(null,'','#home');return refresh(options);}
 // Directory data is private and scoped to the current authenticated account.
 if(!options.background){loading=true;if(renderedRoute!==location.hash||renderedOwner!==account.id||!state.data)draw();}
 try{
  let useCache=!navigator.onLine||Boolean(options.cached&&state.offline),network=null;
  if(!useCache){try{network=await read(Promise.all([accountabilityAction(supabase,'list-v3',linkToken?{linkToken}:{}),loadPersonal(supabase)]));}catch(error){if(!connectionFailure(error))throw error;useCache=true;}}
  if(version!==requestVersion||state.user?.id!==account.id||location.hash!==hash)return;
  if(!useCache){
   const [directory,personal]=network;
   if(version!==requestVersion||state.user?.id!==account.id||location.hash!==hash)return;
   if(personal?.profile?.user_id!==account.id)throw Object.assign(new Error('Account unavailable'),{code:'42501'});
   state.workspaces=directory.workspaces??[];state.personal=personal;state.offline=false;state.connectionSlow=false;
   state.invitations=directory.invitations??[];state.outgoing=directory.outgoing??[];
   if(state.inviteReceipt&&!state.outgoing.some(i=>i.id===state.inviteReceipt.inviteId&&i.status==='pending'))state.inviteReceipt=null;
   if(linkToken&&!directory.link_found){clearLink();state.linkInvalid=true;}
   rememberPersonal(account.id,personal);
   try{localStorage.setItem('better-weekly-directory:'+account.id,JSON.stringify(state.workspaces));}catch{}
   adoptLegacyEdits(account.id,state.workspaces.filter(w=>!w.ended_at).map(w=>w.id));
   purgeInaccessibleWorkspaces(account.id,state.workspaces.filter(w=>!w.ended_at&&!w.archived_at).map(w=>w.id),state.workspaces.filter(w=>w.ended_at).map(w=>w.id));
   for(const w of state.workspaces)if(w.ended_at)clearScopedDrafts(account.id,w.id);
   if(queuedEdits(account.id).length){try{await read(signal=>flushEdits(supabase,account.id,{signal}));if(version!==requestVersion||state.user?.id!==account.id||location.hash!==hash)return;state.personal=await read(loadPersonal(supabase));rememberPersonal(account.id,state.personal);}catch(error){if(!connectionFailure(error))throw error;state.offline=true;state.connectionSlow=true;state.personal=cachedPersonal(account.id)??state.personal;}}
  }else{
   state.offline=true;state.connectionSlow=navigator.onLine;
   state.personal=cachedPersonal(account.id);
   if(!state.personal){state.accountError=true;state.workspaceId=null;state.data=null;state.workspaces=[];loading=false;refreshProblem=true;draw();message('Check your internet connection and retry. No account data has been saved on this device yet.',true);return;}state.invitations=[];state.outgoing=[];state.inviteReceipt=null;
   try{state.workspaces=JSON.parse(localStorage.getItem('better-weekly-directory:'+account.id)??'[]');}catch{state.workspaces=[];}
  }
  if(version!==requestVersion||state.user?.id!==account.id||location.hash!==hash)return;
  if(options.background&&(busy||dirty.size||document.activeElement?.matches('input,textarea,select')||document.querySelector('dialog[open]')||root.querySelector('.profile[open],.workspace-picker[open]'))){loading=false;livePending=true;banners();return;}
  const target=resolveRoute(location.hash,state.workspaces,{autoOpen:options.autoOpen===true});
  if(target.canonical)history.replaceState(null,'',target.canonical);
  else if(target.denied||target.choose||target.invalid){const old=parseRoute(location.hash).workspace;if(target.denied&&old)clearScopedWorkspace(account.id,old);history.replaceState(null,'','#home');}
  const chosen=target.workspace??null;
  if(chosen!==state.workspaceId){state.workspaceId=chosen;resetContext();}
  if(!chosen){if(page()==='profile'&&!offline()){const deletion=await read(accountabilityAction(supabase,'deletion',{operation:'status'})).catch(error=>{if(connectionFailure(error))return null;throw error;});if(version!==requestVersion||state.user?.id!==account.id)return;state.deletion=deletion;}state.data=state.personal;loading=false;if(!state.offline){state.lastSyncAt=Date.now();try{localStorage.setItem('bw-last-sync:'+account.id,String(state.lastSyncAt));}catch{}}else{try{state.lastSyncAt=Number(localStorage.getItem('bw-last-sync:'+account.id))||null;}catch{}}livePending=accountRevision>Number(state.personal?.revision??accountRevision);connectLive();draw();if(target.denied)message('This workspace is unavailable.',true);return;}
  loading=false;return refreshLegacy({...options,forceOffline:state.offline,deadline});
 }catch(error){
  if(version!==requestVersion||state.user?.id!==account.id)return;
  loading=false;
  if(options.background&&error.code!=='42501'&&error.status!==401&&error.status!==403){livePending=true;banners();return;}
  if(error.code==='42501'||error.status===401||error.status===403){refreshProblem=true;state.workspaceId=null;state.data=null;state.personal=null;state.workspaces=[];state.accountError=true;clearWorkspace(account.id);history.replaceState(null,'','#home');draw();message('Your account could not be authorized. Sign in again.',true);return;}
  if(state.data&&renderedOwner===account.id&&renderedRoute===location.hash){refreshProblem=true;loading=false;message('Couldn’t refresh. Your current view and unsaved changes are still here. Try again.',true);return;}
  // Online authorization failures never reveal cached workspace content.
  refreshProblem=true;state.workspaceId=null;state.data=null;state.personal=null;state.workspaces=[];state.accountError=true;history.replaceState(null,'','#home');draw();message('Couldn’t load your account. Try refreshing.',true);
 }
}
const scopedHash=route=>MULTI&&state.workspaceId?workspaceRoute(state.workspaceId,route):'#'+route;
const saveScoped=(client,table,values,id)=>saveRecord(client,table,values,id,MULTI?state.workspaceId:null);
const actScoped=(client,action,payload={})=>workspaceAction(client,action,payload,MULTI?state.workspaceId:null);

async function saveOrQueue(action,table,values,id) {
  if (state.offline || !navigator.onLine) {
    const edit = queueEdit(state.user.id,action,id,values,MULTI?state.workspaceId:null);
    state.offline = true;
    state.data = projectEdits(state.data,[edit]);
    return;
  }
  await saveScoped(supabase,table,values,id);
}

// Queue first: the same receipt and record ID are reused if a connection drops
// after the server receives an edit. The visible task list updates immediately.
async function applyTaskChanges(changes,{notice='Task updated.',undo=null,close=false}={}){
 const owner=state.user?.id;if(!owner||!state.data?.todos)return;
 const edits=changes.map(change=>queueEdit(owner,change.action??'todo-edit',change.id,change.values));
 state.data=projectEdits(state.data,edits);
 if(MULTI&&!state.workspaceId)state.personal=state.data;
 if(undo)state.todoUndo={owner,label:notice,changes:undo};
 if(close){state.todoDetail=null;state.todoMenu=false;}
 draw();
 if(offline()){message('Saved on this device. It will sync after reconnecting.');return;}
 try{
  const rejected=await withinConnection(signal=>flushEdits(supabase,owner,{signal}));
  if(state.user?.id!==owner)return;
  if(!rejected){if(MULTI&&!state.workspaceId)rememberPersonal(owner,state.data);else rememberWorkspace(state.user,state.week,state.data,MULTI?state.workspaceId:null);}
  else state.todoUndo=null;
  await refresh();
  if(state.user?.id!==owner||state.accountError)return;
  if(rejected)message('Some task edits need attention. Open Sync and recovery to retrieve them.',true);
  else if(state.offline)message('Connection interrupted. Your task changes are saved locally.');
  else if(!refreshProblem)message(notice);
 }catch(error){
  if(state.user?.id!==owner)return;
  if(connectionFailure(error)){state.offline=true;state.connectionSlow=navigator.onLine;draw();message('Connection interrupted. Your changes are queued for sync.');}
  else message('Your task changes are saved on this device, but could not sync. Retry when connected.',true);
 }
}
function updateTaskRows(){
 const host=root.querySelector('#todo-open');if(!host||!state.data?.todos)return;
 host.innerHTML=todoOpen(state);
 const count=root.querySelector('#todo-count');if(count){const n=taskRows(state).length;count.textContent=n+(n===1?' task':' tasks');}
 offlineControls(root,offline());
}
function setTaskView(view){
 state.todoView=view;state.todoMenu=false;state.todoListAction=null;state.todoSelecting=false;state.todoSelected=[];
 state.todoSearch='';state.todoActiveSearch='';draw();root.querySelector('#todo-view-title')?.focus();
}
async function closeTaskModal(which){
 const modal=root.querySelector(which==='detail'?'#todo-detail-dialog':'#todo-drawer');
 if(!modal)return true;
 const unsaved=[...dirty].filter(f=>modal.contains(f));
 if(unsaved.length&&!await confirmAction({title:'Discard unsaved changes?',description:'Your saved tasks and lists will not change.',label:'Discard changes',danger:false}))return false;
 for(const form of unsaved)dirty.delete(form);
 if(which==='detail')state.todoDetail=null;else{state.todoMenu=false;state.todoListAction=null;}
 draw();return true;
}
async function manageTaskList(action,old,name){
 const {data,error}=await supabase.rpc('manage_personal_todo_list',{p_action:action,p_old:old||null,p_name:name||null});
 if(error||!data)throw error??new Error('List unavailable');
}
async function reorderTask(source,target){
 const items=visibleTasks(state.data.todos,'all','','manual');
 const changes=moveTaskOrder(items,source,target).filter(x=>items.find(t=>t.id===x.id)?.sort_order!==x.sort_order);
 if(!changes.length)return;
 await applyTaskChanges(changes.map(({id,sort_order})=>({id,values:{sort_order}})),{notice:'Task order updated.'});
}

async function route(event){
  if(MULTI){
    if(event?.oldURL&&(busy||dirty.size)&&new URL(event.oldURL).hash!==location.hash){
      if(busy||!await confirmAction({title:'Leave this screen?',description:'Unsaved form changes may be lost. Saved check-in drafts and queued offline edits are retained.',label:'Leave screen',danger:false})){history.replaceState(null,'',new URL(event.oldURL).hash);return;}
    }
    if(event?.oldURL&&renderedRoute===new URL(event.oldURL).hash)viewPositions.set(renderedOwner+':'+renderedRoute,window.scrollY);
    message('');dirty.clear();clearTimeout(emailPoll);clearTimeout(pushPoll);clearTimeout(calendarPoll);if(event?.oldURL&&parseRoute(new URL(event.oldURL).hash).page==='progress')state.lastReviewWeek=state.week;captureInviteLink();const destination=parseRoute(location.hash);const previous=event?.oldURL?parseRoute(new URL(event.oldURL).hash):null;if(destination.page!==previous?.page||destination.workspace!==previous?.workspace){state.inviteReceipt=null;state.todoMenu=false;state.todoDetail=null;state.todoListAction=null;state.todoSelecting=false;state.todoSelected=[];}
    await refresh({cached:state.offline});root.querySelector('main')?.focus({preventScroll:true});const back=previous?.page==='priority'&&['week','progress'].includes(destination.page)&&state.workspaceId;window.scrollTo(0,back?(viewPositions.get(state.user?.id+':'+location.hash)??viewPositions.get(state.user?.id+':'+workspaceRoute(state.workspaceId,destination.page))??0):0);focusGuideCalendar();settle();return;
  }
  message('');dirty.clear();
  const oldWeek=state.week;
  if(event?.oldURL&&new URL(event.oldURL).hash.startsWith('#progress'))state.lastReviewWeek=oldWeek;
  routeContext();
  const key=contextKey();
  if(state.user&&(!state.data||loadedKey!==key||livePending||(!state.offline&&Date.now()-loadedAt>60000)||loading||(!state.offline&&page()==='activity')||(page()==='settings'&&(!settingsAt||Date.now()-settingsAt>60000))))await refresh();
  else draw();
  root.querySelector('main')?.focus({preventScroll:true});
  if(event?.oldURL&&new URL(event.oldURL).hash!==location.hash)window.scrollTo(0,0);
  settle();
}

function nextSlot() {
  const slots = state.data.priorities.filter(item =>
    item.week_start === state.week && item.owner_id === state.user.id && item.slot != null).map(item => item.slot);
  return [1, 2, 3].find(slot => !slots.includes(slot));
}

async function confirmReplacement(workspaceId){
 const current=state.outgoing.find(i=>i.workspace_id===workspaceId&&i.status==='pending');
 if(!current&&!state.workspaces.find(w=>w.id===workspaceId)?.invite_pending)return true;
 return confirmAction({title:'Replace pending invitation?',description:'The current invitation will stop working. Only the new invitation can be accepted.',label:'Replace invitation',danger:false});
}
async function handleForm(form,fields=new FormData(form)) {
  const mode = form.dataset.form;
  const field = (name) => String(fields.get(name) ?? '').trim();

  if(MULTI&&['public-signup','recover','reset-password','verify-resend'].includes(mode)){
    if(mode==='public-signup'){
      if(!PUBLIC_SIGNUP)throw new Error('Registration is not enabled yet.');
      const {error}=await supabase.auth.signUp({email:field('email'),password:String(fields.get('password')),options:{data:{display_name:field('name')},emailRedirectTo:new URL('/',location.origin).href}});
      if(error)throw error;dirty.delete(form);form.reset();message('Check your email to verify your account.');return;
    }
    if(mode==='verify-resend'){
      const {error}=await supabase.auth.resend({type:'signup',email:field('email'),options:{emailRedirectTo:new URL('/',location.origin).href}});
      if(error?.status===429)throw new Error('Too many requests. Try again later.');
      if(error&&error.status>=500)throw error;
      form.reset();message('If verification is still needed, an email will be sent. Check your inbox and spam folder.');return;
    }
    if(mode==='recover'){
      const {error}=await supabase.auth.resetPasswordForEmail(field('email'),{redirectTo:new URL('/',location.origin).href});
      if(error)throw error;dirty.delete(form);form.reset();message('If the address is registered, a recovery link will be sent.');return;
    }
    if(!state.user||recoveryOwner!==state.user.id)throw new Error('Open a valid password recovery link first.');
    const {error}=await supabase.auth.updateUser({password:String(fields.get('password'))});if(error)throw error;
    dirty.delete(form);form.reset();recoveryOwner=null;history.replaceState(null,'','#home');await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Password updated.');return;
  }
  if (mode === 'signin' || mode === 'signup') {
    if(MULTI&&mode==='signup')throw new Error('Use verified account registration when it is enabled.');
    const credentials = { email: field('email'), password: String(fields.get('password')) };
    if (mode === 'signup') {
      await redeemInvite(supabase, { ...credentials, name: field('name'), code: field('code') });
    }
    const { data, error } = await supabase.auth.signInWithPassword(credentials);
    if (error) {
      if (mode === 'signup') {
        location.hash = '#week';
        setTimeout(() => message('Your account is ready. Sign in with the password you just chose.'), 0);
        return;
      }
      throw error;
    }
    state.user = data.user;
    if(MULTI)history.replaceState(null,'',linkToken||page()==='invitations'?'#invitations':'#home');
    dirty.clear();await refresh({autoOpen:true});
    if (!MULTI&&mode === 'signup') location.hash = '#week';
    if(!refreshProblem&&!state.accountError)message('');
    return;
  }

  if ((state.offline || !navigator.onLine) && !['priority-edit','todo-add','todo-edit'].includes(mode)) {
    throw new Error('Reconnect to make this change.');
  }
  if(MULTI&&['account-password','account-email','account-deletion'].includes(mode)){
    const owner=state.user?.id;
    if(mode==='account-password'&&fields.get('password')!==fields.get('confirm_password'))throw new Error('New passwords do not match.');
    const verified=await supabase.auth.signInWithPassword({email:state.user.email,password:String(fields.get('current_password'))});
    if(verified.error||verified.data.user?.id!==owner)throw new Error('Current password could not be verified.');
    if(mode==='account-deletion'){
      const operation=field('operation');
      if(operation==='request'&&field('confirmation')!=='DELETE')throw new Error('Type DELETE to confirm.');
      await accountabilityAction(supabase,'deletion',{operation,confirmation:field('confirmation')});
      dirty.delete(form);await refresh();if(!refreshProblem&&state.user&&!state.accountError)message(operation==='request'?'Deletion request recorded. Your account remains active until the request is processed.':'Deletion request cancelled.');return;
    }
    if(mode==='account-email'&&!PUBLIC_SIGNUP)throw new Error('Email changes are not enabled yet.');
    const {error}=await supabase.auth.updateUser(mode==='account-email'?{email:field('email')}:{password:String(fields.get('password'))});if(error)throw error;
    dirty.delete(form);await refresh();if(!refreshProblem&&state.user&&!state.accountError)message(mode==='account-email'?'Check your email to confirm the address change.':'Password updated.');return;
  }
  if(MULTI&&['workspace-create','invite-email-v3','profile-name','workspace-rename'].includes(mode)){
    if(mode==='workspace-rename'){
      await accountabilityAction(supabase,'manage',{workspaceId:field('workspace'),operation:'rename',label:field('label')});
      dirty.delete(form);await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Workspace renamed.');return;
    }
    if(mode==='profile-name'){
      const {error}=await supabase.from('account_profiles').update({display_name:field('name')}).eq('user_id',state.user.id);if(error)throw error;
      dirty.delete(form);await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Profile saved.');return;
    }
    if(mode==='workspace-create'){
      const result=await accountabilityAction(supabase,'create-v3',{label:field('label')});
      state.inviteReceipt=null;history.replaceState(null,'',workspaceRoute(result.workspace_id,'workspace-settings'));
      dirty.delete(form);await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Workspace created. You can invite a partner whenever you’re ready.');return;
    }
    const workspaceId=field('workspace');
    if(!await confirmReplacement(workspaceId))return;
    const result=await accountabilityAction(supabase,'invite-email-v3',{workspaceId,email:field('email')});
    state.inviteReceipt=null;dirty.delete(form);await refresh();
    if(refreshProblem||!state.user||state.accountError)return;
    message(result.email_delivery==='accepted'?'Invitation sent. They can accept after verifying their email.':'Invitation created. Email delivery was not confirmed; they can still accept from Invitations after signing in.',result.email_delivery!=='accepted');return;
  }
  if(mode==='todo-add'){
    const values={...quickTask(field('title'))};
    if(state.todoView?.startsWith('list:'))values.list_name=state.todoView.slice(5);
    if(state.todoView==='today')values.my_day=taskToday();
    if(state.todoView==='important')values.priority='high';
    if(state.todoView==='upcoming'&&!values.due_date)values.due_date=taskDateOffset(taskToday(),1);
    if(state.todoView==='overdue'&&(!values.due_date||values.due_date>=taskToday()))state.todoView='all';
    dirty.delete(form);form.reset();await applyTaskChanges([{action:'todo-add',values}],{notice:'To-do added.'});
    root.querySelector('#new-todo')?.focus({preventScroll:true});return;
  }
  if(mode==='todo-edit'){
    const item=state.data.todos.find(t=>t.id===field('id')&&!t.deleted_at);if(!item)throw new Error('Task unavailable');
    const values=taskFields(fields,item);
    dirty.delete(form);state.todoDetail=null;await applyTaskChanges([{id:item.id,values}],{notice:'Task saved.'});return;
  }
  if(mode==='todo-list'){
    const action=field('operation'),name=field('name'),old=field('old');
    if(!['create','rename'].includes(action)||!name||name.length>60)throw new Error('Enter a valid list name.');
    await manageTaskList(action,old,name);
    dirty.delete(form);state.todoListAction=null;state.todoMenu=false;state.todoView='list:'+name;state.todoSearch='';state.todoActiveSearch='';await refresh();if(!refreshProblem)message(action==='create'?'List created.':'List renamed.');return;
  }
  const shared = { ...(MULTI&&!state.workspaceId?{}:{workspace_id:state.data.membership.workspace_id}), owner_id: state.user.id };
  switch (mode) {
    case 'workspace-action': {
      const payload = Object.fromEntries([...fields].filter(([key,value]) => key !== 'action' && String(value).trim()));
      await actScoped(supabase,field('action'),payload);
      break;
    }
    case 'priority-edit':
      await saveOrQueue('priority','weekly_priorities',{
        title:field('title'),monthly_goal_id:field('monthly'),status:field('status'),blocker:field('blocker'),
      },field('id'));
      break;
    case 'habit': {
      const existing = state.data.habits.find(item => item.owner_id === state.user.id);
      const values = {title:field('title')};
      await saveScoped(supabase,'weekly_habits',existing ? values : {
        ...shared,...values,week_start:state.week,
      },existing?.id);
      break;
    }
    case 'goal-decision':
      await commitGoalDecision(supabase,{goal:field('goal'),quarter:quarterStart(state.week),
        revised_title:field('title'),reason:field('note')});
      break;
    case 'quarter-review': {
      const period = state.reviewPeriod ?? quarterStart(state.week);
      const existing = state.data.reviews.find(item => item.owner_id === state.user.id && item.period === period);
      const values = {progress:field('progress'),lessons:field('lessons')};
      await saveScoped(supabase,'quarter_reviews',existing ? values : {...shared,...values,period},existing?.id);
      break;
    }
    case 'schedule': {
      const existing = state.data.schedule.find(item => item.kind === field('kind'));
      const values = {scheduled_for:field('date')};
      await saveScoped(supabase,'schedule_overrides',existing ? values : {
        ...shared,...values,kind:field('kind'),week_start:state.week,
      },existing?.id);
      break;
    }
    case 'calendar-preferences': {
      await calendarAction(supabase,'preferences',{...(MULTI?{workspaceId:state.workspaceId}:{}),eventTypes:fields.getAll('event_types'),reminderMinutes:Number(field('reminder_minutes'))});
      break;
    }
    case 'event-preferences':
    case 'preferences': {
      const existing = state.data.preferences;
      const values = mode === 'event-preferences' ? {event_reminders:{...existing?.event_reminders,
        [field('kind')]:{time:field('reminder_time'),channels:fields.getAll('channels')},
      }} : {reminder_time:field('reminder_time'),channels:fields.getAll('channels'),
        whatsapp:field('whatsapp').replace(/[+ ()-]/g,'')};
      await saveScoped(supabase,'workspace_preferences',existing ? values : {...shared,...values},existing?.id);
      break;
    }
    case 'annual':
      await saveScoped(supabase,'annual_goals',{...shared,title:field('title'),year:Number(field('year')),category_id:field('category_id')||null,is_shared:fields.get('is_shared')==='true'});
      break;
    case 'monthly': {
      const parent=state.data.annual.find(g=>g.id===field('annual')&&g.owner_id===state.user.id);
      await saveScoped(supabase,'monthly_goals',{...shared,title:field('title'),annual_goal_id:field('annual'),month:field('month')+'-01',category_id:field('category_id')||parent?.category_id||null,is_shared:fields.get('is_shared')==='true'});
      break;
    }
    case 'category':
      await saveScoped(supabase,'goal_categories',{...shared,name:field('name').trim(),colour:field('colour')||'purple'});
      break;
    case 'category-edit':
      await saveScoped(supabase,'goal_categories',{name:field('name').trim(),colour:field('colour')||'purple'},field('id'));
      break;
    case 'goal-update': {
      const kind=field('kind'),table=kind==='annual'?'annual_goals':kind==='monthly'?'monthly_goals':null;
      const goal=(kind==='annual'?state.data.annual:state.data.monthly).find(g=>g.id===field('id')&&g.owner_id===state.user.id);
      if(!table||!goal)throw new Error('Goal not found.');
      const status=field('status'),progress=status==='completed'?100:Number(field('progress'));
      await saveScoped(supabase,table,{progress,status,category_id:field('category_id')||null,is_shared:fields.get('is_shared')==='true'},goal.id);
      break;
    }
    case 'theme': {
      const year=Number(field('year'));
      if(!Number.isInteger(year)||year<2000||year>2200)throw new Error('Choose a valid year.');
      const values={theme_of_year:field('phrase'),theme_year:year};
      const query=state.data.preferences
        ?supabase.from('workspace_preferences').update(values).eq('workspace_id',state.data.membership.workspace_id).eq('owner_id',state.user.id)
        :supabase.from('workspace_preferences').insert({workspace_id:state.data.membership.workspace_id,owner_id:state.user.id,...values});
      const {error}=await query;
      if(error)throw error;
      break;
    }
    case 'goal-reflection': {
      const kind=field('kind'),goal=(kind==='annual'?state.data.annual:state.data.monthly).find(g=>g.id===field('goal_id'));
      if(!goal)throw new Error('Goal not found.');
      await saveScoped(supabase,'goal_reflections',{workspace_id:state.data.membership.workspace_id,goal_owner_id:goal.owner_id,author_id:state.user.id,annual_goal_id:kind==='annual'?goal.id:null,monthly_goal_id:kind==='monthly'?goal.id:null,body:field('body').trim()});
      break;
    }
    case 'priority': {
      const slot = nextSlot();
      if (!slot) throw new Error('Your three priority slots are full for this week.');
      await saveScoped(supabase, 'weekly_priorities', {
        ...shared, title: field('title'), monthly_goal_id: field('monthly'), week_start: state.week, slot,
      });
      break;
    }
    case 'checkin': {
      const values = { body: field('body'), shared: true, priority_id: field('priority_id') || null,
        tracking_status:field('tracking_status') || 'on_track',help_needed:field('help_needed') };
      const existing = state.data.checkins.find(item => item.owner_id === state.user.id && item.kind === field('kind'));
      await saveScoped(supabase, 'checkins', existing ? values : {
        ...shared, ...values, week_start: state.week, kind: field('kind'),
      }, existing?.id);
      clearCheckinDraft(state, field('kind'));
      break;
    }
    case 'response':
      await saveScoped(supabase, 'checkin_responses', {
        workspace_id: shared.workspace_id, author_id: state.user.id, checkin_id: field('checkin'), body: field('body'),
      });
      break;
  }
  dirty.delete(form);
  if (state.offline && ['priority-edit','todo-add','todo-edit'].includes(mode)) {
    if(MULTI&&!state.workspaceId)state.personal=state.data;
    draw();
    message('Saved on this device. It will sync after reconnecting.');
  } else {
    await refresh({settingsForce:mode==='calendar-preferences'});
    if(refreshProblem||!state.user||state.accountError)return;
    const success={response:'Response sent to your partner.', 'todo-remove':'To-do removed.', 'todo-add':'To-do added.', 'todo-edit':'To-do updated.', annual:'Annual goal added.',monthly:'Monthly goal added.',category:'Category created.','category-edit':'Category updated.','goal-update':'Goal progress updated.','goal-reflection':'Comment posted.',theme:'Theme of the Year saved.',priority:'Priority added.','priority-edit':'Priority updated.',checkin:'Check-in published to both partners.','quarter-review':'Reflection published to both partners.',preferences:'Reminder preferences saved.','event-preferences':'Check-in schedule saved.','calendar-preferences':'Calendar preferences saved. Sync will apply the changes.',schedule:'Check-in date updated.',habit:'Habit saved.','goal-decision':'Annual goal updated.'};
    message(mode==='workspace-action'&&field('action')==='nudge'?'Note sent to your partner.':success[mode]??'Changes saved.');
  }
  if (mode === 'todo-add') root.querySelector('#new-todo')?.focus({ preventScroll: true });
}

root.addEventListener('submit', async event => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  if (busy) return;
  for (const input of form.querySelectorAll('input[required]:not([type]),textarea[required]')) {
    if (!input.value.trim()) {
      input.setCustomValidity('Enter a value before saving.');
      input.reportValidity();
      return;
    }
  }
  if(form.dataset.form==='todo-edit'){
    const f=form.elements,existing=state.data.todos.find(t=>t.id===f.id.value);
    const invalid=(field,reason)=>{const editor=field.closest('details');if(editor)editor.open=true;field.setCustomValidity(reason);field.reportValidity();field.focus();};
    if(f.due_time.value&&!f.due_date.value){invalid(f.due_date,'Choose a due date for this time.');return;}
    if(f.repeat_rule.value!=='none'&&!f.due_date.value){invalid(f.due_date,'Choose a due date before setting a repeat schedule.');return;}
    if(f.repeat_rule.value==='custom'&&!new FormData(form).getAll('repeat_days').length){const day=form.querySelector('.task-day input');invalid(day,'Choose at least one repeat day.');return;}
    if(f.reminder_at.value&&f.reminder_at.value!==taskReminderLocal(existing?.reminder_at)&&Date.parse(f.reminder_at.value+':00+01:00')<=Date.now()){invalid(f.reminder_at,'Choose a reminder time in the future.');return;}
  }
  const fields=new FormData(form);
  if(form.dataset.form==='account-password'&&fields.get('password')!==fields.get('confirm_password')){const input=form.elements.confirm_password;input.setCustomValidity('New passwords do not match.');input.reportValidity();return;}
  const button = event.submitter??form.querySelector('button[type="submit"]')??[...form.elements].find(el=>el.type==='submit');
  if(!button)return;
  feedback.begin(form);
  const originalLabel=button.textContent;
  beginBusy();button.disabled = true;button.textContent=form.dataset.form==='signin'?'Signing in…':['signup','public-signup'].includes(form.dataset.form)?'Creating account…':'Saving…';form.setAttribute('aria-busy','true');
  try {
    const mode=form.dataset.form,action=fields.get('action');
    if(mode==='todo-remove'&&!await confirmAction({title:'Remove this to-do?',description:'This permanently removes the item from your list and history.',label:'Remove to-do'}))return;
    if(mode==='workspace-action'&&action==='drop'&&!await confirmAction({title:'Drop this priority?',description:'It will be removed from active priorities and recorded in your review history.',label:'Drop priority'}))return;
    await handleForm(form,fields);
  } catch (error) {
    const mode=form.dataset.form;
    const context=['signin','signup','public-signup','recover','reset-password','verify-resend','account-password','account-email','account-deletion','calendar-preferences','priority-edit','todo-add','todo-edit'].includes(mode)?mode:'save';
    message(userError(error,context,navigator.onLine),true);
  } finally {
    button.textContent=originalLabel;form.removeAttribute('aria-busy');endBusy();
  }
});

root.addEventListener('click', event => {
  const summary=event.target.closest('.goal-editor > summary');
  if(!summary)return;
  const current=summary.closest('details.goal-editor');
  if(current&&!current.open){
    for(const other of root.querySelectorAll('.goal-editor[open]'))if(other!==current)other.open=false;
  }
});

root.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || busy) return;
  const { action, id, value } = button.dataset;
  if(action==='goal-editor-minimise'){
    const editor=button.closest('details.goal-manage,details.goal-reflection');
    if(editor){editor.open=false;editor.querySelector(':scope > summary')?.focus({preventScroll:true});}
    return;
  }
  if(action==='category-delete'){
    const cat=state.data.categories?.find(g=>g.id===id&&g.owner_id===state.user.id);if(!cat)return;
    if(!await confirmAction({title:'Delete this category?',description:'Goals using it become uncategorised. The goals remain.',label:'Delete category',danger:true}))return;
    beginBusy();try{const {error}=await supabase.from('goal_categories').delete().eq('id',id).eq('owner_id',state.user.id).eq('workspace_id',state.workspaceId);if(error)throw error;await refresh();message('Category deleted.');}catch(error){message(friendlyError(error),true);}finally{endBusy();}return;
  }
  if (action === 'goal-delete') {
    const kind = button.dataset.kind;
    const table = kind === 'annual' ? 'annual_goals' : kind === 'monthly' ? 'monthly_goals' : null;
    const record = kind === 'annual' ? state.data.annual.find(item => item.id === id && item.owner_id === state.user.id) :
      kind === 'monthly' ? state.data.monthly.find(item => item.id === id && item.owner_id === state.user.id) : null;
    if (!table || !record) return;
    const hasChildren = kind === 'annual' ? state.data.monthly.some(item => item.annual_goal_id === id) :
      state.data.priorities.some(item => item.monthly_goal_id === id);
    if (hasChildren) {
      message(kind === 'annual' ? 'Delete its monthly goals first.' : 'Delete its linked weekly priorities first.', true);
      return;
    }
    const label = kind === 'annual' ? 'annual goal' : 'monthly goal';
    if (!await confirmAction({title:'Delete this ' + label + '?',description:'“' + record.title + '” will be permanently deleted. This cannot be undone.',label:'Delete goal',danger:true})) return;
    beginBusy();
    try {
      const {error} = await supabase.from(table).delete().eq('id',id).eq('owner_id',state.user.id).eq('workspace_id',state.workspaceId);
      if (error) throw error;
      await refresh();
      message('Goal deleted.');
    } catch (error) {
      message(friendlyError(error),true);
    } finally {
      endBusy();
    }
    return;
  }
  if(action==='todo-menu'){state.todoMenu=true;state.todoDetail=null;state.todoListAction=null;draw();return;}
  if(action==='todo-close-menu'){await closeTaskModal('menu');return;}
  if(action==='todo-close-detail'){await closeTaskModal('detail');return;}
  if(action==='todo-view'){if(await closeTaskModal('menu'))setTaskView(value);return;}
  if(action==='todo-detail'){state.todoDetail=id;state.todoMenu=false;draw();return;}
  if(action==='todo-tools'){state.todoTools=!state.todoTools;if(!state.todoTools){state.todoSearch='';state.todoActiveSearch='';}draw();if(state.todoTools)root.querySelector('#todo-search,#todo-active-search')?.focus();return;}
  if(action==='todo-list-action'){state.todoListAction=value||null;for(const f of [...dirty])if(f.dataset.form==='todo-list')dirty.delete(f);draw();return;}
  if(action==='todo-select-mode'){state.todoSelecting=!state.todoSelecting;state.todoSelected=[];draw();return;}
  if(action==='todo-select-all'){state.todoSelected=taskRows(state).map(t=>t.id);draw();return;}
  if(action==='todo-dismiss-undo'){state.todoUndo=null;draw();return;}
  if(['todo-pick-date','todo-reminder-due','todo-reminder-clear'].includes(action)){
   const form=root.querySelector('#todo-edit-form');if(!form)return;
   const f=form.elements;
   if(action==='todo-pick-date'){
    f.due_date.value=value==='clear'?'':value==='today'?taskToday():taskDateOffset(taskToday(),1);
    syncTaskDue(form,{clearDate:value==='clear'});
   }else if(action==='todo-reminder-clear')f.reminder_at.value='';
   else if(canRemindAtDue(f.due_date.value,f.due_time.value))f.reminder_at.value=taskDueLocal(f.due_date.value,f.due_time.value);
   else return;
   for(const field of [f.due_date,f.due_time,f.reminder_at])field.setCustomValidity('');
   updateTaskDetailSummaries(form);dirty.add(form);return;
  }
  if(action==='todo-step-add'){
   const holder=root.querySelector('#todo-steps'),form=holder?.closest('form');if(!holder||holder.children.length>=50)return;
   const index=Math.max(-1,...Array.from(holder.children).map(el=>Number(el.dataset.stepRow)))+1;
   holder.insertAdjacentHTML('beforeend',stepEditorRow({},index));dirty.add(form);holder.lastElementChild?.querySelector('input:not([type=checkbox])')?.focus();return;
  }
  if(action==='todo-step-remove'){const row=button.closest('[data-step-row]'),form=row?.closest('form');if(row){row.remove();updateTaskDetailSummaries(form);dirty.add(form);}return;}
  if(action==='welcome-guide'){for(const menu of root.querySelectorAll('.profile[open],.workspace-picker[open]'))menu.open=false;guide.start();return;}
  const scope = {scope:'scope','week-scope':'weekScope','goal-scope':'goalScope'}[action];
  if (scope) {
    state[scope] = value;
    draw();
    root.querySelector('[data-action="' + action + '"][data-value="' + value + '"]')?.focus();
    return;
  }
  feedback.begin(button);
  beginBusy();
  const originalLabel=button.textContent;
  button.disabled = true;
  const pendingLabel={'calendar-connect':'Connecting…','calendar-sync':'Requesting sync…','calendar-disconnect':'Disconnecting…','push-on':'Enabling…','push-off':'Disabling…','push-test':'Sending…','email-test':'Queuing…','email-status':'Checking…','invite-send':'Sending…','refresh':'Refreshing…','restore-version':'Restoring…','habit-tick':'Saving…','notice-read':'Marking…','invite-respond':'Responding…','invite-link-v3':'Creating link…','account-export':'Exporting…'}[action];
  const iconRefresh=button.classList.contains('week-refresh');
  const habitTick=action==='habit-tick';
  const refreshLabel=iconRefresh?button.getAttribute('aria-label'):null;
  if(pendingLabel){if(!iconRefresh&&!habitTick)button.textContent=pendingLabel;button.setAttribute('aria-busy','true');if(iconRefresh)button.setAttribute('aria-label',refreshLabel?.replace(/^Refresh /,'Refreshing ')||'Refreshing');}
  try {
    if(action==='todo-calendar'){
      const item=state.data.todos.find(t=>t.id===id);const ics=item&&taskCalendarFile(item);if(ics){const url=URL.createObjectURL(new Blob([ics],{type:'text/calendar;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='better-weekly-task.ics';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    } else if(action==='todo-list-delete'){
      if(!await confirmAction({title:'Delete this list?',description:'Tasks will remain in All tasks, without this list.',label:'Delete list'}))return;
      await manageTaskList('delete',value,null);state.todoMenu=false;state.todoListAction=null;state.todoView='all';await refresh();if(!refreshProblem)message('List deleted. Tasks were kept.');
    } else if(action==='todo-purge'){
      const item=state.data.todos.find(t=>t.id===id&&t.deleted_at);if(!item)return;
      if(!await confirmAction({title:'Delete this task permanently?',description:'This cannot be undone.',label:'Delete permanently'}))return;
      await removeTodo(supabase,id);state.todoDetail=null;state.todoUndo=null;await refresh();if(!refreshProblem)message('Task permanently deleted.');
    } else if(action==='todo-undo'){
      const undo=state.todoUndo;state.todoUndo=null;if(undo?.owner===state.user.id)await applyTaskChanges(undo.changes,{notice:'Change undone.'});
    } else if(action==='todo-bulk'){
      const selected=new Set(state.todoSelected??[]),items=taskRows(state).filter(t=>selected.has(t.id));
      if(!items.length)return;
      const now=new Date().toISOString(),list=root.querySelector('#todo-bulk-list')?.value||null;
      const values=t=>value==='complete'?{completed_at:now}:value==='tomorrow'?tomorrowFields(t):value==='trash'?{deleted_at:now}:{list_name:list};
      const reverse=t=>value==='complete'?{completed_at:t.completed_at??null}:value==='tomorrow'?{due_date:t.due_date??null,my_day:t.my_day??null,reminder_at:t.reminder_at??null}:value==='trash'?{deleted_at:t.deleted_at??null}:{list_name:t.list_name??null};
      if(!['complete','tomorrow','trash','move'].includes(value))return;
      state.todoSelected=[];state.todoSelecting=false;
      await applyTaskChanges(items.map(t=>({id:t.id,action:value==='complete'?'todo-complete':'todo-edit',values:values(t)})),{notice:items.length+' tasks updated.',undo:items.map(t=>({id:t.id,action:value==='complete'?'todo-complete':'todo-edit',values:reverse(t)}))});
    } else if(action==='todo-reorder'){
      const rows=taskRows(state),index=rows.findIndex(t=>t.id===id),target=rows[index+(value==='up'?-1:1)];if(target)await reorderTask(id,target.id);
    } else if(['todo-tomorrow','todo-star','todo-trash','todo-restore'].includes(action)){
      const item=state.data.todos.find(t=>t.id===id);if(!item)return;
      if(state.todoDetail&&['todo-tomorrow','todo-trash'].includes(action)&&!await closeTaskModal('detail'))return;
      const patch=action==='todo-tomorrow'?tomorrowFields(item):action==='todo-star'?{priority:item.priority==='high'?'normal':'high'}:{deleted_at:action==='todo-trash'?new Date().toISOString():null};
      const old=Object.fromEntries(Object.keys(patch).map(k=>[k,item[k]??(k==='priority'?'normal':null)]));
      const notice=action==='todo-tomorrow'?'Moved to tomorrow.':action==='todo-star'?'Importance updated.':action==='todo-trash'?'Moved to Trash.':'Task restored.';
      await applyTaskChanges([{id,values:patch}],{notice,undo:[{id,values:old}],close:action==='todo-trash'||action==='todo-restore'});
    } else if(action==='focus-todo'||action==='focus-annual'||action==='focus-monthly'||action==='focus-checkin'||action==='focus-categories'){
      if(action==='focus-annual'||action==='focus-monthly'){const editor=root.querySelector(action==='focus-annual'?'#annual-goal-editor':'#monthly-goal-editor');const other=root.querySelector(action==='focus-annual'?'#monthly-goal-editor':'#annual-goal-editor');if(other)other.open=false;if(editor)editor.open=true;const menu=root.querySelector('#goal-category-menu');if(menu)menu.open=false;}
      if(action==='focus-categories'){const menu=root.querySelector('#goal-category-menu');if(menu)menu.open=true;}
      root.querySelector(action==='focus-todo'?'#new-todo':action==='focus-annual'?'form[data-form=annual] input[name=title]':action==='focus-monthly'?'form[data-form=monthly] input[name=title]':action==='focus-categories'?'#goal-category-menu input[name=name]':'form[data-form=checkin] textarea')?.focus();
    } else if (action === 'plan-priority') {
      state.weekScope='own';
      draw();
      const editor=root.querySelector('#add-priority');
      if(editor){editor.open=true;editor.querySelector('input')?.focus();}
    } else if (action === 'open-quarter-review') {
      const target=root.querySelector('#quarter-draft');
      if(target){target.open=true;target.querySelector('summary')?.focus();target.scrollIntoView({block:'nearest'});}
    } else if(MULTI&&action==='invite-respond'){
      if(!navigator.onLine)throw new Error('Reconnect to respond to an invitation.');
      const invite=state.invitations.find(i=>i.id===id);if(!invite)throw new Error('Invitation unavailable.');
      if(invite.kind==='link'&&value==='decline'){clearLink();state.linkInvalid=false;await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Invitation link dismissed.');return;}
      const result=await accountabilityAction(supabase,'respond-v3',{inviteId:id,operation:value,...(invite.kind==='link'?{linkToken}:{})});
      if(invite.kind==='link')clearLink();
      state.linkInvalid=false;
      if(value==='accept'){history.replaceState(null,'',workspaceRoute(result.workspace_id));dirty.clear();}
      await refresh();if(!refreshProblem&&state.user&&!state.accountError)message(value==='accept'?'Workspace joined.':'Invitation declined.');
    } else if(MULTI&&action==='invite-link-v3'){
      if(!navigator.onLine)throw new Error('Reconnect to generate an invitation link.');
      if(!await confirmReplacement(id))return;
      const result=await accountabilityAction(supabase,'invite-link-v3',{workspaceId:id});
      state.inviteReceipt={link:result.link,workspaceId:result.workspace_id,inviteId:result.invite_id,expiresAt:result.expires_at};
      await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Invitation link created. Copy or share it now.');
    } else if(MULTI&&action==='account-export'){
      if(!navigator.onLine)throw new Error('Reconnect to export your data.');
      const exported=await accountabilityAction(supabase,'export');
      if(exported?.profile?.user_id!==state.user.id)throw new Error('Export unavailable.');
      const url=URL.createObjectURL(new Blob([JSON.stringify(exported,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download='better-weekly-my-data-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
      message('Your data export is ready.');
    } else if(MULTI&&action==='workspace-manage'){
      await runWorkspaceManagement(value,{
        confirm:confirmAction,
        pending:label=>{button.textContent=label;button.setAttribute('aria-busy','true');},
        save:()=>accountabilityAction(supabase,'manage',{workspaceId:id,operation:value}),
        refresh:async()=>{
          state.inviteReceipt=null;
          // Intentional departure from the workspace is not an authorization error.
          if(['archive','end','block'].includes(value)&&parseRoute(location.hash).workspace===id){
            dirty.clear();history.replaceState(null,'','#home');
          }
          await refresh();
          return !refreshProblem&&Boolean(state.user)&&!state.accountError;
        },
        notify:label=>message(label)
      });
    } else if(MULTI&&['invite-copy','invite-share','invite-revoke'].includes(action)){
      if(action==='invite-revoke'){
        if(!await confirmAction({title:'Revoke invitation?',description:'The outstanding invitation will stop working immediately.',label:'Revoke invitation'}))return;
        await accountabilityAction(supabase,'revoke',{workspaceId:id});state.inviteReceipt=null;await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Invitation revoked.');
      }else{
        const invite=state.inviteReceipt;if(!invite?.link)throw new Error('Generate a fresh invitation link first.');
        const text='Join me on Better Weekly: '+invite.link;
        if(action==='invite-share'&&navigator.share){await navigator.share({title:'Better Weekly invitation',text});message('Invitation shared.');}
        else{await navigator.clipboard.writeText(invite.link);message('Invitation link copied.');}
      }
    } else if (action === 'signout') {
      const userId = state.user.id;
      if ((queuedEdits(userId).length||dirty.size) && !await confirmAction({title:'Sign out with unsaved changes?',description:'Unsynced edits and unsaved drafts on this device will be removed.',label:'Sign out'})) return;
      try { await setPush(supabase,state,false); } catch {}
      const { error } = await supabase.auth.signOut({scope:'local'});
      if (error && navigator.onLine) throw error;
      if (error && authStorageKey) localStorage.removeItem(authStorageKey);
      clearAccountDrafts(userId);
      clearWorkspace(userId);try{localStorage.removeItem('better-weekly-directory:'+userId);}catch{}
      state.workspaceId=null;state.personal=null;state.workspaces=[];state.inviteReceipt=null;state.invitations=[];state.outgoing=[];state.linkInvalid=false;clearLink();recoveryOwner=null;
      state.user = null;dirty.clear();loadedKey=null;settingsAt=0;connectLive();
      state.pushAvailable=false;state.pushConnected=false;state.calendar=null;state.email=null;state.invite=null;
      state.todoSearch = '';state.todoActiveSearch='';state.todoView='all';state.todoActiveSort='newest';
      await refresh();
    } else if (action === 'week'||action==='current-week') {
      if(dirty.size&&!await confirmAction({title:'Change week?',description:'Unsaved form changes may be lost. Published records and saved check-in drafts are retained.',label:'Change week',danger:false}))return;
      dirty.clear();state.reviewPeriod = null;
      location.hash = scopedHash(page() + '/' + (action==='current-week'?lagosWeek():moveWeek(state.week, Number(value))));
    } else if (action === 'push-on' || action === 'push-off') {
      await setPush(supabase,state,action === 'push-on');
      state.pushConnected = action === 'push-on';
      draw();
      message(action === 'push-on' ? 'Push notifications are enabled on this device.' : 'Push notifications are off on this device.');
    } else if(action==='push-test'){
      await testPush(supabase);
      state.pushTest={test_status:'pending',test_at:new Date().toISOString()};statusPanel('.settings-phone');
      message('Test notification queued. Delivery usually starts within a minute. Check your device notification centre.',false,'pending');
      clearTimeout(pushPoll);schedulePushCheck();
    } else if(action==='invite-send'){
      if(!await confirmAction({title:'Email a new partner invitation?',description:'A new seven-day code replaces the previous unused code when sending is attempted. It is sent only to the reserved partner email address.',label:'Send invitation',danger:false}))return;
      const {data,error}=await supabase.functions.invoke('send-partner-invite',{body:{}});
      await refresh({settingsForce:true});
      if(error||!data?.accepted){const keys={rate_limited:'rate',delivery_failed:'emailDelivery',sender_unverified:'emailConfig',email_not_configured:'emailConfig',status_unavailable:'emailDelivery'};throw friendlyError(Object.hasOwn(keys,data?.error)?keys[data.error]:'emailDelivery');}
      if(!refreshProblem&&state.user&&!state.accountError)message('Invitation accepted by the email provider. Your partner should check their inbox and spam folder.');
    } else if(action==='email-test'){
      await testEmail(supabase,MULTI?state.workspaceId:null);
      state.email={ready:true,test_status:'pending',test_at:new Date().toISOString()};statusPanel('.settings-email');scheduleEmailCheck();
      message('Test email queued to your account address. Check your inbox and spam folder.',false,'pending');
    } else if(action==='email-status'){
      try{await checkEmailStatus(true);}catch{throw friendlyError('emailStatus');}
    } else if(action==='calendar-connect'){
      const result=await calendarAction(supabase,'start',MULTI?{workspaceId:state.workspaceId}:{});
      const target=new URL(result.url);
      if(target.origin!=='https://accounts.google.com')throw friendlyError('calendarUnavailable');
      location.assign(target.href);
    } else if(action==='calendar-sync'){
      await calendarAction(supabase,'sync',MULTI?{workspaceId:state.workspaceId}:{});
      calendarRequestedAt=Date.now();state.calendarQueued=true;statusPanel('.settings-calendar');scheduleCalendarCheck();message('Calendar sync requested. Status will update automatically.',false,'pending');
    } else if(action==='calendar-disconnect'){
      if(!await confirmAction({title:'Disconnect Google Calendar?',description:'Automatic synchronization will stop. Existing calendar events will stay in Google Calendar.',label:'Disconnect'}))return;
      await calendarAction(supabase,'disconnect',MULTI?{workspaceId:state.workspaceId}:{});state.calendarQueued=false;calendarRequestedAt=null;clearTimeout(calendarPoll);await refresh({settingsForce:true});if(!refreshProblem&&state.user&&!state.accountError)message('Google Calendar disconnected.');
    } else if (action === 'calendar') {
      const day = state.data.schedule.find(row => row.kind === value)?.scheduled_for || button.dataset.date;
      const time = preferencesFor(state.data.preferences,value).time;
      const calendar = calendarFile(state.week,value,day,time,state.data.membership.workspace_id,location.origin,MULTI);
      const url = URL.createObjectURL(new Blob([calendar],{type:'text/calendar'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'better-weekly-' + value + '-' + state.week + '.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url),10000);
    } else if (action === 'habit-tick') {
      const habit = state.data.habits.find(row => row.id === id);
      if (!habit||habit.owner_id!==state.user.id) return;
      const day=Number(value);
      if(!Number.isInteger(day)||day<0||day>6||habitDayStatus(state.week,day,0)==='upcoming'){message('You can only tick today or past days.',true);return;}
      await saveScoped(supabase,'weekly_habits',{ticks:habit.ticks ^ (1 << day)},id);
      await refresh();if(!refreshProblem&&state.user&&!state.accountError)message('Habit updated.');
    } else if (action === 'notice-read-all') {
      if (state.offline || !navigator.onLine) throw new Error('Reconnect to mark your inbox as read.');
      const now = new Date().toISOString();
      const { data, error } = await supabase.from('workspace_notices').update({read_at:now})
        .eq('workspace_id',state.workspaceId).eq('recipient_id',state.user.id)
        .eq('show_in_app',true).is('read_at',null).select('id');
      if (error) throw error;
      await refresh();
      if (!refreshProblem && state.user && !state.accountError) message((data?.length ?? 0) + ' inbox message' + (data?.length===1?'':'s') + ' marked as read.');
    } else if (action === 'notice-react') {
      if (state.offline || !navigator.onLine) throw new Error('Reconnect to react to an inbox message.');
      const allowed = ['❤️','👍','😂','🎉','🙏','👀'];
      if (value && !allowed.includes(value)) throw new Error('Choose one of the available reactions.');
      await saveScoped(supabase,'workspace_notices',{reaction:value||null},id);
      await refresh();
      if (!refreshProblem && state.user && !state.accountError) message(value ? 'Reaction saved.' : 'Reaction cleared.');
    } else if (action === 'notice-open' || action === 'notice-read') {
      const item = state.data.notices.find(row => row.id === id);
      if (!item) return;
      if (!item.read_at) await saveScoped(supabase,'workspace_notices',{read_at:new Date().toISOString()},id);
      if (action === 'notice-open' && item.destination === 'inbox') {
        item.read_at = new Date().toISOString();
        if (page() !== 'inbox') location.hash = scopedHash('inbox');
        else await refresh();
      } else if (action === 'notice-open' && /^(week|checkins|activity|priority|quarter)([/a-z0-9-]*)$/.test(item.destination)) {
        item.read_at = new Date().toISOString();
        location.hash = scopedHash(item.destination);
      } else await refresh();
    } else if (action === 'refresh') {
      await refresh({settingsForce:true});if(state.user&&!refreshProblem)message(state.offline?'Offline — showing previously loaded data.':'Up to date.',state.offline);
    } else if(action==='copy-recovery'){
      const edits=JSON.parse(button.dataset.recovery??'{}');await navigator.clipboard.writeText(edits.text??'');message('Recovery text copied.');
    } else if (action === 'dismiss-sync') {
      if(!await confirmAction({title:'Discard this unsent edit?',description:'The recoverable text will be permanently removed from this device.',label:'Discard edit'}))return;
      clearFailedEdit(state.user.id,id);
      draw();
    } else if (action === 'restore-version') {
      if (state.offline) throw new Error('Reconnect to restore a version.');
      if(!await confirmAction({title:'Restore an earlier version?',description:'The selected version becomes the current priority. Version history is retained.',label:'Restore version',danger:false}))return;
      await restoreVersion(supabase,state.data.detail.id,id,MULTI?state.workspaceId:null);
      await refresh();
      if(!refreshProblem&&state.user&&!state.accountError)message('Version restored.');
    } else if (action === 'status') {
      await saveOrQueue('priority','weekly_priorities',{status:value},id);
      if (state.offline) draw();
      else {await refresh();if(refreshProblem||!state.user||state.accountError)return;}
      message(state.offline ? 'Saved on this device.' : 'Priority updated.');
    }
  } catch (error) {
    if(action==='invite-share'&&error?.name==='AbortError')return;
    message(userError(error,action,navigator.onLine),true);
  } finally {
    if(iconRefresh)button.setAttribute('aria-label',refreshLabel||'Refresh');else if(!habitTick)button.textContent=originalLabel;button.removeAttribute('aria-busy');endBusy();
  }
});

function syncTaskDue(form,{clearDate=false}={}){
 const f=form.elements;
 if(!f.due_date.value&&clearDate){
  f.due_time.value='';f.repeat_rule.value='none';form.querySelector('.task-weekdays').hidden=true;f.calendar_sync.checked=false;
  for(const day of form.querySelectorAll('[name=repeat_days]'))day.setCustomValidity('');
 }
 const next=taskDueLocal(f.due_date.value,f.due_time.value);
 f.reminder_at.value=linkedTaskReminder(form.dataset.previousDue,next,f.reminder_at.value);
 form.dataset.previousDue=next;
 updateTaskDetailSummaries(form);
}
root.addEventListener('change', async event => {
  const target = event.target;
  if(['goal-type-filter','goal-category-filter','goal-status-filter','goal-year'].includes(target.id)){
    if(target.id==='goal-type-filter')state.goalTypeFilter=target.value;
    if(target.id==='goal-category-filter')state.goalCategoryFilter=target.value;
    if(target.id==='goal-status-filter')state.goalStatusFilter=target.value;
    if(target.id==='goal-year')state.goalYear=Number(target.value);
    draw();return;
  }
  if(target.closest('.task-compact-form'))updateTaskDetailSummaries(target.form);
  if(['due_date','due_time'].includes(target.name)&&target.closest('.task-edit-form')){const f=target.form.elements;f.due_date.setCustomValidity('');f.due_time.setCustomValidity('');syncTaskDue(target.form,{clearDate:target.name==='due_date'});}
  if(target.name==='repeat_days'&&target.closest('.task-edit-form'))for(const day of target.form.querySelectorAll('[name=repeat_days]'))day.setCustomValidity('');
  if(target.name==='repeat_rule'&&target.closest('.task-edit-form')){for(const day of target.form.querySelectorAll('[name=repeat_days]'))day.setCustomValidity('');target.form.elements.due_date.setCustomValidity('');const days=target.closest('form').querySelector('.task-weekdays');if(days)days.hidden=target.value!=='custom';return;}
  if(target.dataset.todoSelect){const ids=new Set(state.todoSelected??[]);if(target.checked)ids.add(target.dataset.todoSelect);else ids.delete(target.dataset.todoSelect);state.todoSelected=[...ids];draw();return;}
  if(target.id==='todo-active-sort'){state.todoActiveSort=target.value;updateTaskRows();return;}
  if (target.id === 'todo-sort') {
    saveTodoSort(state.user.id, target.value);
    updateTaskRows();
    return;
  }
  if (target.dataset.todoId) {
    const {checked}=target;
    if(busy){target.checked=!checked;return;}
    const item=state.data.todos.find(t=>t.id===target.dataset.todoId&&!t.deleted_at);if(!item)return;
    feedback.begin(target);beginBusy();
    try{await applyTaskChanges([{action:'todo-complete',id:item.id,values:{completed_at:checked?new Date().toISOString():null}}],{notice:checked?'Task completed.':'Task reopened.',undo:[{action:'todo-complete',id:item.id,values:{completed_at:item.completed_at??null}}]});}
    catch(error){target.checked=!checked;message(userError(error,'todo-complete',navigator.onLine),true);}
    finally{endBusy();}
    return;
  }
  if (target.id !== 'checkin-kind') return;
  const kind = event.target.value;
  state.routeKind = kind;
  saveCheckinDraft(state, kind);
  dirty.delete(target.form);draw();
  root.querySelector('#checkin-kind')?.focus();
});

const authForms=new Set(['signin','signup','public-signup','recover','reset-password','verify-resend']);
function markDirty(event){const form=event.target.closest('form[data-form]');if(form&&!authForms.has(form.dataset.form)&&event.target.name&&event.target.type!=='hidden')dirty.add(form);}
let errorSerial=0;
root.addEventListener('invalid',event=>{const input=event.target,label=input.closest('label');const editor=input.closest('.task-setting');if(editor?.tagName==='DETAILS')editor.open=true;if(!label||!input.validationMessage)return;let error=[...label.parentElement.querySelectorAll('.field-error')].find(x=>x.dataset.for===(input.name||input.id||'field'));if(!error){error=document.createElement('span');error.className='field-error';error.dataset.for=input.name||input.id||'field';error.id='field-error-'+(++errorSerial);label.after(error);input.setAttribute('aria-describedby',[input.getAttribute('aria-describedby'),error.id].filter(Boolean).join(' '));}input.setAttribute('aria-invalid','true');error.textContent=input.validationMessage;},true);
root.addEventListener('change',markDirty,true);
root.addEventListener('input',markDirty,true);
root.addEventListener('focusout',()=>setTimeout(settle,50));
root.addEventListener('input', event => {
  if(event.target.id==='goal-search'){state.goalSearch=event.target.value;const q=state.goalSearch.trim().toLowerCase();for(const row of root.querySelectorAll('[data-goal-row]'))row.hidden=!(row.dataset.search??'').includes(q);const empty=root.querySelector('.goal-register-empty');if(empty)empty.hidden=[...root.querySelectorAll('[data-goal-row]')].some(r=>!r.hidden);return;}
  if (event.target.validity?.customError) event.target.setCustomValidity('');
  if(event.target.matches('input,textarea,select')){const previous=[...event.target.closest('label')?.parentElement?.querySelectorAll('.field-error')??[]].find(x=>x.dataset.for===(event.target.name||event.target.id||'field'));if(previous){const id=previous.id;previous.remove();event.target.setAttribute('aria-describedby',(event.target.getAttribute('aria-describedby')??'').split(' ').filter(x=>x&&x!==id).join(' '));}event.target.removeAttribute('aria-invalid');}

  if(event.target.closest('.task-compact-form'))updateTaskDetailSummaries(event.target.form);
  if(event.target.id==='new-todo'){const hint=root.querySelector('#todo-capture-hint');if(hint){hint.textContent=taskCaptureHint(quickTask(event.target.value));hint.hidden=!hint.textContent;}return;}
  if(event.target.id==='todo-active-search'){state.todoActiveSearch=event.target.value;updateTaskRows();return;}
  if (event.target.id === 'todo-search') {
    state.todoSearch = event.target.value;
    updateTaskRows();
    return;
  }
  const form = event.target.form;
  if (form?.dataset.form !== 'checkin' || !['body', 'priority_id', 'tracking_status', 'help_needed'].includes(event.target.name)) return;
  saveCheckinDraft(state, form.elements.kind.value, {
    body: form.elements.body.value, priorityId:form.elements.priority_id.value,
    tracking:form.elements.tracking_status?.value,help:form.elements.help_needed?.value,
  });
});

root.addEventListener('cancel',event=>{
 if(!['todo-drawer','todo-detail-dialog'].includes(event.target.id))return;
 event.preventDefault();if(!busy)closeTaskModal(event.target.id==='todo-drawer'?'menu':'detail');
},true);
let taskDrag=null,taskTouch=null,ignoreTaskClick=0;
root.addEventListener('dragstart',event=>{
 const row=event.target.closest('.task-row[draggable=true]');if(!row||busy)return;
 taskDrag=row.dataset.taskRow;event.dataTransfer?.setData('text/plain',taskDrag);if(event.dataTransfer)event.dataTransfer.effectAllowed='move';
});
root.addEventListener('dragover',event=>{const row=event.target.closest('.task-row[draggable=true]');if(taskDrag&&row&&!busy){event.preventDefault();for(const el of root.querySelectorAll('.task-drag-over'))el.classList.remove('task-drag-over');row.classList.add('task-drag-over');}});
root.addEventListener('dragend',()=>{taskDrag=null;for(const el of root.querySelectorAll('.task-drag-over'))el.classList.remove('task-drag-over');});
root.addEventListener('drop',async event=>{
 const row=event.target.closest('.task-row[draggable=true]');if(!taskDrag||!row||busy)return;event.preventDefault();
 const from=taskDrag;taskDrag=null;for(const el of root.querySelectorAll('.task-drag-over'))el.classList.remove('task-drag-over');
 if(from===row.dataset.taskRow)return;beginBusy();try{await reorderTask(from,row.dataset.taskRow);}catch(e){message(userError(e,'save',navigator.onLine),true);}finally{endBusy();}
});
root.addEventListener('pointerdown',event=>{
 const row=event.target.closest('.task-row-body');if(event.pointerType!=='touch'||!row||busy||state.todoSelecting)return;
 taskTouch={id:row.dataset.id,x:event.clientX,y:event.clientY};
});
root.addEventListener('pointercancel',()=>{taskTouch=null;});
root.addEventListener('pointerup',event=>{
 if(!taskTouch)return;const t=taskTouch;taskTouch=null;
 const dx=event.clientX-t.x,dy=event.clientY-t.y;if(Math.abs(dx)<65||Math.abs(dx)<Math.abs(dy)*1.5)return;
 const row=[...root.querySelectorAll('.task-row')].find(el=>el.dataset.taskRow===t.id);if(!row||busy)return;
 ignoreTaskClick=Date.now()+350;
 if(dx>0){const check=row.querySelector('[data-todo-id]');if(check)check.click();}
 else{state.todoDetail=t.id;draw();}
});
root.addEventListener('click',event=>{if(event.target.closest('.task-row-body')&&Date.now()<ignoreTaskClick){event.preventDefault();event.stopImmediatePropagation();}},true);
window.addEventListener('hashchange', route);
window.addEventListener('online',()=>{if(state.user){if(dirty.size){livePending=true;banners();}else refresh();}});
window.addEventListener('offline', () => {
  if(state.user&&state.data){state.offline=true;if(!dirty.size)draw();else{offlineControls(root,true);banners();}}
});
window.addEventListener('storage',event => {
  if (event.key !== activeOfflineKey || !state.user || offlineUser()?.id === state.user.id) return;
  clearAccountDrafts(state.user.id);
  state.user=null;state.invitations=[];state.outgoing=[];state.inviteReceipt=null;clearLink();dirty.clear();settingsAt=0;loadedKey=null;connectLive();refresh();
});
if(import.meta.env.PROD)applyUpdate=manageUpdates({canReload:()=>canAutoRefresh()&&!calendarCallback&&(!state.user||!queuedEdits(state.user.id).length),onPending:value=>{updatePending=value;banners();},beforeReload:()=>{try{sessionStorage.setItem('bw-update-view',JSON.stringify({owner:state.user?.id,route:location.hash,scroll:window.scrollY,open:[...captureDisclosures(root)],focus:captureFocus(root)}));}catch{}}});
if (supabase) {
  let initialSessionReceived=false;
  const initialSessionTimer=setTimeout(()=>{
   if(initialSessionReceived||state.user)return;
   const saved=offlineUser();let stored=null;try{stored=JSON.parse(localStorage.getItem(authStorageKey)??'null');}catch{}
   if(saved?.id&&stored?.user?.id===saved.id){state.user=stored.user;state.offline=true;state.connectionSlow=true;refresh({cached:true,autoOpen:true});}
   else{draw();message('Check your internet connection, then sign in or retry.',true);}
  },CONNECTION_WAIT_MS);
  supabase.auth.onAuthStateChange((event, session) => {
    if (!['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT','PASSWORD_RECOVERY'].includes(event)) return;
    initialSessionReceived=true;clearTimeout(initialSessionTimer);
    setTimeout(() => {
      const user = session?.user ?? (event === 'INITIAL_SESSION' && !navigator.onLine ? offlineUser() : null);
      if (event !== 'INITIAL_SESSION' && event!=='PASSWORD_RECOVERY' && user?.id === state.user?.id) return;
      if(MULTI&&event==='PASSWORD_RECOVERY'&&user){if(state.user&&state.user.id!==user.id){clearAccountDrafts(state.user.id);clearWorkspace(state.user.id);}++requestVersion;loading=false;recoveryOwner=user.id;state.user=user;state.workspaceId=null;state.data=null;state.personal=null;state.workspaces=[];state.inviteReceipt=null;state.invitations=[];state.outgoing=[];state.linkInvalid=false;dirty.clear();stopLive?.();stopLive=null;liveOwner=null;history.replaceState(null,'','#reset');draw();return;}
      if (state.user && state.user.id !== user?.id) {
        message('');
        clearAccountDrafts(state.user.id);
        clearWorkspace(state.user.id);try{localStorage.removeItem('better-weekly-directory:'+state.user.id);}catch{}
        state.workspaceId=null;state.personal=null;state.workspaces=[];state.inviteReceipt=null;state.invitations=[];state.outgoing=[];state.linkInvalid=false;clearLink();
        state.data = null;state.email=null;state.invite=null;dirty.clear();loadedKey=null;settingsAt=0;
      }
      state.user = user;try{state.lastSyncAt=user?.id?Number(localStorage.getItem('bw-last-sync:'+user.id))||null:null;}catch{state.lastSyncAt=null;}if(recoveryOwner!==user?.id)recoveryOwner=null;connectLive();
      if(calendarCallback){
        const pending=calendarCallback;calendarCallback=null;callbackInProgress=true;
        (async()=>{
          let resultMessage='Google Calendar connected. Your schedule will sync automatically.',failed=false;
          try{
            if(!user||pending.error||!pending.code||!pending.state)throw new Error('Calendar authorization was not completed. Sign in and connect again.');
            await calendarAction(supabase,'complete',{code:pending.code,state:pending.state});
          }catch(error){failed=true;resultMessage=userError(error,'calendar-connect',navigator.onLine);}
          callbackInProgress=false;await refresh({settingsForce:true});if(!refreshProblem&&!state.accountError)message(resultMessage,failed);settle();
        })();
      }else refresh({autoOpen:event==='INITIAL_SESSION'||event==='SIGNED_IN'});
    }, 0);
  });
} else {
  draw();
}

/* Native details retains keyboard and screen-reader disclosure semantics. */
document.addEventListener('click', event => {
  for(const menu of root.querySelectorAll('.profile[open],.workspace-picker[open]')){
    if(!menu.contains(event.target)||event.target.closest('.profile-menu a,.profile-menu button,.workspace-menu a')){menu.open=false;settle();}
  }
});
document.addEventListener('keydown', event => {
  if(event.key!=='Escape')return;
  const menu=root.querySelector('.profile[open],.workspace-picker[open]');
  if(!menu)return;
  menu.open=false;settle();menu.querySelector('summary')?.focus();event.preventDefault();
});
