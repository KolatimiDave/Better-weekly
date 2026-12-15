import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {chromium as browserType} from 'playwright-core';
import chromium from '@sparticuz/chromium';
import {createServer} from 'vite';
const api='https://branded-auth-fixture.supabase.co';
let browser,server;
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const token=id=>encode({alg:'HS256',typ:'JWT'})+'.'+encode({exp:Math.floor(Date.now()/1000)+3600,sub:id})+'.test';
before(async()=>{
 process.env.VITE_SUPABASE_URL=api;process.env.VITE_SUPABASE_PUBLISHABLE_KEY='test-key';
 server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});await server.listen();
 browser=await browserType.launch({executablePath:await chromium.executablePath(),args:chromium.args.filter(arg=>arg!=='--single-process')});
});
after(async()=>{await browser?.close();await server?.close();});
const base=()=> 'http://127.0.0.1:'+server.httpServer.address().port;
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
