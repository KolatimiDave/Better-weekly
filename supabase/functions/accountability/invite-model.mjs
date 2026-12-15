// Staged v2 invitation format: two uppercase letters, hyphen, four digits.
export function normalizeCode(input) {
 const value=typeof input==='string'?input.trim().toUpperCase():'';
 return /^[A-Z]{2}-[0-9]{4}$/.test(value)?value:null;
}
export function normalizeEmail(input) {
 const value=typeof input==='string'?input.trim().toLowerCase():'';
 return value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)?value:null;
}
function uniform(n,random) {
 const b=new Uint8Array(1);
 do { random(b); } while(b[0]>=256-256%n);
 return b[0]%n;
}
export function generateCode(random=b=>crypto.getRandomValues(b)) {
 return String.fromCharCode(65+uniform(26,random),65+uniform(26,random))+'-'+Array.from({length:4},()=>uniform(10,random)).join('');
}
export async function inviteDigest(secret,email,code) {
 const address=normalizeEmail(email),normalized=normalizeCode(code);
 if(typeof secret!=='string'||secret.length<43||!address||!normalized)throw new Error('Invalid invitation credentials');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const digest=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode('better-weekly-invite-v2\0'+address+'\0'+normalized));
 return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
}

// Transition only: existing admin-issued short codes used SHA256(email:code).
// New codes always use the secret-keyed HMAC above.
export async function legacyInviteDigest(email,code){
 const address=normalizeEmail(email),normalized=normalizeCode(code);
 if(!address||!normalized)throw new Error('Invalid invitation');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(address+':'+normalized));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
