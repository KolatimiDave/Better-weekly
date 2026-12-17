// STAGED: deploy only after the matching migration and workspace-aware client
// and every existing single-workspace RPC have been migrated together.
import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {generateCode,normalizeCode,normalizeEmail,inviteDigest,legacyInviteDigest} from "./invite-model.mjs";
import {recentlyPasswordAuthenticated} from "./account-security.mjs";
const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const origins=new Set(["https://better-weekly.vercel.app","https://betterweekly.davidolukolatimi.cv","https://better-weekly-git-release-multi-workspace-gptplusgroup5-6319.vercel.app"]);
const uuid=(x:unknown)=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const tokenPattern=/^[0-9a-f]{64}$/;
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
const randomToken=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const linkDigest=async(token:string)=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))));

Deno.serve(async req=>{
 const origin=req.headers.get("Origin");
 const headers={"Access-Control-Allow-Origin":origin&&origins.has(origin)?origin:"https://better-weekly.vercel.app","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Vary":"Origin","Cache-Control":"no-store"};
 const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
 if(origin&&!origins.has(origin))return reply({error:"forbidden"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return reply({error:"method"},405);
 // Server-side rollout gate. A browser build flag alone is not authorization.
 if(Deno.env.get("ACCOUNTABILITY_ENABLED")!=="true")return reply({error:"release_disabled"},503);
 const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
 if(!token)return reply({error:"unauthorized"},401);
 const {data:auth,error:authError}=await admin.auth.getUser(token);
 const user=auth.user;
 if(authError||!user)return reply({error:"unauthorized"},401);
 const email=normalizeEmail(user.email);
 if(!email||!user.email_confirmed_at)return reply({error:"verification_required"},403);
 let input;
 try{const body=await req.text();if(body.length>2048)return reply({error:"invalid_input"},400);input=JSON.parse(body);if(!input||typeof input!=="object"||Array.isArray(input))throw Error();}
 catch{return reply({error:"invalid_input"},400);}
 const name=typeof input.name==="string"?input.name.trim():"";
 const label=typeof input.label==="string"?input.label.trim():"";
 const secret=Deno.env.get("ACCOUNTABILITY_INVITE_PEPPER")??"";
 try {
  // V3: authenticated account-based invitations. Legacy calls remain during the
  // frontend rollout, but no new client exposes manually entered codes.
  if(["list-v3","create-v3","invite-email-v3","invite-link-v3","respond-v3"].includes(input.action)){
   const action=input.action;
   const linkToken=typeof input.linkToken==="string"?input.linkToken:null;
   if(linkToken!==null&&!tokenPattern.test(linkToken))return reply({error:"invalid_input"},400);
   const issuing=action==="invite-email-v3"||action==="invite-link-v3";
   const target=action==="invite-email-v3"?normalizeEmail(input.email):null;
   if(issuing&&!uuid(input.workspaceId))return reply({error:"invalid_input"},400);
   if(action==="invite-email-v3"&&(!target||target===email))return reply({error:"invalid_input"},400);
   if(action==="respond-v3"&&(!uuid(input.inviteId)||!["accept","decline"].includes(input.operation)))return reply({error:"invalid_input"},400);
   const raw=issuing?randomToken():linkToken;
   const digest=raw?await linkDigest(raw):null;
   const operation=action==="list-v3"?"list":action==="create-v3"?"create":action==="invite-email-v3"?"issue-email":action==="invite-link-v3"?"issue-link":input.operation;
   const {data:result,error}=await admin.rpc("accountability_invitation_v3",{
    p_actor:user.id,p_action:operation,p_workspace:issuing?input.workspaceId:null,p_invite:action==="respond-v3"?input.inviteId:null,p_email:target,p_digest:digest,p_label:action==="create-v3"?label:null
   });
   if(error||!result)return reply({error:"service_unavailable"},503);
   if(result.error)return reply(result);
   if(action==="invite-link-v3")return reply({...result,link:"https://betterweekly.davidolukolatimi.cv/#invite/"+raw});
   if(action==="invite-email-v3"){
    // Issuance is durable even if external delivery is unavailable. Verified
    // recipients can discover it without receiving or opening an email.
    const {data:config,error:configError}=await admin.rpc("reminder_delivery_config");
    if(configError||!config?.email_key||!config?.email_from)return reply({...result,email_delivery:"not_configured"});
    if(/@(gmail\.com|outlook\.com|yahoo\.com|hotmail\.com)>?\s*$/i.test(config.email_from))return reply({...result,email_delivery:"not_configured"});
    const {data:reservation,error:reserveError}=await admin.rpc("accountability_reserve_email",{p_actor:user.id,p_workspace:input.workspaceId,p_digest:digest});
    if(reserveError||!reservation||reservation.error)return reply({...result,email_delivery:reservation?.error==="rate_limited"?"rate_limited":"failed"});
    if(reservation.already_accepted)return reply({...result,email_delivery:"accepted"});
    let accepted=false;
    try{
     const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+config.email_key,"Content-Type":"application/json","Idempotency-Key":"bw-invite-v3-"+reservation.id},
      body:JSON.stringify({from:config.email_from,to:[reservation.email],subject:"You're invited to Better Weekly",text:"You've been invited to become someone's accountability partner on Better Weekly.\n\nOpen https://betterweekly.davidolukolatimi.cv/#invitations and sign in or create an account with this email address. Verify your email, then accept or decline the invitation in the app. No code is needed.\n\nThe invitation expires on "+new Date(reservation.expires_at).toISOString().slice(0,10)+". If this is unexpected, you can ignore or decline it."}),signal:AbortSignal.timeout(12000)});
     accepted=response.ok;
    }catch{/* Do not log provider response or invitation secrets. */}
    const {data:finished,error:finishError}=await admin.rpc("accountability_finish_email",{p_id:reservation.id,p_attempt:reservation.attempt_id,p_accepted:accepted});
    return reply({...result,email_delivery:finishError||!finished?"unknown":accepted?"accepted":"failed"});
   }
   return reply(result);
  }
  if(input.action==="deletion"){
   const operation=input.operation;
   if(!["status","request","cancel"].includes(operation))return reply({error:"invalid_input"},400);
   if(operation!=="status"&&!recentlyPasswordAuthenticated(token,user.id))return reply({error:"reauthentication_required"},403);
   if(operation==="request"&&input.confirmation!=="DELETE")return reply({error:"invalid_input"},400);
   const {data,error}=await admin.rpc("accountability_deletion",{p_actor:user.id,p_action:operation});
   return error?reply({error:"service_unavailable"},503):reply(data);
  }
  if(input.action==="export"){
   const {data,error}=await admin.rpc("accountability_export",{p_actor:user.id});
   return error?reply({error:"service_unavailable"},503):reply(data);
  }
  if(input.action==="list"){
   const {data,error}=await admin.rpc("accountability_list",{p_actor:user.id});
   return error?reply({error:"service_unavailable"},503):reply(data);
  }
  if(input.action==="manage"){
   if(!uuid(input.workspaceId)||!["rename","archive","restore","end","block","unblock"].includes(input.operation))return reply({error:"invalid_input"},400);
   const {data,error}=await admin.rpc("accountability_manage",{p_actor:user.id,p_workspace:input.workspaceId,p_action:input.operation,p_label:label||null});
   return error?reply({error:"service_unavailable"},503):reply(data);
  }
  if(input.action==="revoke"){
   if(!uuid(input.workspaceId))return reply({error:"invalid_input"},400);
   const {data,error}=await admin.rpc("accountability_revoke",{p_actor:user.id,p_workspace:input.workspaceId});
   return error?reply({error:"service_unavailable"},503):reply(data);
  }
  if(input.action==="email"){
   const target=normalizeEmail(input.email),code=normalizeCode(input.code);
   if(!target||!code||!uuid(input.workspaceId))return reply({error:"invalid_input"},400);
   const {data:config,error:configError}=await admin.rpc("reminder_delivery_config");
   if(configError||!config?.email_key||!config?.email_from)return reply({error:"email_not_configured"});
   if(/@(gmail\.com|outlook\.com|yahoo\.com|hotmail\.com)>?\s*$/i.test(config.email_from))return reply({error:"sender_unverified"});
   const digest=await inviteDigest(secret,target,code);
   const {data:invite,error:reservationError}=await admin.rpc("accountability_reserve_email",{p_actor:user.id,p_workspace:input.workspaceId,p_digest:digest});
   if(reservationError||!invite)return reply({error:"service_unavailable"},503);
   if(invite.error||invite.already_accepted)return reply(invite);
   let accepted=false;
   try{
    const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+config.email_key,"Content-Type":"application/json","Idempotency-Key":"bw-invite-v2-"+invite.id},
     body:JSON.stringify({from:config.email_from,to:[invite.email],subject:"You're invited to Better Weekly",text:"You've been invited to an accountability workspace on Better Weekly.\n\nOpen https://betterweekly.davidolukolatimi.cv/ and sign in or create an account. Use your invited email and the invitation code "+code+" to preview and join the workspace.\n\nThis code can be used once and expires on "+new Date(invite.expires_at).toISOString().slice(0,10)+". Do not forward it. If unexpected, ignore this email."}),signal:AbortSignal.timeout(12000)});
    accepted=response.ok;
   }catch{/* Never log provider responses, raw codes or secrets. */}
   const {data:finished,error:finishError}=await admin.rpc("accountability_finish_email",{p_id:invite.id,p_attempt:invite.attempt_id,p_accepted:accepted});
   if(finishError||!finished)return reply({error:"status_unavailable"});
   return accepted?reply({accepted:true}):reply({error:"delivery_failed"});
  }
  if(input.action==="create"||input.action==="rotate"){
   const target=normalizeEmail(input.email),rotate=input.action==="rotate";
   if(!target||target===email||(rotate&&!uuid(input.workspaceId))||(!rotate&&(!name||name.length>60||!label||label.length>80)))return reply({error:"invalid_input"},400);
   for(let attempt=0;attempt<3;attempt++){
    const code=generateCode(),digest=await inviteDigest(secret,target,code);
    const {data,error}=await admin.rpc("accountability_issue",{p_actor:user.id,p_workspace:rotate?input.workspaceId:null,p_label:rotate?null:label,p_name:rotate?null:name,p_email:target,p_digest:digest});
    if(error?.code==="23505")continue;
    if(error||!data)return reply({error:"service_unavailable"},503);
    if(data.error)return reply(data);
    return reply({...data,code});
   }
   return reply({error:"service_unavailable"},503);
  }
  if(input.action==="preview"||input.action==="join"){
   const code=normalizeCode(input.code);
   if(!code||(input.action==="join"&&(!name||name.length>60||!uuid(input.workspaceId))))return reply({error:"invalid_input"},400);
   const [digest,legacy]=await Promise.all([inviteDigest(secret,email,code),legacyInviteDigest(email,code)]);
   const params={p_actor:user.id,p_digest:digest,p_legacy_hash:legacy};
   const {data,error}=input.action==="preview"?await admin.rpc("accountability_preview",params):await admin.rpc("accountability_join_confirmed",{...params,p_name:name,p_workspace:input.workspaceId});
   return error?reply({error:"service_unavailable"},503):reply(data);
  }
  return reply({error:"invalid_input"},400);
 }catch{return reply({error:"service_unavailable"},503);}
});
