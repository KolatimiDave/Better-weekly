import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateCode,normalizeCode,normalizeEmail,inviteDigest} from '../supabase/functions/accountability/invite-model.mjs';
test('Invitation codes preserve the agreed two-letter four-digit format',()=>{
 for(let i=0;i<2000;i++)assert.match(generateCode(),/^[A-Z]{2}-[0-9]{4}$/);
 assert.equal(normalizeCode(' od-1839 '),'OD-1839');
 for(const invalid of ['K7XM-P4RW-9TQF','A-1234','AB1234','AB-12345','AB-ABCD',null])assert.equal(normalizeCode(invalid),null);
 assert.equal(normalizeEmail(' Test@Example.com '),'test@example.com');
});
test('Short codes use a keyed, email-bound and domain-separated digest',async()=>{
 const key='a'.repeat(64),other='b'.repeat(64),code='OD-1839',email='one@example.test';
 const digest=await inviteDigest(key,email,code);
 assert.match(digest,/^[0-9a-f]{64}$/);
 assert.equal(await inviteDigest(key,' ONE@example.test ','od-1839'),digest);
 assert.notEqual(await inviteDigest(key,'two@example.test',code),digest);
 assert.notEqual(await inviteDigest(other,email,code),digest);
 await assert.rejects(inviteDigest('short',email,code));
});
