import test from 'node:test';
import assert from 'node:assert/strict';
import {runWorkspaceManagement,workspaceActions} from '../app/workspace-management.js';

for(const [operation,expectedTitle,expectedPending] of [
 ['archive','Archive workspace?','Archiving…'],
 ['restore','Restore workspace?','Restoring…'],
 ['end','End relationship?','Ending…'],
 ['block','End and block partner?','Ending and blocking…'],
 ['unblock','Unblock future invitations?','Unblocking…']
]){
 test(operation+' confirms before setting pending and saving',async()=>{
  const order=[];let resolve;
  const flow=runWorkspaceManagement(operation,{
   confirm:options=>{order.push('confirm');assert.equal(options.title,expectedTitle);assert.equal(options.label.includes('Updating'),false);return new Promise(r=>resolve=r);},
   pending:label=>{assert.equal(label,expectedPending);order.push('pending');},
   save:async()=>order.push('save'),
   refresh:async()=>{order.push('refresh');return true;},
   notify:label=>{assert.equal(label,workspaceActions[operation].success);order.push('notify');}
  });
  assert.deepEqual(order,['confirm']);resolve(true);assert.equal(await flow,true);
  assert.deepEqual(order,['confirm','pending','save','refresh','notify']);
 });
 test(operation+' cancel makes no request and never sets pending',async()=>{
  const unexpected=()=>assert.fail('Unexpected action after cancellation');
  assert.equal(await runWorkspaceManagement(operation,{confirm:async()=>false,pending:unexpected,save:unexpected,refresh:unexpected,notify:unexpected}),false);
 });
}
test('failed mutation does not refresh or announce success',async()=>{
 const unexpected=()=>assert.fail('Unexpected action after failed mutation');
 await assert.rejects(runWorkspaceManagement('archive',{confirm:async()=>true,pending:()=>{},save:async()=>{throw new Error('Network error');},refresh:unexpected,notify:unexpected}),/Network error/);
});
test('refresh failure cannot overwrite refresh error with success message',async()=>{
 await runWorkspaceManagement('restore',{confirm:async()=>true,pending:()=>{},save:async()=>{},refresh:async()=>false,notify:()=>assert.fail('Unexpected success')});
});
test('unknown operation is ignored',async()=>assert.equal(await runWorkspaceManagement('invalid',{}),false));
