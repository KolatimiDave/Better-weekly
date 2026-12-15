import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readEmailProof,verifyEmailProof} from '../app/branded-auth-model.js';
const token='a'.repeat(64);
test('Branded verification parses only a single well-formed token and supported email flow',()=>{
  for(const type of ['email','recovery'])assert.deepEqual(readEmailProof('#type='+type+'&token_hash='+token),{token_hash:token,type});
  for(const fragment of ['', '#type=email&token_hash=short','#type=invite&token_hash='+token,
    '#type=email&type=recovery&token_hash='+token,'#type=email&token_hash='+token+'&token_hash='+token]){
    assert.equal(readEmailProof(fragment),null);
  }
  assert.deepEqual(readEmailProof('#type=email&token_hash='+token+'&redirect_to=https://untrusted.test'),{type:'email',token_hash:token});
});
test('Branded verification delegates once to Supabase and rejects incomplete or failed sessions',async()=>{
  const proof={token_hash:token,type:'recovery'};
  const calls=[];
  const client={auth:{verifyOtp:async input=>{calls.push(input);return {data:{session:{},user:{id:'fixture'}}};}}};
  assert.deepEqual(await verifyEmailProof(client,proof),{type:'recovery',userId:'fixture'});
  assert.deepEqual(calls,[proof]);
  await assert.rejects(verifyEmailProof(client,null));
  await assert.rejects(verifyEmailProof({auth:{verifyOtp:async()=>({error:new Error('expired')})}},proof));
  await assert.rejects(verifyEmailProof({auth:{verifyOtp:async()=>({data:{user:{id:'fixture'}}})}},proof));
});
