import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recentlyPasswordAuthenticated} from '../supabase/functions/accountability/account-security.mjs';
test('Sensitive account requests require recent password authentication, not token refresh time',()=>{
 const now=Date.parse('2026-12-15T04:00:00Z'),seconds=now/1000;
 const token=claims=>'header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.signature';
 const valid={sub:'alice',session_id:'session',amr:[{method:'password',timestamp:seconds-30}]};
 assert.equal(recentlyPasswordAuthenticated(token(valid),'alice',now),true);
 assert.equal(recentlyPasswordAuthenticated(token(valid),'bob',now),false);
 assert.equal(recentlyPasswordAuthenticated(token({...valid,iat:seconds,amr:[{method:'password',timestamp:seconds-600}]}),'alice',now),false);
 assert.equal(recentlyPasswordAuthenticated(token({...valid,amr:[{method:'otp',timestamp:seconds}]}),'alice',now),false);
 assert.equal(recentlyPasswordAuthenticated('malformed','alice',now),false);
});
