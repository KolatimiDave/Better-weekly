import { createClient } from "npm:@supabase/supabase-js@2.120.0";
const app="https://better-weekly.vercel.app";
const admin=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const headers={"Access-Control-Allow-Origin":app,"Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
function draw(n:number){
 const b=new Uint8Array(1);do{crypto.getRandomValues(b);}while(b[0]>=256-256%n);return b[0]%n;
}
function code(){return String.fromCharCode(65+draw(26),65+draw(26))+"-"+Array.from({length:4},()=>draw(10)).join("");}
Deno.serve(async request=>{
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(request.method!=="POST")return reply({error:"method"},405);
 if(request.headers.get("Origin")&&request.headers.get("Origin")!==app)return reply({error:"forbidden"},403);
 const token=request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
 if(!token)return reply({error:"unauthorized"},401);
 const {data:auth,error:authError}=await admin.auth.getUser(token);
 if(authError||!auth.user)return reply({error:"unauthorized"},401);
 const {data:config,error:configError}=await admin.rpc("reminder_delivery_config");
 if(configError||!config?.email_key||!config?.email_from)return reply({error:"email_not_configured"});
 if(/@(gmail\.com|outlook\.com|yahoo\.com|hotmail\.com)>?\s*$/i.test(config.email_from))return reply({error:"sender_unverified"});
 const invitationCode=code();
 const {data:invite,error:reservationError}=await admin.rpc("reserve_partner_invite_email",{actor:auth.user.id,invite_code:invitationCode});
 if(reservationError||!invite)return reply({error:"unavailable"});
 if(invite.error)return reply({error:invite.error});
 let accepted=false;
 try{
 const response=await fetch("https://api.resend.com/emails",{method:"POST",
 headers:{Authorization:"Bearer "+config.email_key,"Content-Type":"application/json","Idempotency-Key":"bw-invite-"+invite.id+"-"+invite.hash},
 body:JSON.stringify({from:config.email_from,to:[invite.email],subject:"You're invited to Better Weekly",
 text:"You've been invited to Better Weekly, your private planning and accountability workspace.\n\nCreate your account: "+app+"/#signup\n\nUse this email address and invitation code: "+invitationCode+"\nChoose a password of at least 12 characters. Your account will automatically join your partner's workspace.\n\nThis code expires in seven days and can be used once. Do not forward it. If you were not expecting this invitation, ignore this email."}),
 signal:AbortSignal.timeout(12000)});
 accepted=response.ok;
 }catch{/* Never log credentials, invitation codes or provider response bodies. */}
 const {error:finishError}=await admin.rpc("finish_partner_invite_email",{invite_id:invite.id,expected_hash:invite.hash,accepted});
 if(finishError)return reply({error:"status_unavailable"});
 return accepted?reply({accepted:true,expires_at:invite.expires_at}):reply({error:"delivery_failed"});
});