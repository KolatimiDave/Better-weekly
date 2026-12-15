import {authFrame} from './views.js';
import {workspaceRoute} from './workspace-routes.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const btn=(title,attrs='',style='')=>'<button type="button" class="btn '+style+'" '+attrs+'>'+esc(title)+'</button>';
const field=(title,html)=>'<label>'+esc(title)+html+'</label>';
const form=(mode,html,title)=>'<form data-form="'+mode+'">'+html+'<button class="btn" type="submit">'+esc(title)+'</button></form>';
const card=(title,html)=>'<section class="panel"><h2>'+esc(title)+'</h2>'+html+'</section>';
const emailInput='<input name="email" type="email" autocomplete="email" required maxlength="254">';
const codeInput='<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" pattern="[A-Za-z]{2}-[0-9]{4}" placeholder="OD-1839" maxlength="7" required>';
export function accountShell(state,content){
 const route=location.hash.slice(1),nav=(href,label,active)=>'<a href="#'+href+'"'+(active?' aria-current="page"':'')+'>'+label+'</a>';
 return '<div class="account-layout"><header class="account-header"><a class="brand" href="#home"><span class="mark" aria-hidden="true"></span>Better Weekly</a><nav aria-label="Account navigation">'+nav('home','Workspaces',!['personal','profile'].includes(route))+nav('personal','To-do',route==='personal')+nav('profile','Profile',route==='profile')+'</nav><div class="account-header-actions">'+btn('Install app','data-install-app','text install-app')+btn('Sign out','data-action="signout"','text')+'</div></header><main id="content" class="account-content" tabindex="-1"><div id="live-banners"></div>'+content+'</main></div>';
}
export function accountHome(state){
 const workspaces=state.workspaces??[],profile=state.personal?.profile;
 const manage=(w,op,label,style='text')=>btn(label,'data-action="workspace-manage" data-id="'+esc(w.id)+'" data-value="'+op+'"',style);
 const cards=workspaces.filter(w=>!w.ended_at&&!w.archived_at).map(w=>'<article class="workspace-tile"><div class="workspace-tile-heading"><span class="workspace-letter" aria-hidden="true">'+esc((w.partner_name||w.label||'W').slice(0,1).toUpperCase())+'</span><div><h3>'+esc(w.label)+'</h3><p class="caption">'+esc(w.partner_name?'With '+w.partner_name:(w.invite_pending?'Invitation pending':'Waiting for partner'))+'</p></div></div><a class="btn quiet" href="'+workspaceRoute(w.id)+'">Open workspace</a>'+
 (!w.partner_name&&w.position===1?'<details><summary>Manage invitation</summary>'+form('invite-rotate','<input type="hidden" name="workspace" value="'+esc(w.id)+'">'+field('Partner email',emailInput),'Generate new code')+(w.invite_pending?btn('Revoke unused invitation','data-action="invite-revoke" data-id="'+esc(w.id)+'"','text danger'):'')+'</details>':'')+'<details><summary>Manage workspace</summary>'+form('workspace-rename','<input type="hidden" name="workspace" value="'+esc(w.id)+'">'+field('Workspace name','<input name="label" maxlength="80" required value="'+esc(w.label)+'">'),'Rename')+manage(w,'archive','Archive for me')+manage(w,'end','End relationship','text danger')+(w.partner_name?manage(w,'block','End and block partner','text danger'):'')+'</details></article>').join('');
 const archived=workspaces.filter(w=>w.archived_at&&!w.ended_at).map(w=>'<article class="workspace-tile"><h3>'+esc(w.label)+'</h3><p class="caption">Archived for you</p>'+manage(w,'restore','Restore workspace','quiet')+'</article>').join('');
 const ended=workspaces.filter(w=>w.ended_at).map(w=>'<article class="workspace-tile"><h3>'+esc(w.label)+'</h3><p class="caption">Relationship ended</p>'+(w.blocked?manage(w,'unblock','Unblock future invitations'):'')+'</article>').join('');
 const receipt=state.inviteReceipt,active=workspaces.filter(w=>!w.archived_at&&!w.ended_at);
 return '<header class="heading account-intro"><p class="account-eyebrow">YOUR SPACE</p><h1>Your accountability</h1><p class="caption">'+(active.length?'Keep each relationship and its progress in its own workspace.':'Get started by creating a workspace or joining someone who invited you.')+'</p></header>'+
 '<div class="account-summary"><div><span>Signed in as</span><strong>'+esc(profile?.display_name??'Member')+'</strong></div><div><span>Workspaces</span><strong>' +workspaces.filter(w=>!w.archived_at&&!w.ended_at).length+'</strong></div><div><span>Open personal to-dos</span><strong>'+((state.personal?.todos??[]).filter(t=>!t.completed_at).length)+'</strong></div></div>'+
 (receipt?card('Your invitation code','<p class="caption">Share only with the intended recipient. This code can be used once and expires after seven days. It will not be shown again after a reload.</p><div class="invite-code" aria-label="Invitation code">'+esc(receipt.code)+'</div><div class="actions">'+btn('Copy code','data-action="invite-copy"','quiet')+btn('Share invitation','data-action="invite-share"')+btn('Email invitation','data-action="invite-email"','quiet')+'</div>'):'')+
 '<section class="account-workspaces"><h2>Your workspaces</h2>'+(cards?'<div class="workspace-tiles">'+cards+'</div>':'<div class="account-empty"><span class="workspace-letter" aria-hidden="true">+</span><div><strong>No workspaces yet</strong><p class="caption">Create your first relationship below, or enter an invitation code. Your personal to-dos are available now.</p></div></div>')+'</section>'+
 (archived?'<section class="account-workspaces"><h2>Archived workspaces</h2><div class="workspace-tiles">'+archived+'</div></section>':'')+(ended?'<section class="account-workspaces"><h2>Ended relationships</h2><div class="workspace-tiles">'+ended+'</div></section>':'')+
 '<div class="split account-onboarding">'+card('Create workspace','<p class="caption">Start a separate space for an accountability partner. They’ll join using your invitation.</p>'+form('workspace-create',field('Workspace name','<input name="label" required maxlength="80" placeholder="Career growth">')+field('Partner email',emailInput),'Create & generate code'))+
 card('Join workspace',state.joinPreview?'<p class="caption">You have been invited by <strong>'+esc(state.joinPreview.inviter_name)+'</strong> to <strong>'+esc(state.joinPreview.label)+'</strong>. Only records in this workspace will be shared.</p>'+form('workspace-join','<p class="caption">Confirm this relationship.</p>','Confirm and join')+btn('Use a different code','data-action="join-cancel"','text'):('<p class="caption">Have a code from your partner? Preview the invitation before joining.</p>'+form('workspace-preview',field('Invitation code',codeInput),'Preview invitation')))+'</div>';
}
export function profileView(state){
 return '<header class="heading"><h1>Your profile</h1><p class="caption">Your identity is shared across your accountability workspaces. Your personal to-dos remain private.</p></header>'+
 card('Personal details',form('profile-name',field('Display name','<input name="name" maxlength="60" required value="'+esc(state.personal?.profile?.display_name)+'">')+'<p class="caption">'+esc(state.user?.email??'')+'</p>','Save name'))+
 card('Password',form('account-password',field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>')+field('New password','<input type="password" name="password" autocomplete="new-password" minlength="12" required>'),'Change password'))+
 (state.allowEmailChange?card('Email address',form('account-email',field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>')+field('New email',emailInput),'Request email change')):'')+
 card('Your data','<p class="caption">Download your profile, private to-dos and records you authored, including ended relationships. Partner private data, shared collaborative records and credentials are excluded.</p>'+btn('Export my data','data-action="account-export"','quiet'))+
 card('Account deletion',state.deletion?.state==='pending'?'<p class="caption">Your deletion request is pending processing. Your account remains active until the administrator completes it.</p>'+form('account-deletion','<input type="hidden" name="operation" value="cancel">'+field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>'),'Cancel deletion request'):'<p class="caption">Request permanent deletion of your account. Export your data first. The administrator will securely process the request, including connected services and retained shared records, under the <a href="/privacy.html">privacy policy</a>. This does not immediately delete your account.</p><details><summary>Request account deletion</summary>'+form('account-deletion','<input type="hidden" name="operation" value="request">'+field('Current password','<input type="password" name="current_password" autocomplete="current-password" required>')+field('Type DELETE to confirm','<input name="confirmation" required pattern="DELETE" autocomplete="off">'),'Submit deletion request')+'</details>');
}
export function authView(page,allowSignup){
 const back='<a class="auth-back" href="#signin"><span aria-hidden="true">←</span> Back to sign in</a>';
 if(page==='recover')return authFrame('Reset your password','Enter your account email and we’ll send you a secure reset link.',form('recover',field('Email',emailInput),'Send reset link'),{actions:back});
 if(page==='reset')return authFrame('Choose a new password','Use at least 12 characters.',form('reset-password',field('New password','<input name="password" type="password" autocomplete="new-password" minlength="12" required>'),'Update password'));
 if(page==='signup'&&allowSignup)return authFrame('Create your account','Verify your email, then create or join a workspace.',form('public-signup',field('Your name','<input name="name" autocomplete="given-name" maxlength="60" required>')+field('Email',emailInput)+field('Password','<input name="password" type="password" autocomplete="new-password" minlength="12" required aria-describedby="signup-password-help">')+'<p id="signup-password-help" class="caption auth-hint">Use at least 12 characters.</p>','Create account'),{actions:back});
 return null;
}
export function scopeWorkspaceLinks(root,workspace){
 for(const anchor of root.querySelectorAll('a[href^="#"]')){
  const href=anchor.getAttribute('href'),route=href.slice(1);
  if(anchor.classList.contains('brand')){anchor.href='#home';continue;}
  if(route==='todos'){anchor.href='#personal';continue;}
  if(['home','workspaces','personal','profile','signup','signin','recover','reset'].includes(route))continue;
  try{anchor.href=workspaceRoute(workspace,route);}catch{}
 }
 const header=root.querySelector('.topbar');
 if(header){const link=document.createElement('a');link.className='btn quiet workspace-switch';link.href='#home';link.textContent='Switch workspace';header.insertBefore(link,header.querySelector('.profile'));}
}
