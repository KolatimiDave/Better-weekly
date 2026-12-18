import {authFrame} from './views.js';
import {workspaceRoute} from './workspace-routes.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const btn=(title,attrs='',style='')=>'<button type="button" class="btn '+style+'" '+attrs+'>'+esc(title)+'</button>';
const field=(title,html)=>'<label>'+esc(title)+html+'</label>';
const form=(mode,html,title)=>'<form data-form="'+mode+'">'+html+'<button class="btn" type="submit">'+esc(title)+'</button></form>';
const card=(title,html)=>'<section class="panel"><h2>'+esc(title)+'</h2>'+html+'</section>';
const emailInput='<input name="email" type="email" autocomplete="email" required maxlength="254">';
const invitationCount=state=>(state.invitations??[]).length;
const invitationLabel=state=>'Invitations'+(invitationCount(state)?' ('+invitationCount(state)+')':'');
export function accountShell(state,content){
 const route=location.hash.slice(1),nav=(href,label,active)=>'<a href="#'+href+'"'+(active?' aria-current="page"':'')+'>'+label+'</a>';
 return '<div class="account-layout"><header class="account-header"><a class="brand" href="#home"><span class="mark" aria-hidden="true"></span>Better Weekly</a><nav aria-label="Account navigation">'+nav('home','Workspaces',!['personal','profile','invitations'].includes(route))+nav('invitations',invitationLabel(state),route==='invitations')+nav('personal','To-do',route==='personal')+nav('profile','Profile',route==='profile')+'</nav><div class="account-header-actions">'+btn('Install app','data-install-app','text install-app')+btn('Sign out','data-action="signout"','text')+'</div></header><main id="content" class="account-content" tabindex="-1"><div id="live-banners"></div>'+content+'</main></div>';
}
export function accountHome(state){
 const workspaces=state.workspaces??[],profile=state.personal?.profile;
 const manage=(w,op,label,style='text')=>btn(label,'data-action="workspace-manage" data-id="'+esc(w.id)+'" data-value="'+op+'"',style);
 const cards=workspaces.filter(w=>!w.ended_at&&!w.archived_at).map(w=>'<article class="workspace-tile"><div class="workspace-tile-heading"><span class="workspace-letter" aria-hidden="true">'+esc((w.partner_name||w.label||'W').slice(0,1).toUpperCase())+'</span><div><h3>'+esc(w.label)+'</h3><p class="caption">'+esc(w.partner_name?'With '+w.partner_name:(w.invite_pending?'Invitation pending':'Waiting for partner'))+'</p></div></div><a class="btn quiet" href="'+workspaceRoute(w.id)+'">Open workspace</a>'+
 '<div class="tile-manage"><a class="btn text directory-manage" href="'+workspaceRoute(w.id,'workspace-settings')+'" aria-label="Manage '+esc(w.label)+'">'+gearIcon+'<span>Manage</span></a></div></article>').join('');
 const archived=workspaces.filter(w=>w.archived_at&&!w.ended_at).map(w=>'<article class="workspace-tile"><h3>'+esc(w.label)+'</h3><p class="caption">Archived for you</p>'+manage(w,'restore','Restore workspace','quiet')+'</article>').join('');
 const ended=workspaces.filter(w=>w.ended_at).map(w=>'<article class="workspace-tile"><h3>'+esc(w.label)+'</h3><p class="caption">Relationship ended</p>'+(w.blocked?manage(w,'unblock','Unblock future invitations'):'')+'</article>').join('');
 const active=workspaces.filter(w=>!w.archived_at&&!w.ended_at);
 const count=(state.personal?.todos??[]).filter(t=>!t.completed_at&&!t.deleted_at).length;
 return '<div class="directory"><header class="directory-heading"><div><h1>Your accountability</h1><p class="caption">'+(profile?.display_name?'Welcome, '+esc(profile.display_name)+'. ':'')+'Choose a workspace to get started.</p></div><a class="personal-shortcut" href="#personal">Personal to-do <span>'+count+' open</span><span aria-hidden="true">›</span></a></header>'+
 '<section class="account-workspaces"><div class="directory-section-head"><h2>Your workspaces'+(active.length?' <span class="workspace-count">'+active.length+'</span>':'')+'</h2><div class="directory-actions"><a class="btn quiet" href="#invitations">'+invitationLabel(state)+'</a><a class="btn" href="#create-workspace">Create a workspace</a></div></div>'+
 (cards?'<div class="workspace-tiles">'+cards+'</div>':'<div class="account-empty directory-empty"><span class="workspace-letter" aria-hidden="true">+</span><div><strong>'+ (workspaces.length?'No active workspaces':'No workspaces yet') +'</strong><p class="caption">'+(workspaces.length?'Restore an archived workspace or create a new one.':'Create a workspace for yourself, then invite an accountability partner when you’re ready.')+'</p></div></div>')+'</section>'+
 (archived?'<details class="directory-history"><summary>Archived workspaces</summary><div class="workspace-tiles">'+archived+'</div></details>':'')+
 (ended?'<details class="directory-history"><summary>Ended relationships</summary><div class="workspace-tiles">'+ended+'</div></details>':'')+'</div>';
}
function invitationReceipt(receipt){
 return '<section class="panel invitation-receipt"><h2>Your invitation link</h2><p class="caption">Anyone with this link can request to join using a verified account. Only the first successful acceptance fills the partner slot. Expires after seven days. Copy it before leaving this screen.</p><input class="invite-link-value" aria-label="Invitation link" readonly value="'+esc(receipt.link)+'"><div class="actions">'+btn('Copy link','data-action="invite-copy"','quiet')+ (globalThis.navigator?.share?btn('Share link','data-action="invite-share"'):'')+'</div></section>';
}
export function workspaceFlow(state){
 return '<div class="workspace-flow"><a class="flow-back" href="#home"><span aria-hidden="true">←</span> All workspaces</a>'+card('Create workspace','<p class="caption">Start with a workspace name. Invite a partner now or later from workspace settings.</p>'+form('workspace-create',field('Workspace name','<input name="label" required maxlength="80" placeholder="Career growth">'),'Create workspace'))+'</div>';
}
function inviteDate(value){const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Lagos'}):'';}
export function invitationsView(state){
 const invites=state.invitations??[];
 const list=invites.map(i=>'<section class="panel incoming-invite"><p class="invitation-kicker">'+(i.kind==='link'?'Shared invitation link':'Email invitation')+'</p><h2>'+esc(i.label)+'</h2><p><strong>'+esc(i.inviter_name)+'</strong> invited you to be their accountability partner.</p><p class="caption">Expires '+esc(inviteDate(i.expires_at))+'. Only records in this workspace will be shared.</p><div class="actions">'+btn('Accept invitation','data-action="invite-respond" data-id="'+esc(i.id)+'" data-value="accept"')+btn(i.kind==='link'?'Dismiss link':'Decline','data-action="invite-respond" data-id="'+esc(i.id)+'" data-value="decline"','quiet')+'</div></section>').join('');
 return '<div class="workspace-flow invitations-view"><a class="flow-back" href="#home"><span aria-hidden="true">←</span> All workspaces</a><header class="flow-heading"><h1>Invitations</h1><p class="caption">Accept or decline invitations from your accountability partners.</p></header>'+
 (state.linkInvalid?'<section class="panel"><h2>Invitation unavailable</h2><p class="caption">This link may be expired, revoked, already used or unavailable to your account. Ask the sender for a new link.</p></section>':'')+
 (list||'<section class="panel"><h2>No pending invitations</h2><p class="caption">When someone invites your verified email, it will appear here automatically.</p></section>')+'</div>';
}
export function invitationBanner(state){
 const count=invitationCount(state);
 return count?'<aside class="invitation-banner" role="status"><div><strong>'+ (count===1?'You have a workspace invitation':'You have '+count+' workspace invitations')+'</strong><p class="caption">Review and respond when you’re ready.</p></div><a class="btn quiet" href="#invitations">View invitations</a></aside>':'';
}
const gearIcon='<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m9.5 3-.6 2.1-1.6.9-2.1-.5-2.5 4.3 1.5 1.5v1.9l-1.5 1.5 2.5 4.3 2.1-.5 1.6.9.6 2.1h5l.6-2.1 1.6-.9 2.1.5 2.5-4.3-1.5-1.5v-1.9l1.5-1.5-2.5-4.3-2.1.5-1.6-.9-.6-2.1Z"/></svg>';
const workspaceGear=w=>'<a class="workspace-gear" href="'+workspaceRoute(w.id,'workspace-settings')+'" aria-label="Manage '+esc(w.label)+'" title="Manage '+esc(w.label)+'">'+gearIcon+'</a>';
function workspacePicker(state){
 const available=(state.workspaces??[]).filter(w=>!w.ended_at&&!w.archived_at);
 const selected=available.find(w=>w.id===state.workspaceId);
 const links=available.map(w=>'<div class="picker-row"><a class="workspace-option" href="'+workspaceRoute(w.id)+'"'+(w.id===state.workspaceId?' aria-current="true"':'')+'><span class="picker-avatar" aria-hidden="true">'+esc((w.label||'W').slice(0,1).toUpperCase())+'</span><span class="picker-name"><strong>'+esc(w.label)+'</strong><small>'+esc(w.partner_name|| (w.invite_pending?'Invitation pending':'Waiting for partner'))+'</small></span>'+(w.id===state.workspaceId?'<span class="picker-check" aria-label="Current workspace">✓</span>':'')+'</a>'+workspaceGear(w)+'</div>').join('');
 return '<details class="workspace-picker"><summary aria-label="Workspaces — current: '+esc(selected?.label??'Workspace')+'" title="'+esc(selected?.label??'Workspace')+'"><span class="picker-trigger-copy"><small>Workspaces</small><strong class="active-workspace-name">'+esc(selected?.label??'Workspace')+'</strong></span><svg class="picker-chevron" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></summary><div class="workspace-menu"><a class="picker-directory" href="#home">All workspaces <span aria-hidden="true">›</span></a><div class="picker-list">'+(links||'<p class="caption picker-empty">No available workspaces</p>')+'</div><div class="picker-actions"><a href="#invitations"><span aria-hidden="true">↗</span> '+invitationLabel(state)+'</a><a href="#create-workspace"><span aria-hidden="true">+</span> Create a workspace</a></div></div></details>';
}
export function workspaceSettings(state){
 const w=(state.workspaces??[]).find(w=>w.id===state.workspaceId&&!w.archived_at&&!w.ended_at);
 if(!w)return '<section class="panel"><h1>Workspace unavailable</h1><a class="btn text" href="#home">All workspaces</a></section>';
 const hidden='<input type="hidden" name="workspace" value="'+esc(w.id)+'">';
 const manage=(op,label,style='text')=>btn(label,'data-action="workspace-manage" data-id="'+esc(w.id)+'" data-value="'+op+'"',style);
 const receipt=state.inviteReceipt?.workspaceId===w.id?invitationReceipt(state.inviteReceipt):'';
 const outgoing=(state.outgoing??[]).find(i=>i.workspace_id===w.id);
 const pending=outgoing?.status==='pending';
 const status=outgoing?'<p class="invite-status"><strong>'+esc(outgoing.status[0].toUpperCase()+outgoing.status.slice(1))+'</strong> · '+esc(outgoing.kind==='email'?outgoing.email:'Shared link')+(pending?' · Expires '+esc(inviteDate(outgoing.expires_at)):'')+'</p>':'';
 const emailDelivery=outgoing?.kind==='email'&&pending?'<div class="delivery-status '+(outgoing.email_status==='accepted'?'accepted':outgoing.email_status==='failed'?'failed':'pending')+'" role="status"><strong>'+ (outgoing.email_status==='accepted'?'Email accepted':outgoing.email_status==='failed'?'Email delivery failed':'Email delivery pending')+'</strong><p>'+ (outgoing.email_status==='accepted'?'Email accepted by provider; inbox delivery is not confirmed.':outgoing.email_status==='failed'?'Email delivery failed. The invitation remains available in the recipient’s account.':'Email delivery not yet confirmed. The invitation is available to the recipient’s verified account.')+'</p></div>':'';
 const invites=card('Invite your partner',status+emailDelivery+'<p class="caption">Invite by email or share a single-use link. Creating a new invitation replaces any outstanding invitation.</p>'+form('invite-email-v3',hidden+field('Partner email',emailInput),'Send invitation')+'<div class="invite-link-actions">'+btn('Generate invitation link','data-action="invite-link-v3" data-id="'+esc(w.id)+'"','quiet')+(pending||w.invite_pending?btn('Revoke invitation','data-action="invite-revoke" data-id="'+esc(w.id)+'"','text danger'):'')+'</div>');
 return '<div class="workspace-management"><a class="flow-back" href="'+workspaceRoute(w.id)+'"><span aria-hidden="true">←</span> Back to workspace</a><header class="heading"><h1>Workspace settings</h1><p class="caption">'+esc(w.label)+'</p></header>'+
 '<section class="panel"><h2>Workspace details</h2><p class="caption">Accountability partner</p><p class="management-partner"><strong>'+esc(w.partner_name|| (w.invite_pending?'Invitation pending':'Waiting for partner'))+'</strong></p>'+form('workspace-rename',hidden+field('Workspace name','<input name="label" maxlength="80" required value="'+esc(w.label)+'">'),'Save name')+'</section>'+
 (!w.partner_name&&w.position===1?invites:'')+receipt+
 card('Preferences','<p class="caption">Manage reminders, check-in schedules, notifications and calendar settings for this workspace.</p><a class="btn quiet" href="'+workspaceRoute(w.id,'settings')+'">Schedule and notifications <span aria-hidden="true">›</span></a>')+
 card('Archive workspace','<p class="caption">Hide this workspace from your list and pause your notifications. Your partner can continue using it.</p>'+manage('archive','Archive for me','quiet'))+
 '<section class="panel management-danger"><h2>Danger zone</h2><p class="caption">Ending the relationship removes access to shared records for both members. Existing records are retained securely.</p><div class="actions">'+manage('end','End relationship','text danger')+(w.partner_name?manage('block','End and block partner','text danger'):'')+'</div></section></div>';
}
export function profileView(state){
 return '<header class="heading"><h1>Your profile</h1><p class="caption">Your identity is shared across your accountability workspaces. Your personal to-dos remain private.</p></header>'+
 card('Personal details',form('profile-name',field('Display name','<input name="name" maxlength="60" required value="'+esc(state.personal?.profile?.display_name)+'">')+'<p class="caption">'+esc(state.user?.email??'')+'</p>','Save name'))+
 card('Password',form('account-password',field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>')+field('New password','<input type="password" name="password" autocomplete="new-password" minlength="12" required>')+'<p class="caption">Use at least 12 characters.</p>'+field('Confirm new password','<input type="password" name="confirm_password" autocomplete="new-password" minlength="12" required>'),'Change password'))+
 (state.allowEmailChange?card('Email address',form('account-email',field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>')+field('New email',emailInput),'Request email change')):'')+
 card('Getting started','<p class="caption">Revisit the five-step welcome and setup guide whenever you need it.</p>'+btn('Welcome guide','data-action="welcome-guide"','quiet'))+
 card('Your data','<p class="caption">Download your profile, private to-dos and records you authored, including ended relationships. Partner private data, shared collaborative records and credentials are excluded.</p>'+btn('Export my data','data-action="account-export"','quiet'))+
 card('Account deletion',state.deletion?.state==='pending'?'<p class="caption">Your deletion request is pending processing. Your account remains active until the administrator completes it.</p>'+form('account-deletion','<input type="hidden" name="operation" value="cancel">'+field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>'),'Cancel deletion request'):'<p class="caption">Request permanent deletion of your account. Export your data first. The administrator will securely process the request, including connected services and retained shared records, under the <a href="/privacy.html">privacy policy</a>. This does not immediately delete your account.</p><details><summary>Request account deletion</summary>'+form('account-deletion','<input type="hidden" name="operation" value="request">'+field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>')+field('Type DELETE to confirm','<input name="confirmation" required pattern="DELETE" autocomplete="off">'),'Submit deletion request')+'</details>');
}
export function authView(page,allowSignup){
 const back='<a class="auth-back" href="#signin"><span aria-hidden="true">←</span> Back to sign in</a>';
 if(page==='verify-resend')return authFrame('Resend verification email','Enter the email used for your account.',form('verify-resend',field('Email',emailInput),'Send verification email'),{actions:back});
  if(page==='recover')return authFrame('Reset your password','Enter your account email and we’ll send you a secure reset link.',form('recover',field('Email',emailInput),'Send reset link'),{actions:back});
 if(page==='reset')return authFrame('Choose a new password','Use at least 12 characters.',form('reset-password',field('New password','<input name="password" type="password" autocomplete="new-password" minlength="12" required>'),'Update password'));
 if(page==='signup'&&allowSignup)return authFrame('Create your account','Verify your email, then create or join a workspace.',form('public-signup',field('Your name','<input name="name" autocomplete="given-name" maxlength="60" required>')+field('Email',emailInput)+field('Password','<input name="password" type="password" autocomplete="new-password" minlength="12" required aria-describedby="signup-password-help">')+'<p id="signup-password-help" class="caption auth-hint">Use at least 12 characters.</p>','Create account'),{actions:back});
 return null;
}
export function scopeWorkspaceLinks(root,workspace,state){
 for(const anchor of root.querySelectorAll('a[href^="#"]')){
  const href=anchor.getAttribute('href'),route=href.slice(1);
  if(anchor.classList.contains('brand')){anchor.href='#home';continue;}
  if(route==='todos'){anchor.href='#personal';continue;}
  if(['home','workspaces','personal','profile','create-workspace','invitations','join-workspace','signup','signin','recover','reset','verify-resend'].includes(route))continue;
  try{anchor.href=workspaceRoute(workspace,route);}catch{}
 }
 const header=root.querySelector('.topbar');
 if(header){header.classList.add('has-workspace-picker');header.querySelector('.profile')?.insertAdjacentHTML('beforebegin',workspacePicker(state));}
}
