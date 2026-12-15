// STAGED: deploy only after the matching migration and workspace-aware client
// and every existing single-workspace RPC have been migrated together.
import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {generateCode,normalizeCode,normalizeEmail,inviteDigest,legacyInviteDigest} from "./invite-model.mjs";
import {recentlyPasswordAuthenticated} from "./account-security.mjs";
const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const origins=new Set(["https://better-weekly.vercel.app","https://betterweekly.davidolukolatimi.cv"]);
const uuid=(x:unknown)=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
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
