// Render showcase images from the application's actual view components.
// The only data in these pictures is the fictional fixture below. No credentials,
// authenticated sessions, production queries or app startup code are used.
import {mkdir,stat,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createServer} from 'vite';
import {chromium as browserType} from 'playwright-core';
import chromium from '@sparticuz/chromium';
import assert from 'node:assert/strict';

const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});
let browser;
try{
 await server.listen();
 const base='http://127.0.0.1:'+server.httpServer.address().port;
 browser=await browserType.launch({executablePath:await chromium.executablePath(),args:chromium.args.filter(arg=>arg!=='--single-process')});
 // Verify the actual built app can paint before either external CSS or JS
 // is available. All requests are intercepted; no production login is used.
 const launchContext=await browser.newContext({viewport:{width:390,height:820},deviceScaleFactor:1});
 let releaseAssets;const assetGate=new Promise(resolve=>{releaseAssets=resolve;});
 try{
  const html=await readFile(resolve('dist/index.html'),'utf8');
  const origin='https://startup-test.invalid';
  await launchContext.route('**/*',async route=>{
   if(route.request().url()===origin+'/')return route.fulfill({contentType:'text/html',body:html});
   if(/\.(?:css|js)(?:$|\?)/.test(route.request().url()))await assetGate;
   await route.abort().catch(()=>{});
  });
  const page=await launchContext.newPage();
  await page.addInitScript(()=>{
   const match=window.matchMedia.bind(window);
   window.matchMedia=query=>query==='(display-mode: standalone)'?{matches:true,addEventListener(){}}:match(query);
   window.introEvents=[];
   for(const name of ['animationstart','animationend'])document.addEventListener(name,event=>{
    if(event.target.id==='launch-overlay'&&event.animationName==='launch-dismiss'){
     const el=event.target,style=getComputedStyle(el);
     window.introEvents.push({name,elapsed:event.elapsedTime,background:style.backgroundImage,height:el.getBoundingClientRect().height,viewport:innerHeight});
    }
   },true);
  });
  await page.goto(origin+'/',{waitUntil:'commit'});
  await page.waitForFunction(()=>window.introEvents?.some(e=>e.name==='animationend'),undefined,{polling:50,timeout:15000});
  const events=await page.evaluate(()=>window.introEvents);
  assert.equal(events[0].name,'animationstart');
  assert.match(events[0].background,/radial-gradient/);
  assert.ok(events[0].height>=events[0].viewport-1);
  assert.equal(events.at(-1).elapsed,1.5);
  assert.equal(await page.locator('#launch-overlay').count(),0);
  assert.equal(await page.locator('#app').evaluate(el=>getComputedStyle(el).visibility),'visible');
  assert.ok(await page.locator('.launch-wait').isVisible());
  assert.ok(await page.locator('link[data-app-style][media="print"]').count()>0);
  console.log('PWA 1.5-second intro and loading fallback passed with CSS and JavaScript requests held');
 }finally{releaseAssets();await launchContext.close();}
 const out=resolve('dist/showcase');await mkdir(out,{recursive:true});
 for(const [kind,filename,width,height] of [['week','week-desktop.jpg',1240,840],['progress','reviews-desktop.jpg',1240,770],['todos','todos-mobile.jpg',390,820]]){
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce'});
  try{
   // Do not allow any request to the Internet, including Supabase.
   await context.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
   const page=await context.newPage();
   await page.goto(base+'/about.html');
   await page.setContent('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="'+base+'/app/style.css"></head><body><div id="app"></div></body></html>');
   await page.evaluate(async({base,kind})=>{
    const {weekPage,progress,todos,shell}=await import(base+'/app/views.js');
    const {scopeWorkspaceLinks}=await import(base+'/app/account-views.js');
    const {lagosWeek,moveWeek,moveDays}=await import(base+'/app/week.js');
    const week=lagosWeek(),owner='00000000-0000-4000-8000-000000000001',partner='00000000-0000-4000-8000-000000000002',workspace='00000000-0000-4000-8000-000000000003';
    const annual=[{id:'goal-1',owner_id:owner,title:'Build a consistent learning habit',year:Number(week.slice(0,4))}];
    const monthly=[{id:'monthly-1',owner_id:owner,annual_goal_id:'goal-1',title:'Finish one online course',month:week.slice(0,7)+'-01'},{id:'monthly-2',owner_id:owner,annual_goal_id:'goal-1',title:'Make time to read',month:week.slice(0,7)+'-01'}];
    const priority=(id,title,status,slot,start=week,goal='monthly-1',blocker='')=>({id,owner_id:owner,title,status,slot,week_start:start,monthly_goal_id:goal,blocker});
    const priorities=[priority('p1','Finish the next course module','done',1),priority('p2','Practice for 30 minutes','on_track',2),priority('p3','Read two chapters','blocked',3,week,'monthly-2','Busy evenings'),...[-3,-2,-1].flatMap((delta,i)=>[priority('a'+i,'Practice session','done',1,moveWeek(week,delta)),priority('b'+i,'Weekly reading',i===0?'on_track':'done',2,moveWeek(week,delta))])];
    const sampleTodos=[{id:'todo1',title:'Pick up groceries',created_at:'2026-01-03T08:00:00Z',completed_at:null},{id:'todo2',title:'Reply to the project email',created_at:'2026-01-02T08:00:00Z',completed_at:null},{id:'todo3',title:'Book a dentist appointment',created_at:'2026-01-01T08:00:00Z',completed_at:null},{id:'todo4',title:'Prepare next week’s budget',created_at:'2026-01-01T08:00:00Z',completed_at:'2026-01-02T08:00:00Z'}];
    const state={user:{id:owner},workspaceId:workspace,workspaces:[{id:workspace,label:'Personal growth',partner_name:'Sam',position:1}],invitations:[],week,scope:'own',weekScope:'own',todoSearch:'',data:{membership:{workspace_id:workspace,display_name:'Alex'},partner:{name:'Sam',position:1},annual,monthly,priorities,todos:sampleTodos,habits:[{id:'h1',owner_id:owner,title:'Read for 15 minutes',ticks:7},{id:'h2',owner_id:partner,title:'Morning walk',ticks:3}],schedule:[],checkins:[{id:'c1',owner_id:owner,kind:'wednesday',week_start:week,body:'A steady start to the week.'}],responses:[],plans:[{id:'a1',timeline:'weekly',period:week,title:'Sunday planning walk',state:'agreed',proposer:owner,scheduled_for:moveDays(week,6)}],reviews:[],preferences:null,notices:[{id:'n1',title:'A note from Sam',body:'You’ve got this!',created_at:'2026-01-02T08:00:00Z',read_at:null}],links:[],detail:null,history:[],decisions:[],eventRows:[],quarterPriorities:priorities}};
    const view=kind==='week'?weekPage:kind==='progress'?progress:todos;
    const root=document.getElementById('app');root.innerHTML=shell(state,kind,view(state));scopeWorkspaceLinks(root,workspace,state);
    await document.fonts.ready;
   },{base,kind});
   await page.locator('.layout').waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'Showcase has horizontal overflow: '+kind);
   await page.screenshot({path:resolve(out,filename),type:'jpeg',quality:88,animations:'disabled'});
   assert.ok((await stat(resolve(out,filename))).size>5000);
   console.log('Generated fictional '+kind+' showcase: '+filename);
  }finally{await context.close();}
 }
 // Smoke-test the public showcase in the same Chromium session, using the real
 // generated images and CSS. Do not start a production-authenticated session.
 for(const width of [320,390,768,1440]){
  const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1,reducedMotion:'reduce'});
  try{
   await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base)return route.abort();
    if(/^\/showcase\/(week-desktop|reviews-desktop|todos-mobile)\.jpg$/.test(url.pathname))return route.fulfill({path:resolve(out,url.pathname.split('/').pop()),contentType:'image/jpeg'});
    return route.continue();
   });
   const page=await context.newPage();
   await page.goto(base+'/about.html');
   const nav=page.locator('.nav-actions');
   assert.deepEqual(await nav.locator('a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),['#how-it-works','#features','/#signup']);
   const {parseRoute}=await import('../app/workspace-routes.js');
   for(const a of await page.locator('a.button').all()){
    const href=await a.getAttribute('href');
    assert.ok(href.startsWith('/#'));
    const parsed=parseRoute(new URL(href,base).hash);
    assert.ok(!parsed.invalid&&['signup','signin','invitations'].includes(parsed.page));
    const contrast=()=>a.evaluate(el=>{
     const rgb=s=>s.match(/[\d.]+/g).map(Number);
     const lum=values=>values.slice(0,3).map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
     const fg=rgb(getComputedStyle(el).color);let bgNode=el,bg;
     while(bgNode){bg=rgb(getComputedStyle(bgNode).backgroundColor);if(bg.length<4||bg[3]>0)break;bgNode=bgNode.parentElement;}
     const vals=[lum(fg),lum(bg)].sort((a,b)=>b-a);return (vals[0]+.05)/(vals[1]+.05);
    });
    assert.ok(await contrast()>=4.5,'Default CTA contrast at '+width+': '+href);
    await a.hover();
    assert.ok(await contrast()>=4.5,'Hovered CTA contrast at '+width+': '+href);
    await page.mouse.move(0,0);
    await a.focus();
    assert.ok(await contrast()>=4.5,'Focused CTA contrast at '+width+': '+href);
    await a.evaluate(el=>el.blur());
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'Welcome horizontal overflow at '+width);
   assert.ok(await page.locator('main p').evaluateAll(ps=>ps.every(p=>p.textContent.trim().split(/\s+/).length<=30)),'Welcome copy exceeds 30 words');
   for(const img of await page.locator('main img').all()){await img.scrollIntoViewIfNeeded();await img.evaluate(el=>el.decode());assert.ok(await img.evaluate(el=>el.naturalWidth>0));}
   for(const hash of ['#how-it-works','#features']){await nav.locator('a[href="'+hash+'"]').click();assert.equal(new URL(page.url()).hash,hash);assert.equal(await page.locator(hash).count(),1);}
   console.log('Welcome responsive, image, link, copy and CTA contrast checks passed: '+width+'px');
  }finally{await context.close();}
 }
}finally{await browser?.close();await server.close();}
