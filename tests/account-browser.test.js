import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {chromium as browserType} from 'playwright-core';
import chromium from '@sparticuz/chromium';
import {createServer} from 'vite';
const api='https://accountability-fixture.supabase.co';
const users=new Map(['alex','sam','jordan'].map(name=>[name+'@example.test',{id:randomUUID(),display_name:name[0].toUpperCase()+name.slice(1)}]));
const spaces=new Map(),goals=[],todos=[],invites=[],notes=[],preferences=new Map(),personalLists=new Map(),taskReceipts=new Set();
// Make the asynchronous directory and snapshot requests predictably slower
// than a user's navigation. The editor must not appear until data is ready.
const latency=()=>new Promise(resolve=>setTimeout(resolve,350));
let browser,server;
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const token=id=>encode({alg:'HS256',typ:'JWT'})+'.'+encode({exp:Math.floor(Date.now()/1000)+3600,sub:id})+'.test';
before(async()=>{
 process.env.VITE_SUPABASE_URL=api;process.env.VITE_SUPABASE_PUBLISHABLE_KEY='test-key';process.env.VITE_MULTI_WORKSPACE='true';process.env.VITE_SELF_SERVICE_ENABLED='true';
 server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});await server.listen();
 browser=await browserType.launch({executablePath:await chromium.executablePath(),args:chromium.args.filter(arg=>arg!=='--single-process')});
});
after(async()=>{await browser?.close();await server?.close();});
async function fixture(route){
 const req=route.request(),url=new URL(req.url()),headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS'};
 const send=(json,status=200)=>route.fulfill({json,status,headers});
 if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
 if(url.pathname==='/auth/v1/token'){
  const input=req.postDataJSON(),user=users.get(input.email);
  if(!user)return send({message:'Invalid credentials'},400);
  return send({access_token:token(user.id),refresh_token:'test-refresh',token_type:'bearer',expires_in:3600,user:{id:user.id,email:input.email,email_confirmed_at:'2026-12-01T12:00:00Z',aud:'authenticated',role:'authenticated',user_metadata:{bw_onboarding_v1:user.onboarding===false?null:'done'}}});
 }
 if(url.pathname==='/auth/v1/signup'){const input=req.postDataJSON();return send({id:randomUUID(),email:input.email,identities:[{}],aud:'authenticated',role:'authenticated'});}
 if(url.pathname==='/auth/v1/recover')return send({});
 if(url.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers});
 const jwt=req.headers().authorization?.split(' ')[1],id=jwt?JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).sub:null;
 const user=[...users.values()].find(x=>x.id===id);if(!user)return send({message:'Unauthorized'},401);
 const input=req.method()==='POST'||req.method()==='PATCH'?req.postDataJSON():{};
 if(url.pathname==='/auth/v1/user'&&req.method()==='PUT'){
  const body=req.postDataJSON();if(body.data?.bw_onboarding_v1==='done')user.onboarding=true;
  return send({id,email:[...users.entries()].find(([,u])=>u.id===id)?.[0],email_confirmed_at:'2026-12-01T12:00:00Z',aud:'authenticated',role:'authenticated',user_metadata:{bw_onboarding_v1:user.onboarding===false?null:'done'}});
 }
 if(url.pathname==='/functions/v1/accountability'){
  const address=[...users.entries()].find(([,u])=>u.id===id)?.[0];
  const eligible=i=>i.status==='pending'&&spaces.get(i.workspace)?.members.length===1&&i.issuer!==id&&(i.email===address||(i.kind==='link'&&i.token===input.linkToken));
  if(input.action==='list-v3'){
   await latency();
   const incoming=invites.filter(eligible).map(i=>({id:i.id,workspace_id:i.workspace,label:spaces.get(i.workspace).label,inviter_name:[...users.values()].find(u=>u.id===i.issuer).display_name,kind:i.kind,expires_at:i.expires_at}));
   const outgoing=[...spaces.values()].map(w=>invites.filter(i=>i.workspace===w.id&&i.issuer===id).at(-1)).filter(Boolean).map(i=>({id:i.id,workspace_id:i.workspace,email:i.email,kind:i.kind,status:i.status,email_status:i.email_status,expires_at:i.expires_at}));
   return send({workspaces:[...spaces.values()].filter(w=>w.members.includes(id)).map(w=>({id:w.id,label:w.label,position:w.members.indexOf(id)+1,display_name:user.display_name,partner_name:[...users.values()].find(x=>x.id===w.members.find(m=>m!==id))?.display_name??null,invite_pending:invites.some(i=>i.workspace===w.id&&i.status==='pending')})),invitations:incoming,outgoing,link_found:incoming.some(i=>i.kind==='link')});
  }
  if(input.action==='create-v3'){
   const w={id:randomUUID(),label:input.label,members:[id]};spaces.set(w.id,w);return send({workspace_id:w.id});
  }
  if(input.action==='invite-email-v3'||input.action==='invite-link-v3'){
   const w=spaces.get(input.workspaceId);
   if(!w||w.members[0]!==id||w.members.length!==1)return send({error:'unavailable'});
   if(input.email===address)return send({error:'invalid_input'});
   for(const i of invites.filter(i=>i.workspace===w.id&&i.status==='pending'))i.status='revoked';
   const kind=input.action==='invite-email-v3'?'email':'link';
   const invite={id:randomUUID(),issuer:id,kind,email:kind==='email'?input.email:null,token:randomBytes(32).toString('hex'),workspace:w.id,status:'pending',expires_at:'2026-12-22T00:00:00Z',email_status:kind==='email'?'accepted':null};
   invites.push(invite);
   return send({workspace_id:w.id,invite_id:invite.id,expires_at:invite.expires_at,...(kind==='link'?{link:base()+'/#invite/'+invite.token}:{email_delivery:'accepted'})});
  }
  if(input.action==='respond-v3'){
   const invite=invites.find(i=>i.id===input.inviteId&&eligible(i));
   if(!invite)return send({error:'invalid_invite'});
   if(input.operation==='decline'){invite.status='declined';return send({workspace_id:invite.workspace,declined:true});}
   invite.status='accepted';spaces.get(invite.workspace).members.push(id);return send({workspace_id:invite.workspace,joined:true});
  }
  if(input.action==='revoke'){
   const w=spaces.get(input.workspaceId);if(!w||w.members[0]!==id)return send({error:'unavailable'});
   for(const i of invites.filter(i=>i.workspace===w.id&&i.status==='pending'))i.status='revoked';return send({revoked:true});
  }
  if(input.action==='manage'){
   const w=spaces.get(input.workspaceId);
   if(!w?.members.includes(id))return send({error:'forbidden'},403);
   if(input.operation==='rename'){w.label=input.label;return send({ok:true});}
   return send({error:'unavailable'});
  }
  return send({error:'unavailable'});
 }
 if(url.pathname==='/rest/v1/rpc/workspace_action'&&input.action==='nudge'){
  const w=spaces.get(input.payload.workspace_id);
  if(!w?.members.includes(id)||w.members.length!==2)return send({code:'42501'},403);
  notes.push({workspace_id:w.id,sender_id:id,recipient_id:w.members.find(m=>m!==id),body:input.payload.note});return send(true);
 }
 if(url.pathname==='/rest/v1/rpc/personal_snapshot')return send({profile:{user_id:id,display_name:user.display_name},todos:todos.filter(t=>t.owner_id===id),todo_lists:[...(personalLists.get(id)??[])],revision:0});
 if(url.pathname==='/rest/v1/rpc/sync_workspace_edit'){
  const m=input.mutation,key=id+':'+m.id;if(taskReceipts.has(key))return send(true);
  if(!m.action.startsWith('todo-'))return send({code:'23514'},400);
  let row=todos.find(t=>t.id===m.target&&t.owner_id===id);
  if(!row&&m.action==='todo-add'){row={id:m.target,owner_id:id,created_at:m.editedAt,completed_at:null,priority:'normal',steps:[],repeat_rule:'none'};todos.push(row);}
  if(!row)return send({code:'23514'},400);
  Object.assign(row,m.values);
  if(row.list_name){if(!personalLists.has(id))personalLists.set(id,new Set());personalLists.get(id).add(row.list_name);}
  taskReceipts.add(key);return send(true);
 }
 if(url.pathname==='/rest/v1/rpc/manage_personal_todo_list'){
  const {p_action,p_old,p_name}=input;if(!personalLists.has(id))personalLists.set(id,new Set());const lists=personalLists.get(id);
  if(p_action==='create'){if(lists.has(p_name))return send({code:'23505'},409);lists.add(p_name);}
  else if(!lists.has(p_old))return send({code:'23514'},400);
  else if(p_action==='rename'){lists.delete(p_old);lists.add(p_name);for(const t of todos.filter(t=>t.owner_id===id&&t.list_name===p_old))t.list_name=p_name;}
  else if(p_action==='delete'){lists.delete(p_old);for(const t of todos.filter(t=>t.owner_id===id&&t.list_name===p_old))t.list_name=null;}
  return send(true);
 }
 if(url.pathname==='/rest/v1/daily_todos'&&req.method()==='DELETE'){const index=todos.findIndex(t=>t.owner_id===id&&t.id===url.searchParams.get('id')?.slice(3));if(index<0)return send({code:'42501'},403);const [row]=todos.splice(index,1);return send({id:row.id});}
 if(url.pathname==='/rest/v1/rpc/workspace_snapshot_v2'){
  await latency();
  const w=spaces.get(input.p_workspace);if(!w?.members.includes(id))return send({code:'42501'},403);
  const partner=[...users.values()].find(x=>x.id===w.members.find(m=>m!==id));
  return send({membership:{workspace_id:w.id,display_name:user.display_name},revision:0,annual:goals.filter(g=>g.workspace_id===w.id),monthly:[],priorities:[],checkins:[],responses:[],todos:todos.filter(t=>t.owner_id===id),partner:{name:partner?.display_name??null,position:w.members.indexOf(id)+1},habits:[],schedule:[],plans:[],reviews:[],preferences:preferences.get(id+':'+w.id)??null,notices:[],links:[],detail:null,history:[],decisions:[],eventRows:[],quarterPriorities:[]});
 }
 if(url.pathname==='/rest/v1/workspace_change_signals')return send([{revision:0}]);
 if(url.pathname==='/rest/v1/workspace_preferences'&&['POST','PATCH'].includes(req.method())){
   const workspace=input.workspace_id??[...spaces.values()].find(w=>preferences.get(id+':'+w.id)?.id===url.searchParams.get('id')?.slice(3))?.id;
   if(!spaces.get(workspace)?.members.includes(id))return send({code:'42501'},403);
   const key=id+':'+workspace,row={id:randomUUID(),...preferences.get(key),...input};preferences.set(key,row);return send({id:row.id},201);
  }
 if(url.pathname==='/rest/v1/annual_goals'&&req.method()==='POST'){
  if(input.owner_id!==id||!spaces.get(input.workspace_id)?.members.includes(id))return send({code:'42501'},403);
  const row={...input,id:randomUUID()};goals.push(row);return send({id:row.id},201);
 }
 if(url.pathname==='/rest/v1/daily_todos'&&req.method()==='POST'){
  if(input.owner_id!==id)return send({code:'42501'},403);
  const row={...input,id:randomUUID(),created_at:new Date().toISOString(),completed_at:null};todos.push(row);return send({id:row.id},201);
 }
 return send({message:'Unhandled fixture request'},400);
}
const base=()=> 'http://127.0.0.1:'+server.httpServer.address().port;
async function open(email,viewport){
 const context=await browser.newContext({viewport});await context.route(api+'/**',fixture);const page=await context.newPage();page.setDefaultTimeout(12000);
 await page.goto(base());await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'Your accountability'}).waitFor();return page;
}
const section=(page,name)=>page.locator('section').filter({has:page.getByRole('heading',{name,exact:true})});
async function create(page,label){
 await page.getByRole('link',{name:'Create a workspace',exact:true}).click();
 const form=section(page,'Create workspace');await form.getByLabel('Workspace name').fill(label);
 assert.equal(await form.getByLabel('Partner email').count(),0);
 await form.getByRole('button',{name:'Create workspace',exact:true}).click();
 await page.getByRole('heading',{name:'Workspace settings',exact:true}).waitFor();
 assert.equal(await page.locator('.active-workspace-name').innerText(),label);
 assert.ok((await page.getByText('Waiting for partner',{exact:true}).count())>=1);
}
async function issueEmail(page,email){
 await section(page,'Invite your partner').getByLabel('Partner email').fill(email);
 await page.getByRole('button',{name:'Send invitation',exact:true}).click();
 await page.getByText('Invitation sent. They can accept after verifying their email.',{exact:true}).waitFor();
}
async function goHome(page){
 await page.locator('.workspace-picker summary').click();
 await page.locator('.workspace-picker').getByRole('link',{name:'All workspaces',exact:true}).click();
 await page.getByRole('heading',{name:'Your accountability'}).waitFor();
}
async function join(page,label){
 await page.getByRole('heading',{name:'Invitations',exact:true}).waitFor();
 const invite=section(page,label);
 await invite.getByRole('button',{name:'Accept invitation',exact:true}).click();
 await page.getByRole('heading',{name:'This week'}).waitFor();
 assert.equal(await page.locator('.active-workspace-name').innerText(),label);
}
test('Email invitations and single-use links create isolated accountability workspaces',async()=>{
 const alex=await open('alex@example.test',{width:1152,height:860});
 const sam=await open('sam@example.test',{width:375,height:812});
 const jordan=await open('jordan@example.test',{width:375,height:812});
 for(const page of [alex,sam,jordan]){
  assert.equal(new URL(page.url()).hash,'#home');
  await page.getByText('No workspaces yet',{exact:true}).waitFor();
  assert.equal(await page.locator('form[data-form="workspace-create"],form[data-form="workspace-preview"]').count(),0);
  assert.equal(await page.locator('.account-summary').count(),0);
  assert.equal(await page.locator('.personal-shortcut').count(),1);
  assert.equal(await page.getByRole('heading',{name:'Workspace setup'}).count(),0);
  assert.equal(await page.getByRole('navigation',{name:'Account navigation'}).getByRole('link',{name:'Workspaces'}).getAttribute('aria-current'),'page');
  assert.equal(await page.getByRole('navigation',{name:'Account navigation'}).locator('a[href="/privacy.html"],a[href="/terms.html"]').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }

 await create(alex,'Career');
 await issueEmail(alex,'sam@example.test');
 await sam.reload();
 await sam.getByRole('link',{name:'View invitations',exact:true}).click();
 await join(sam,'Career');
 // A fresh PWA launch opens the sole active workspace, but the directory remains accessible.
 await sam.goto(base());
 await sam.getByRole('heading',{name:'This week'}).waitFor();
 assert.equal(await sam.locator('.active-workspace-name').innerText(),'Career');
 await goHome(sam);
 await sam.locator('.workspace-tile').getByRole('link',{name:'Open workspace'}).click();
 await sam.getByRole('heading',{name:'This week'}).waitFor();
 await goHome(alex);
 await create(alex,'Fitness');
 await alex.getByRole('button',{name:'Generate invitation link',exact:true}).click();
 const share=alex.getByRole('textbox',{name:'Invitation link',exact:true});
 await share.waitFor();const link=await share.inputValue();
 assert.match(link,/#invite\/[0-9a-f]{64}$/);
 await jordan.goto(link);
 await jordan.getByRole('heading',{name:'Invitations',exact:true}).waitFor();
 assert.equal(new URL(jordan.url()).hash,'#invitations');
 const fitnessFixture=[...spaces.values()].find(w=>w.label==='Fitness');
 assert.equal(fitnessFixture.members.length,1);
 await join(jordan,'Fitness');
 assert.equal(fitnessFixture.members.length,2);
 await alex.goto(base());
 await alex.getByRole('heading',{name:'Your accountability'}).waitFor();
 assert.equal(await alex.locator('.workspace-tile').count(),2);
 await alex.getByRole('button',{name:'Sign out',exact:true}).count();
 const tile=label=>alex.locator('.workspace-tile').filter({has:alex.getByRole('heading',{name:label,exact:true})});
 await tile('Career').getByRole('link',{name:'Open workspace'}).click();
 await alex.getByRole('heading',{name:'This week'}).waitFor();
 // The refresh action belongs to the heading, not the three-way week navigator.
 for(const page of [alex,sam]){
  const title=page.locator('.week-heading-row h1'),refresh=page.getByRole('button',{name:'Refresh week',exact:true});
  await refresh.waitFor();assert.equal(await refresh.innerText(),'');
  assert.equal(await refresh.locator('svg').count(),1);
  const nav=page.getByRole('group',{name:'Choose week'});
  assert.deepEqual(await nav.locator('button').allTextContents(),['‹ Previous','This week','Next ›']);
  const [a,b,c]=await Promise.all([title.boundingBox(),refresh.boundingBox(),nav.boundingBox()]);
  assert.ok(b.x>a.x+a.width-1&&Math.abs(a.y+a.height/2-b.y-b.height/2)<3);
  assert.ok(c.y>=a.y+a.height&&b.width>=44);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }
 const refresh=alex.getByRole('button',{name:'Refresh week',exact:true});
 await refresh.click();
 await alex.getByText('Up to date.',{exact:true}).waitFor();
 assert.equal(await refresh.locator('svg').count(),1);
 assert.equal(await refresh.isEnabled(),true);

 await alex.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Goals',exact:true}).click();
 const annual=section(alex,'Add an annual goal');await annual.locator('details>summary').click();await annual.getByLabel('Goal',{exact:true}).fill('Career goal only');
 // Wait past the delayed snapshot. A stale editor would lose the typed value.
 await latency();assert.equal(await annual.getByLabel('Goal',{exact:true}).inputValue(),'Career goal only');
 await annual.getByRole('button',{name:'Add annual goal',exact:true}).click();await alex.locator('.goal strong').filter({hasText:/^Career goal only$/}).waitFor();
 assert.equal(goals.filter(g=>g.title==='Career goal only'&&g.workspace_id===[...spaces.values()].find(w=>w.label==='Career').id).length,1);
 const picker=alex.locator('.workspace-picker');
 await picker.locator('summary').click();
 assert.equal(await picker.evaluate(el=>el.open),true);
 assert.equal(await picker.locator('.workspace-option[aria-current]').innerText().then(s=>s.includes('Career')),true);
 assert.equal(await picker.locator('.active-workspace-name').innerText(),'Career');
 assert.equal(await picker.locator('.workspace-gear').count(),2);
 assert.equal(await picker.getByRole('link',{name:'Manage Fitness',exact:true}).innerText(),'');
 assert.deepEqual(await picker.locator('.picker-actions a').allTextContents(),['↗ Invitations','+ Create a workspace']);
 await alex.keyboard.press('Escape');assert.equal(await picker.evaluate(el=>el.open),false);
 await picker.locator('summary').click();await alex.getByRole('heading',{name:'Goals',exact:true}).click();assert.equal(await picker.evaluate(el=>el.open),false);
 await picker.locator('summary').click();
 await picker.getByRole('link',{name:'Manage Fitness',exact:true}).click();
 await alex.getByRole('heading',{name:'Workspace settings',exact:true}).waitFor();
 const fitness=[...spaces.values()].find(w=>w.label==='Fitness').id;
 assert.equal(new URL(alex.url()).hash,'#w/'+fitness+'/workspace-settings');
 assert.equal(await picker.locator('.active-workspace-name').innerText(),'Fitness');
 assert.equal(await alex.getByLabel('Workspace name').inputValue(),'Fitness');
 assert.equal(await alex.getByRole('heading',{name:'Danger zone'}).count(),1);
 await alex.getByLabel('Workspace name').fill('Fitness updated');
 await alex.getByRole('button',{name:'Save name',exact:true}).click();
 await alex.getByText('Workspace renamed.',{exact:true}).waitFor();
 assert.equal(await picker.locator('.active-workspace-name').innerText(),'Fitness updated');
 assert.equal(spaces.get(fitness).label,'Fitness updated');
 assert.equal([...spaces.values()].filter(w=>w.label==='Career').length,1);
 await alex.getByLabel('Workspace name').fill('Fitness');
 await alex.getByRole('button',{name:'Save name',exact:true}).click();
 await alex.getByText('Workspace renamed.',{exact:true}).waitFor();
 await picker.locator('summary').click();
 await picker.locator('.workspace-option').filter({hasText:'Fitness'}).click();
 await alex.getByRole('heading',{name:'This week'}).waitFor();
 assert.equal(new URL(alex.url()).hash,'#w/'+[...spaces.values()].find(w=>w.label==='Fitness').id+'/week');
 await alex.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Goals',exact:true}).click();const annualEditor=section(alex,'Add an annual goal');await annualEditor.locator('details>summary').click();await annualEditor.getByLabel('Goal',{exact:true}).waitFor();
 assert.equal(await alex.getByText('Career goal only',{exact:true}).count(),0);
 await alex.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Inbox',exact:true}).click();
 await alex.getByRole('heading',{name:'Inbox',exact:true}).waitFor();
 assert.equal(await alex.locator('form[data-form="workspace-action"]:has(input[value="nudge"])').count(),0);
 await alex.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Week',exact:true}).click();
 await alex.getByRole('heading',{name:'This week'}).waitFor();
 const nudge=alex.locator('#quick-nudge');
 await nudge.locator('summary').waitFor();
 assert.equal(await nudge.evaluate(el=>el.open),false);
 assert.equal(await nudge.locator('summary strong').innerText(),'Quick nudge');
 assert.ok((await nudge.locator('summary').innerText()).includes('Jordan'));
 await nudge.locator('summary').click();
 await nudge.getByLabel('Note',{exact:true}).fill('Fitness note');
 await nudge.getByRole('button',{name:'Send nudge',exact:true}).click();
 await alex.getByText('Note sent to your partner.',{exact:true}).waitFor();
 assert.deepEqual(notes,[{workspace_id:fitness,sender_id:users.get('alex@example.test').id,recipient_id:users.get('jordan@example.test').id,body:'Fitness note'}]);
 const career=[...spaces.values()].find(w=>w.label==='Career').id;
 await jordan.goto(base()+'/#w/'+career+'/workspace-settings');await jordan.getByRole('heading',{name:'Your accountability'}).waitFor();
 assert.equal(await jordan.getByText('Career goal only',{exact:true}).count(),0);
 await picker.locator('summary').click();
 await picker.getByRole('link',{name:'Create a workspace',exact:true}).click();
 await alex.getByRole('heading',{name:'Create workspace',exact:true}).waitFor();
 assert.equal(await alex.getByRole('heading',{name:'Invitations',exact:true}).count(),0);
 await alex.getByRole('link',{name:'All workspaces',exact:true}).click();
 await alex.getByRole('heading',{name:'Your accountability'}).waitFor();
 await alex.getByRole('navigation',{name:'Account navigation'}).getByRole('link',{name:'To-do',exact:true}).click();
 await alex.getByRole('heading',{name:'Daily to-do'}).waitFor();
 await alex.getByLabel('New to-do').fill('Private personal task');await alex.getByRole('button',{name:'Add task',exact:true}).click();await alex.locator('.task-row-title').filter({hasText:/^Private personal task$/}).waitFor();await alex.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
 assert.equal(todos.filter(t=>t.title==='Private personal task'&&t.owner_id===users.get('alex@example.test').id).length,1);
 const mobileNudge=sam.locator('#quick-nudge');
 await mobileNudge.locator('summary').waitFor();
 await mobileNudge.locator('summary').click();
 assert.equal(await mobileNudge.getByLabel('Note',{exact:true}).isVisible(),true);
 assert.equal(await sam.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await mobileNudge.locator('summary').click();
 const mobilePicker=sam.locator('.workspace-picker');
 await mobilePicker.locator('summary').click();
 const bounds=await mobilePicker.locator('.workspace-menu').boundingBox();
 assert.ok(bounds.x>=0&&bounds.x+bounds.width<=375);
 assert.equal(await mobilePicker.locator('.active-workspace-name').innerText(),'Career');
 assert.ok((await mobilePicker.getByRole('link',{name:'Manage Career',exact:true}).boundingBox()).width>=40);
 await mobilePicker.getByRole('link',{name:'Invitations',exact:true}).click();
 await sam.getByRole('heading',{name:'Invitations',exact:true}).waitFor();
 await sam.getByRole('heading',{name:'No pending invitations',exact:true}).waitFor();
 assert.equal(await sam.getByRole('heading',{name:'Create workspace',exact:true}).count(),0);
 await sam.getByRole('link',{name:'All workspaces',exact:true}).click();
 await sam.getByRole('heading',{name:'Your accountability'}).waitFor();
 await alex.context().close();await sam.context().close();await jordan.context().close();
});

test('An invitation sent before registration appears after the verified account signs in, and decline keeps the space open',async()=>{
 users.set('new-owner@example.test',{id:randomUUID(),display_name:'New owner'});
 const owner=await open('new-owner@example.test',{width:1100,height:850});
 let recipient;
 try{
  assert.equal(users.has('later@example.test'),false);
  await create(owner,'Later signup');
  await issueEmail(owner,'later@example.test');
  assert.equal([...spaces.values()].find(w=>w.label==='Later signup').members.length,1);
  // The mock adds the verified identity only after issuance, matching delayed signup.
  users.set('later@example.test',{id:randomUUID(),display_name:'Later user'});
  recipient=await open('later@example.test',{width:375,height:812});
  await recipient.getByRole('link',{name:'View invitations',exact:true}).click();
  await recipient.getByRole('heading',{name:'Invitations',exact:true}).waitFor();
  await section(recipient,'Later signup').getByRole('button',{name:'Decline',exact:true}).click();
  await recipient.getByRole('heading',{name:'No pending invitations',exact:true}).waitFor();
  assert.equal([...spaces.values()].find(w=>w.label==='Later signup').members.length,1);
  await owner.reload();
  await owner.getByRole('heading',{name:'Workspace settings',exact:true}).waitFor();
  assert.ok((await section(owner,'Invite your partner').innerText()).includes('Declined'));
  await issueEmail(owner,'later@example.test');
  await recipient.reload();await join(recipient,'Later signup');
  assert.equal([...spaces.values()].find(w=>w.label==='Later signup').members.length,2);
 }finally{await owner.context().close();await recipient?.context().close();}
});

test('Production-mode settings checks retain scroll, open sections and unsaved preferences without reloading workspace',async()=>{
 users.set('ux-owner@example.test',{id:randomUUID(),display_name:'UX owner'});
 const page=await open('ux-owner@example.test',{width:1280,height:720});
 let requests=0,statusRequests=0,delivery='accepted',failStatus=false;
 try{
  await create(page,'UX test');
  await page.context().route(api+'/**',async route=>{
   const request=route.request(),url=new URL(request.url());
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS'};
   const send=json=>route.fulfill({json,headers});
   if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(url.pathname.endsWith('/rpc/workspace_snapshot_v2'))requests++;
   if(url.pathname.endsWith('/rpc/email_delivery_status')){statusRequests++;await latency();if(failStatus)return route.fulfill({json:{message:'Fixture service temporarily unavailable'},status:503,headers});return send({ready:true,test_status:delivery,test_at:'2026-12-17T10:30:00Z'});}
   if(url.pathname.endsWith('/rpc/test_email_delivery_v2')){delivery='pending';return send(null);}
   if(url.pathname.endsWith('/rpc/push_application_key'))return send(null);
   if(url.pathname.endsWith('/google-calendar'))return send({ready:true,connected:true,lastSync:'2026-12-17T10:00:00Z',eventTypes:['wednesday','friday','sunday','activities','quarter'],reminderMinutes:10});
   return fixture(route);
  });
  await page.getByRole('link',{name:'Schedule and notifications'}).click();
  const email=section(page,'Email reminders'),schedule=section(page,'Individual check-in schedules').locator('details').first();
  await email.getByRole('button',{name:'Check delivery status'}).waitFor();
  await schedule.locator('summary').click();
  await schedule.getByLabel('Time in Lagos').fill('18:35');
  const whatsapp=section(page,'Default reminders').getByLabel('Partner’s WhatsApp number');
  await whatsapp.fill('+2348000000000');
  const check=email.getByRole('button',{name:'Check delivery status'});
  await check.scrollIntoViewIfNeeded();const scroll=await page.evaluate(()=>scrollY),baseline=requests;
  await check.click();
  await page.locator('#announcement').getByText('Status checked: accepted by the email provider. Inbox delivery is not confirmed.',{exact:true}).waitFor();
  assert.equal(requests,baseline);
  assert.ok(statusRequests>=2);
  assert.equal(await schedule.evaluate(el=>el.open),true);
  assert.equal(await schedule.getByLabel('Time in Lagos').inputValue(),'18:35');
  assert.equal(await whatsapp.inputValue(),'+2348000000000');
  assert.ok(Math.abs(await page.evaluate(()=>scrollY)-scroll)<100);
  assert.equal(await email.getByText('Accepted by email provider',{exact:true}).count(),1);
  assert.match(await email.innerText(),/Last test:|ux-owner@example.test/);
  await email.getByRole('button',{name:'Send test email'}).click();
  await email.getByText('Delivery pending',{exact:true}).waitFor();
  delivery='accepted';
  await email.getByText('Accepted by email provider',{exact:true}).waitFor({timeout:18000});
  assert.equal(await whatsapp.inputValue(),'+2348000000000');
  // A settings save triggers the general refresh path; unrelated dirty inputs survive.
  await schedule.getByRole('button',{name:'Save this schedule'}).click();
  await page.locator('#announcement').getByText('Check-in schedule saved.',{exact:true}).waitFor();
  assert.equal(await schedule.evaluate(el=>el.open),true);
  assert.equal(await schedule.getByLabel('Time in Lagos').inputValue(),'18:35');
  assert.equal(await whatsapp.inputValue(),'+2348000000000');
  assert.ok(requests>baseline);
  failStatus=true;await email.getByRole('button',{name:'Check delivery status'}).click();
  await page.locator('#announcement').getByRole('alert').waitFor();
  assert.equal(await whatsapp.inputValue(),'+2348000000000');
  assert.equal(await schedule.getByLabel('Time in Lagos').inputValue(),'18:35');
  failStatus=false;
  await page.setViewportSize({width:820,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize({width:320,height:740});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 }finally{await page.context().close();}
});

test('Five-step onboarding pauses without a workspace, saves scoped preferences and persists completion',async()=>{
 const email='welcome@example.test',id=randomUUID();users.set(email,{id,display_name:'Welcome user',onboarding:false});
 const context=await browser.newContext({viewport:{width:375,height:680}});await context.route(api+'/**',fixture);
 const page=await context.newPage();page.setDefaultTimeout(12000);
 try{
  await page.goto(base());await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill('fixture-password');await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const guide=page.locator('.welcome-guide[open]');
  await guide.getByRole('heading',{name:'Your accountability spaces'}).waitFor();
  assert.equal(await guide.getByText('Step 1 of 5',{exact:true}).count(),1);
  await guide.getByRole('button',{name:'Next',exact:true}).click();await guide.getByRole('heading',{name:'One personal to-do list'}).waitFor();
  await guide.getByRole('button',{name:'Back',exact:true}).click();await guide.getByRole('heading',{name:'Your accountability spaces'}).waitFor();
  await guide.getByRole('button',{name:'Next',exact:true}).click();await guide.getByRole('button',{name:'Next',exact:true}).click();
  await guide.getByRole('heading',{name:'Your weekly rhythm'}).waitFor();
  assert.match(await guide.innerText(),/Quick nudge[\s\S]*straight to their Inbox/);
  assert.ok(await guide.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().bottom<=innerHeight+1));
  await guide.getByRole('button',{name:'Next',exact:true}).click();
  await guide.getByRole('button',{name:'Choose a workspace'}).click();
  await page.getByRole('heading',{name:'Create workspace'}).waitFor();
  assert.equal(await guide.count(),0);
  await page.getByLabel('Workspace name').fill('Welcome workspace');
  await page.getByRole('button',{name:'Create workspace',exact:true}).click();
  await guide.getByRole('heading',{name:'Set your reminders'}).waitFor();
  assert.equal(await guide.getByLabel('In-app',{exact:true}).isChecked(),true);
  assert.equal(await guide.getByLabel('Push notifications',{exact:true}).isChecked(),true);
  assert.equal(await guide.getByLabel('Email',{exact:true}).isChecked(),false);
  await guide.getByLabel('Default reminder time (Lagos)').fill('18:15');
  await guide.getByLabel('Email',{exact:true}).check();
  await guide.getByRole('button',{name:'Save and continue'}).click();
  await guide.getByRole('heading',{name:'Enable push notifications'}).waitFor();
  const workspace=[...spaces.values()].find(w=>w.label==='Welcome workspace').id;
  assert.equal(preferences.get(id+':'+workspace).reminder_time,'18:15');
  assert.deepEqual(preferences.get(id+':'+workspace).channels,['in_app','push','email']);
  await guide.getByRole('button',{name:'Finish for now'}).click();
  await guide.waitFor({state:'hidden'});
  await page.waitForFunction(key=>localStorage.getItem(key)==='done','better-weekly:bw_onboarding_v1:'+id);
  await page.reload();await page.getByRole('heading',{name:'Workspace settings',exact:true}).waitFor();
  assert.equal(await guide.count(),0);
  // Replay from account menu without changing stored preferences.
  await page.locator('.profile summary').click();
  await page.getByRole('button',{name:'Welcome guide',exact:true}).click();
  await guide.getByRole('heading',{name:'Your accountability spaces'}).waitFor();
  await page.setViewportSize({width:1280,height:800});
  assert.ok(await guide.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth));
  async function advanceToFinal(){
   for(let i=0;i<3;i++)await guide.getByRole('button',{name:'Next',exact:true}).click();
   await guide.getByRole('button',{name:'Skip this step'}).click();
   await guide.getByRole('heading',{name:'Enable push notifications'}).waitFor();
   assert.match(await guide.innerText(),/After onboarding/);
   assert.equal(await guide.getByText('Step 5 of 5',{exact:true}).count(),1);
  }
  await advanceToFinal();
  await guide.getByRole('button',{name:'Finish & install app'}).click();
  await page.getByRole('dialog',{name:'Install Better Weekly'}).waitFor();
  assert.equal(await guide.count(),0);
  await page.getByRole('dialog',{name:'Install Better Weekly'}).getByRole('button',{name:'Close'}).click();
  await page.locator('.profile summary').click();
  await page.getByRole('button',{name:'Welcome guide',exact:true}).click();
  await advanceToFinal();
  await guide.getByRole('button',{name:'Set up Google Calendar'}).click();
  await page.getByRole('heading',{name:'Settings',exact:true}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.classList.contains('settings-calendar'));
  assert.equal(new URL(page.url()).hash,'#w/'+workspace+'/settings');
  assert.equal(await guide.count(),0);
  assert.deepEqual(preferences.get(id+':'+workspace).channels,['in_app','push','email']);
 }finally{await context.close();}
});

test('Multi-workspace registration uses verified signup and the recovery form',async()=>{
 const context=await browser.newContext();await context.route(api+'/**',fixture);
 try{
  const page=await context.newPage();page.setDefaultTimeout(12000);
  await page.goto(base()+'/#signup');
  await page.getByRole('heading',{name:'Create your account'}).waitFor();
  assert.equal(await page.getByLabel('Invite code').count(),0);
  await page.getByLabel('Your name').fill('Release fixture');
  await page.getByLabel('Email',{exact:true}).fill('release@example.test');
  await page.getByLabel('Password',{exact:true}).fill('fixture-password');
  await page.getByRole('button',{name:'Create account',exact:true}).click();
  await page.getByText('Check your email to verify your account.',{exact:true}).waitFor();
  await page.goto(base()+'/#recover');
  await page.getByRole('heading',{name:'Reset your password'}).waitFor();
  await page.getByLabel('Email',{exact:true}).fill('release@example.test');
  await page.getByRole('button',{name:'Send reset link',exact:true}).click();
  await page.getByText('If the address is registered, a recovery link will be sent.',{exact:true}).waitFor();
 }finally{await context.close();}
});

test('Disabled self-service signup cannot fall back to the legacy invitation form',async()=>{
 const previous=process.env.VITE_SELF_SERVICE_ENABLED;
 let disabledServer,context;
 try{
  process.env.VITE_SELF_SERVICE_ENABLED='false';
  disabledServer=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});await disabledServer.listen();
  context=await browser.newContext();await context.route(api+'/**',fixture);
  const page=await context.newPage();page.setDefaultTimeout(12000);
  await page.goto('http://127.0.0.1:'+disabledServer.httpServer.address().port+'/#signup');
  await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Invite code').count(),0);
  assert.equal(await page.locator('form[data-form="signup"],form[data-form="public-signup"]').count(),0);
  assert.equal(await page.locator('a[href="#signup"]').count(),0);
  await page.getByRole('link',{name:'Forgot your password?'}).waitFor();
 }finally{
  await context?.close();await disabledServer?.close();
  if(previous===undefined)delete process.env.VITE_SELF_SERVICE_ENABLED;else process.env.VITE_SELF_SERVICE_ENABLED=previous;
 }
});

test('Branded email verification and recovery require explicit confirmation and never retain the token in the address bar',async()=>{
 const context=await browser.newContext();
 const calls=[];const fixtureUser={id:randomUUID(),email:'branded@example.test',aud:'authenticated',role:'authenticated'};
 await context.route(api+'/**',async route=>{
   const req=route.request(),url=new URL(req.url());
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS'};
   const send=(json,status=200)=>route.fulfill({json,status,headers});
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   calls.push({path:url.pathname,method:req.method(),body:req.postDataJSON()});
   if(url.pathname==='/auth/v1/verify')return send({access_token:token(fixtureUser.id),refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user:fixtureUser});
   if(url.pathname==='/auth/v1/user')return send(fixtureUser);
   if(url.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers});
   return send({message:'Unexpected fixture call'},400);
 });
 try{
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const hash='a'.repeat(64);
  await page.goto(base()+'/auth/confirm/#type=email&token_hash='+hash);
  await page.getByRole('button',{name:'Verify email address',exact:true}).waitFor();
  assert.equal(new URL(page.url()).hash,'');
  assert.equal(calls.length,0);
  await page.getByRole('button',{name:'Verify email address',exact:true}).click();
  await page.getByRole('heading',{name:'Email verified',exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/auth/v1/verify').length,1);
  assert.equal(calls.find(c=>c.path==='/auth/v1/verify').body.type,'email');
  await page.goto(base()+'/auth/confirm/?fresh=1#type=recovery&token_hash='+hash);
  await page.getByRole('button',{name:'Continue to password reset'}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/auth/v1/verify').length,1);
  assert.equal(new URL(page.url()).hash,'');
  await page.getByRole('button',{name:'Continue to password reset'}).click();
  await page.getByRole('heading',{name:'Choose a new password'}).waitFor();
  await page.getByLabel('New password',{exact:true}).fill('fixture-password-new');
  await page.getByLabel('Confirm new password',{exact:true}).fill('fixture-password-mismatch');
  await page.getByRole('button',{name:'Update password'}).click();
  await page.getByText('Use at least 12 characters and make sure both passwords match.').waitFor();
  assert.equal(calls.filter(c=>c.path==='/auth/v1/user'&&c.method==='PUT').length,0);
  await page.getByLabel('Confirm new password',{exact:true}).fill('fixture-password-new');
  await page.getByRole('button',{name:'Update password'}).click();
  await page.getByRole('heading',{name:'Password updated',exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/auth/v1/verify').length,2);
  assert.equal(calls.filter(c=>c.path==='/auth/v1/user'&&c.method==='PUT').length,1);
 }finally{await context.close();}
});

test('Auth screens have direct navigation, full-width primary actions and legal links last on desktop and mobile',async()=>{
 for(const viewport of [{width:1280,height:800},{width:360,height:640}]){
  const context=await browser.newContext({viewport});await context.route(api+'/**',fixture);
  try{
   const page=await context.newPage();page.setDefaultTimeout(12000);
   await page.goto(base()+'/#signin');
   await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
   const card=page.locator('.auth-card'),form=card.locator('form[data-form="signin"]');
   const layout=await card.evaluate(el=>{
    const bottom=el.querySelector('form').getBoundingClientRect().bottom;
    const actions=el.querySelector('.auth-actions').getBoundingClientRect();
    const footer=document.querySelector('.auth-footer').getBoundingClientRect();
    const submit=el.querySelector('button[type=submit]').getBoundingClientRect();
    const input=el.querySelector('input').getBoundingClientRect();
    return {ordered:bottom<=actions.top&&actions.bottom<=footer.top,fullWidth:Math.abs(submit.width-input.width)<2,overflow:document.documentElement.scrollWidth>innerWidth};
   });
   assert.deepEqual(layout,{ordered:true,fullWidth:true,overflow:false});
   await form.getByLabel('Email',{exact:true}).fill('alex@example.test');
   await form.getByLabel('Password',{exact:true}).fill('fixture-password');
   await card.getByRole('link',{name:'Forgot your password?'}).click();
   await page.getByRole('heading',{name:'Reset your password'}).waitFor();
   assert.equal(await page.locator('#confirm-action[open]').count(),0);
   await page.getByLabel('Email',{exact:true}).fill('alex@example.test');
   await page.getByRole('link',{name:'Back to sign in'}).click();
   await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
   assert.equal(await page.locator('#confirm-action[open]').count(),0);
   await page.getByRole('link',{name:'Create account',exact:true}).click();
   await page.getByRole('heading',{name:'Create your account'}).waitFor();
   await page.getByLabel('Your name').fill('Unsubmitted name');
   await page.getByRole('link',{name:'Back to sign in'}).click();
   await page.getByRole('heading',{name:'Sign in',exact:true}).waitFor();
   assert.equal(await page.locator('#confirm-action[open]').count(),0);
  }finally{await context.close();}
 }
});

test('Branded confirmation page has compact headings and full-width actions on desktop and mobile',async()=>{
 for(const viewport of [{width:1280,height:800},{width:360,height:640}]){
  const context=await browser.newContext({viewport});
  try{
   const page=await context.newPage();
   await page.goto(base()+'/auth/confirm/#type=recovery&token_hash='+'a'.repeat(64));
   await page.getByRole('heading',{name:'Reset your password',exact:true}).waitFor();
   await page.getByRole('button',{name:'Continue to password reset'}).waitFor();
   assert.equal(await page.getByRole('link',{name:'Back to sign in'}).getAttribute('href'),'/#signin');
   const layout=await page.locator('.auth-card').evaluate(el=>{
    const b=el.getBoundingClientRect(),button=el.querySelector('#verify-action').getBoundingClientRect(),title=el.querySelector('h1'),style=getComputedStyle(el);
    const width=b.width-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth);
    return {fullWidth:Math.abs(button.width-width)<2,compact:parseFloat(getComputedStyle(title).fontSize)<=36,overflow:document.documentElement.scrollWidth>innerWidth,footer:document.querySelector('.auth-footer').getBoundingClientRect().top>=b.bottom};
   });
   assert.deepEqual(layout,{fullWidth:true,compact:true,overflow:false,footer:true});
  }finally{await context.close();}
 }
});

async function openTaskSetting(sheet,key){const editor=sheet.locator('#task-editor-'+key);if(!await editor.evaluate(el=>el.open))await editor.locator('summary').click();assert.equal(await editor.evaluate(el=>el.open),true);}
async function chooseTaskView(page,view){
 await page.getByRole('button',{name:'Task menu',exact:true}).click();
 await page.locator('#todo-drawer button[data-action=todo-view]').filter({hasText:view}).first().click();
 await page.locator('#todo-drawer').waitFor({state:'detached'});
}
test('Task manager creates empty lists, schedules tasks, edits steps, filters, reorders and supports bulk changes on mobile',async()=>{
 const page=await open('jordan@example.test',{width:320,height:720}),owner=users.get('jordan@example.test').id;
 await page.getByRole('navigation',{name:'Account navigation'}).getByRole('link',{name:'To-do',exact:true}).click();
 await page.getByRole('heading',{name:'Daily to-do'}).waitFor();
 await page.getByRole('button',{name:'Task menu',exact:true}).click();
 const drawer=page.getByRole('dialog',{name:'Your tasks'});
 await drawer.getByRole('button',{name:'New list'}).click();await drawer.getByLabel('List name',{exact:true}).fill('Errands');
 await drawer.getByRole('button',{name:'Create list',exact:true}).click();
 await page.getByRole('heading',{name:'Errands',exact:true}).waitFor();assert.equal(personalLists.get(owner).has('Errands'),true);
 await page.getByLabel('New to-do').fill('Book appointment tomorrow at 4pm');await page.getByRole('button',{name:'Add task'}).click();
 await page.locator('.task-row-body').filter({hasText:'Book appointment'}).click();
 const sheet=page.getByRole('dialog',{name:'Task details'});
 assert.equal(await sheet.locator('.task-setting[open]').count(),0);
 assert.equal(await sheet.locator('[data-task-summary=due]').textContent().then(x=>x.includes('16:00')),true);
 await openTaskSetting(sheet,'due');
 assert.equal(await sheet.getByLabel('Time (WAT)').inputValue(),'16:00');
 await openTaskSetting(sheet,'list');
 assert.equal(await sheet.getByLabel('List',{exact:true}).inputValue(),'Errands');
 await openTaskSetting(sheet,'priority');await sheet.getByLabel('Priority',{exact:true}).selectOption('high');
 assert.equal(await sheet.locator('[data-task-summary=priority]').textContent(),'High');
 await openTaskSetting(sheet,'notes');await sheet.getByLabel('Notes',{exact:true}).fill('Call the office before leaving.');
 await openTaskSetting(sheet,'steps');await sheet.getByRole('button',{name:'Add step'}).click();await sheet.getByLabel('Step 1',{exact:true}).fill('Choose a date');
 await sheet.getByRole('button',{name:'Add step'}).click();await sheet.getByLabel('Step 2',{exact:true}).fill('Confirm the booking');
 await sheet.getByLabel('Step 1 completed',{exact:true}).check();
 await openTaskSetting(sheet,'repeat');await sheet.getByLabel('Repeat',{exact:true}).selectOption('custom');await sheet.getByLabel('Mon',{exact:true}).check();await sheet.getByLabel('Fri',{exact:true}).check();
 await openTaskSetting(sheet,'calendar');await sheet.getByLabel('Sync to connected Google Calendar').check();
 assert.equal(await sheet.locator('.task-setting[open]').count(),1);
 await sheet.getByRole('button',{name:'Save task',exact:true}).click();
 await sheet.waitFor({state:'detached'});await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
 let task=todos.find(t=>t.owner_id===owner&&t.title==='Book appointment');
 assert.equal(task.priority,'high');assert.deepEqual(task.repeat_days,[1,5]);assert.deepEqual(task.steps,[{title:'Choose a date',done:true},{title:'Confirm the booking',done:false}]);assert.equal(task.calendar_sync,true);
 await chooseTaskView(page,'Important');await page.locator('.task-row-body').filter({hasText:'Book appointment'}).waitFor();
 await page.getByRole('button',{name:'Search and sort'}).click();await page.getByLabel('Search tasks').fill('office before');
 assert.equal(await page.locator('.task-row').count(),1);await page.getByLabel('Search tasks').clear();
 await chooseTaskView(page,'Errands');
 await page.getByLabel('New to-do').fill('Pick up parcel');await page.getByRole('button',{name:'Add task'}).click();
 await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
 await page.getByLabel('Sort tasks').selectOption('manual');const first=page.locator('.task-row').first();
 await first.getByRole('button',{name:'Move down'}).click();await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
 assert.equal(await page.locator('.task-row-title').last().textContent(),'Pick up parcel');
 await page.getByRole('button',{name:'Select tasks'}).click();await page.getByRole('button',{name:'Select all'}).click();
 await page.locator('.task-bulk').getByRole('button',{name:'Tomorrow',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
 assert.equal(todos.filter(t=>t.owner_id===owner&&t.list_name==='Errands'&&t.due_date).length,2);
 await page.getByRole('button',{name:'Task menu',exact:true}).click();await drawer.getByRole('button',{name:'Rename list',exact:true}).click();
 await drawer.getByLabel('New list name').fill('Appointments');await drawer.getByRole('button',{name:'Rename list',exact:true}).click();
 await page.getByRole('heading',{name:'Appointments',exact:true}).waitFor();
 assert.equal(personalLists.get(owner).has('Errands'),false);assert.equal(todos.filter(t=>t.owner_id===owner&&t.list_name==='Appointments').length,2);
 await page.getByRole('button',{name:'Task menu',exact:true}).click();await drawer.getByRole('button',{name:'Delete list',exact:true}).click();
 await page.getByRole('dialog',{name:'Delete this list?'}).getByRole('button',{name:'Delete list',exact:true}).click();
 await page.getByRole('heading',{name:'All tasks',exact:true}).waitFor();
 assert.equal(todos.filter(t=>t.owner_id===owner&&t.list_name==='Appointments').length,0);
 const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,elements:[...document.querySelectorAll('body *')].map(el=>({tag:el.tagName,cls:String(el.className).slice(0,120),right:Math.round(el.getBoundingClientRect().right)})).filter(el=>el.right>innerWidth+1).slice(0,15)}));
 assert.ok(overflow.scroll<=overflow.width,JSON.stringify(overflow));
 await page.close();
});
test('Weak network stops account loading in about five seconds and opens the owner’s offline copy, then retries safely',async()=>{
 const page=await open('alex@example.test',{width:390,height:820}),owner=users.get('alex@example.test').id;
 const delayed='**/rest/v1/rpc/personal_snapshot';
 await page.route(delayed,async route=>{await new Promise(resolve=>setTimeout(resolve,8000));try{await route.fallback();}catch{}});
 const start=Date.now();await page.reload({waitUntil:'commit'});
 await page.getByText('Connection is weak',{exact:true}).waitFor({timeout:9000});
 assert.ok(Date.now()-start<9000,'Offline fallback exceeded the deadline tolerance');
 await page.getByRole('heading',{name:'Your accountability'}).waitFor();
 await page.getByRole('navigation',{name:'Account navigation'}).getByRole('link',{name:'To-do',exact:true}).click();
 await page.getByLabel('New to-do').fill('Weak connection offline task');await page.getByRole('button',{name:'Add task'}).click();
 await page.locator('.task-row-title').filter({hasText:'Weak connection offline task'}).waitFor();
 assert.equal(todos.filter(t=>t.owner_id===owner&&t.title==='Weak connection offline task').length,0);
 await page.unroute(delayed);await page.getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByText('Connection is weak',{exact:true}).waitFor({state:'hidden'});
 assert.equal(todos.filter(t=>t.owner_id===owner&&t.title==='Weak connection offline task').length,1);
 await page.close();
});

test('Task sheet keeps its footer separate from scrollable content and recognises natural-language reminders',async()=>{
 const owner=users.get('jordan@example.test').id;
 const old={id:randomUUID(),owner_id:owner,title:'Remind me to call a friend by 8am',created_at:new Date().toISOString(),completed_at:null};
 todos.push(old);
 const page=await open('jordan@example.test',{width:320,height:640});
 try{
  await page.getByRole('navigation',{name:'Account navigation'}).getByRole('link',{name:'To-do',exact:true}).click();
  await page.getByLabel('New to-do').fill('Remind me to check the invoice tomorrow at 8am');
  await page.locator('#todo-capture-hint').filter({hasText:/Reminder:/}).waitFor();
  await page.getByRole('button',{name:'Add task'}).click();
  await page.locator('.task-row-body').filter({hasText:'Check the invoice'}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
  const saved=todos.find(t=>t.owner_id===owner&&t.title==='Check the invoice');
  assert.equal(saved.due_time,'08:00');assert.ok(saved.reminder_at);
  await page.locator('.task-row-body').filter({hasText:old.title}).click();
  const sheet=page.getByRole('dialog',{name:'Task details'});
  assert.equal(await sheet.getByRole('button',{name:'Apply',exact:true}).count(),0);
  assert.equal(await sheet.locator('.task-setting[open]').count(),0);
  assert.equal(await sheet.locator('[data-task-summary=reminder]').textContent(),'At due time');
  assert.ok((await sheet.locator('[data-task-summary=due]').textContent()).includes('08:00'));
  assert.equal(old.title,'Remind me to call a friend by 8am');
  await openTaskSetting(sheet,'due');
  assert.equal(await sheet.getByLabel('Task name').inputValue(),'Call a friend');
  assert.equal(await sheet.getByLabel('Time (WAT)').inputValue(),'08:00');
  await openTaskSetting(sheet,'reminder');assert.ok(await sheet.getByLabel('Remind me (WAT)').inputValue());
  for(const viewport of [{width:320,height:640},{width:390,height:820},{width:1280,height:800}]){
   await page.setViewportSize(viewport);
   const geometry=await sheet.evaluate(el=>{
    const body=el.querySelector('.task-sheet-body'),footer=el.querySelector('.task-sheet-footer'),b=body.getBoundingClientRect(),f=footer.getBoundingClientRect();
    return {overlap:b.bottom>f.top+1,footerOutside:!el.contains(footer)||body.contains(footer),footerVisible:f.bottom<=innerHeight+1,scroll:body.scrollWidth<=body.clientWidth+1};
   });
   assert.deepEqual(geometry,{overlap:false,footerOutside:false,footerVisible:true,scroll:true});
   await openTaskSetting(sheet,'notes');await sheet.getByLabel('Notes',{exact:true}).scrollIntoViewIfNeeded();
   const visible=await sheet.getByLabel('Notes',{exact:true}).evaluate(el=>{const b=el.getBoundingClientRect(),f=document.querySelector('.task-sheet-footer').getBoundingClientRect();return b.bottom<=f.top+1;});
   assert.equal(visible,true);
  }
  await openTaskSetting(sheet,'due');await sheet.getByRole('button',{name:'Tomorrow',exact:true}).click();
  assert.equal(await sheet.locator('[data-task-summary=reminder]').textContent(),'At due time');
  await openTaskSetting(sheet,'reminder');assert.equal(await sheet.getByRole('button',{name:'At due time',exact:true}).isEnabled(),true);
  const due=await sheet.getByLabel('Due date').inputValue(),reminder=await sheet.getByLabel('Remind me (WAT)').inputValue();
  assert.equal(reminder,due+'T08:00');
  await sheet.getByRole('button',{name:'Save task',exact:true}).click();
  await sheet.waitFor({state:'detached'});await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
  assert.equal(old.title,'Call a friend');assert.equal(old.due_date,due);assert.ok(old.reminder_at);
  await page.locator('.task-row-body').filter({hasText:'Call a friend'}).click();
  await openTaskSetting(sheet,'due');await sheet.getByRole('button',{name:'Clear date',exact:true}).click();
  assert.equal(await sheet.locator('[data-task-summary=due]').textContent(),'Not set');
  assert.equal(await sheet.locator('[data-task-summary=reminder]').textContent(),'Off');
  await openTaskSetting(sheet,'reminder');assert.equal(await sheet.getByRole('button',{name:'At due time',exact:true}).isDisabled(),true);
  assert.equal(await sheet.getByRole('button',{name:'Clear reminder',exact:true}).isDisabled(),true);
  await sheet.getByRole('button',{name:'Save task',exact:true}).click();
  await sheet.waitFor({state:'detached'});await page.waitForFunction(()=>!document.querySelector('#new-todo')?.disabled);
  assert.equal(old.due_date,null);assert.equal(old.reminder_at,null);
 }finally{await page.close();}
});
