import {enhanceFields} from './ui-continuity.js';
import {createClient} from '@supabase/supabase-js';
import {readEmailProof,verifyEmailProof} from './branded-auth-model.js';

let proof = readEmailProof(location.hash);
// Remove the one-time token before any verification or subsequent navigation.
history.replaceState(null, '', location.pathname);
const title = document.getElementById('auth-title');
const status = document.getElementById('auth-status');
const action = document.getElementById('verify-action');
const form = document.getElementById('reset-form');
const submit = form.querySelector('button[type=submit]');
enhanceFields(form);
const {VITE_SUPABASE_URL:url,VITE_SUPABASE_PUBLISHABLE_KEY:key} = import.meta.env;
const client = url && key ? createClient(url,key,{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}
}) : null;
let recoveryUser = null;

function show(text){status.textContent=text;status.classList.toggle('auth-error',/invalid|could not|expired|do not match|make sure/i.test(text));}
function recoveryLinks(type){const host=document.querySelector('.auth-actions');if(!host)return;const links=type==='recovery'?[['/#recover','Request a new password reset email']]:type==='email'?[['/#verify-resend','Request a new verification email']]:[['/#verify-resend','Request a new verification email'],['/#recover','Request a new password reset email']];for(const [href,text] of links){const a=document.createElement('a');a.href=href;a.textContent=text;host.prepend(a);}}
function setVisible(element,visible){element.hidden=!visible;element.style.display=visible?'':'none';}
setVisible(action,false);setVisible(form,false);

if(!proof || !client){
  show('This verification link is invalid or unavailable. Request a new email below.');recoveryLinks(null);
}else{
  title.textContent=proof.type==='recovery'?'Reset your password':'Verify your email';
  action.textContent=proof.type==='recovery'?'Continue to password reset':'Verify email address';
  show(proof.type==='recovery'?'Continue to choose a new password for your account.':'Confirm your email address to finish setting up your account.');
  setVisible(action,true);
}

action.addEventListener('click',async()=>{
  if(!proof || !client || action.disabled)return;
  action.disabled=true;show('Verifying your request…');
  const proofType=proof.type;
  try{
    const result=await verifyEmailProof(client,proof);
    proof=null;setVisible(action,false);
    if(result.type==='recovery'){
      recoveryUser=result.userId;
      title.textContent='Choose a new password';
      setVisible(form,true);form.elements.password.focus();
      show('Enter a new password with at least 12 characters.');
    }else{
      await client.auth.signOut({scope:'local'}).catch(()=>{});
      title.textContent='Email verified';
      show('Your email address has been verified. Return to Better Weekly and sign in.');
    }
  }catch{
    proof=null;setVisible(action,false);
    show('This link could not be verified. It may have expired or already been used. Request a fresh verification or password reset email below.');recoveryLinks(proofType);
  }finally{action.disabled=false;}
});

form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!recoveryUser || !client || submit.disabled)return;
  const password=form.elements.password.value;
  if(password.length<12 || password!==form.elements.confirm.value){show('Use at least 12 characters and make sure both passwords match.');return;}
  submit.disabled=true;show('Updating your password…');
  try{
    const {data,error}=await client.auth.getUser();
    if(error || data?.user?.id!==recoveryUser)throw new Error('Invalid recovery session');
    const updated=await client.auth.updateUser({password});
    if(updated.error)throw new Error('Password update failed');
    recoveryUser=null;form.reset();setVisible(form,false);
    await client.auth.signOut({scope:'local'}).catch(()=>{});
    title.textContent='Password updated';
    show('Your password has been updated. Return to Better Weekly and sign in using your new password.');
  }catch{
    show('The password could not be updated. Try again or request a new recovery email.');
  }finally{submit.disabled=false;}
});
