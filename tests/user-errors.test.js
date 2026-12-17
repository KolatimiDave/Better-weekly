import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {friendlyError,userError} from '../app/user-errors.js';
const cases=[
 [new Error('Registration failed - push service error'),'push-on',true,/update your browser/i],
 [Object.assign(new Error('Registration failed - push service error'),{name:'AbortError'}),'push-onboarding',true,/update your browser/i],
 [Object.assign(new Error('provider internal'),{name:'NotAllowedError'}),'push-on',true,/allow them in your browser/i],
 [friendlyError('pushWorker'),'push-on',true,/close and reopen/i],
 [new Error('Failed to fetch'),'calendar-sync',true,/check your connection/i],
 [new Error('internal details'),'save',false,/reconnect/i],
 [Object.assign(new Error('Quota exceeded'),{name:'QuotaExceededError'}),'todo-add',false,/couldn’t save the edit locally/i],
 [{code:'23505',message:'constraint internal table'},'save',true,/refresh/i],
 [{code:'42501',message:'permission denied for table'},'workspace-manage',true,/permission/i],
 [{code:'PGRST301',message:'JWT internal'},'save',true,/sign in again/i],
 [{status:429,message:'rate limit details'},'signin',true,/too many attempts/i],
 [{code:'email_not_confirmed'},'signin',true,/verify your email/i],
 [{code:'invalid_credentials'},'signin',true,/email and password/i],
 [{code:'weak_password',message:'server details'},'public-signup',true,/stronger password/i],
 [{code:'otp_expired'},'reset-password',true,/recovery link/i],
 [{code:'invalid_invite'},'invite-respond',true,/invitation is expired/i],
 [{code:'already_connected'},'invite-link-v3',true,/already have a workspace/i],
 [new Error('Your three priority slots are full for this week.'),'save',true,/three priorities/i],
 [new Error('Plan changed: internal secret'),'save',true,/plan has changed/i],
 [friendlyError('calendarScope'),'calendar-connect',true,/dedicated calendar/i],
 [friendlyError('emailConfig'),'invite-send',true,/share an invitation link/i],
 [null,'priority-edit',true,/entries are still here/i]
];
for(const [error,context,online,expected] of cases)test('friendly '+context+' '+expected,()=>assert.match(userError(error,context,online),expected));
test('untrusted technical error text is never rendered across action contexts',()=>{
 const secret='PostgREST internal SQL SELECT bearer_token=SECRET https://internal.example';
 for(const context of ['save','signin','signup','public-signup','recover','verify-resend','push-on','push-off','push-test','push-onboarding','calendar-connect','calendar-preferences','email-test','email-status','invite-send','invite-share','account-export','workspace-manage','todo-complete','copy-recovery']){
  const message=userError({message:secret,details:secret,hint:secret},context);
  assert.equal(typeof message,'string');assert.ok(!message.includes('SECRET'));assert.ok(message.length>0);
 }
});
test('public auth does not expose account existence',()=>{
 for(const context of ['public-signup','recover','verify-resend']){
  const existing=userError({code:'user_already_exists'},context);
  assert.equal(existing,userError({code:'user_not_found'},context));
  assert.doesNotMatch(existing,/already exists|not found|registered/i);
 }
});
test('unexpected error keys never resolve to object prototype values',()=>{
 for(const key of ['constructor','toString','__proto__']){
  assert.equal(typeof userError({code:key,message:'internal'},'save'),'string');
  assert.equal(typeof userError(friendlyError(key),'save'),'string');
 }
});
test('UI boundaries use centralized formatting, never direct error.message',()=>{
 for(const path of ['main.js','onboarding.js']){
  const source=readFileSync(new URL('../app/'+path,import.meta.url),'utf8');
  assert.match(source,/userError\(/);
  assert.doesNotMatch(source,/\b(?:message|feedback)\s*\([^\n;]*error\?*\.message|resultMessage\s*=\s*error\.message/);
 }
});
