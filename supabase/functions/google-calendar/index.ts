import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { bounds, desiredAccountEvents, reconcile, types, calendarBrowserOrigin, calendarCallback } from "./calendar-model.mjs";
const scope="https://www.googleapis.com/auth/calendar.app.created";
const clientId=Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID")||"";
const clientSecret=Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET")||"";
const url=Deno.env.get("SUPABASE_URL")!;
const admin=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});

const enc=new TextEncoder(),dec=new TextDecoder();
const b64=(x:Uint8Array)=>btoa(String.fromCharCode(...x)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64=(x:string)=>Uint8Array.from(atob(x.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(x.length/4)*4,"=")),c=>c.charCodeAt(0));
const digest=async(x:string)=>new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(x)));
const hex=async(x:string)=>Array.from(await digest(x),b=>b.toString(16).padStart(2,"0")).join("");
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
async function key(){
  // Derive a separate encryption key from the server-only OAuth secret. Rotation requires reconnecting.
  const material=await crypto.subtle.importKey("raw",enc.encode(clientSecret),"HKDF",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"HKDF",hash:"SHA-256",salt:enc.encode("better-weekly-calendar-v1"),info:enc.encode("refresh-token-encryption")},material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function seal(value:string,owner:string){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(owner)},await key(),enc.encode(value)));
  return b64(iv)+"."+b64(cipher);
}
async function open(value:string,owner:string){
  const [iv,cipher]=value.split(".");
  try{return dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(iv),additionalData:enc.encode(owner)},await key(),unb64(cipher)));}
  catch{throw new Error("reconnect");}
}
function data(result:any){if(result.error)throw new Error("storage");return result.data;}
async function googleToken(body:Record<string,string>){
  const response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({...body,client_id:clientId,client_secret:clientSecret}),signal:AbortSignal.timeout(12000)});
  const value=await response.json();
  if(!response.ok){throw new Error(value.error==="invalid_grant"?"reconnect":"google_unavailable");}
  if(!value.access_token)throw new Error("google_unavailable");
  return value;
}
class GoogleError extends Error {status:number;constructor(status:number){super("google_api");this.status=status;}}
async function google(access:string,path:string,method="GET",payload?:unknown){
  const response=await fetch("https://www.googleapis.com/calendar/v3"+path,{method,headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},
    body:payload===undefined?undefined:JSON.stringify(payload),signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw new GoogleError(response.status);
  return response.status===204?null:await response.json();
}
async function linkFor(owner:string){return data(await admin.from("google_calendar_links").select("*").eq("owner_id",owner).maybeSingle());}
async function acquire(owner:string){
  const id=crypto.randomUUID(),now=new Date().toISOString();
  return data(await admin.from("google_calendar_links").update({lease_id:id,lease_until:new Date(Date.now()+180000).toISOString()})
    .eq("owner_id",owner).not("refresh_cipher","is",null).or("lease_until.is.null,lease_until.lt."+now).select("*").maybeSingle());
}
async function release(link:any,values:Record<string,unknown>){
  data(await admin.from("google_calendar_links").update({...values,lease_id:null,lease_until:null})
    .eq("owner_id",link.owner_id).eq("lease_id",link.lease_id));
}
async function synchronize(owner:string){
  const link=await acquire(owner);if(!link)return;
  try{
    const refresh=await open(link.refresh_cipher,owner);
    const token=await googleToken({grant_type:"refresh_token",refresh_token:refresh});
    const access=token.access_token;
    let cal=link.calendar_id;
    if(!cal){
      const created=await google(access,"/calendars","POST",{summary:"Better Weekly",description:"Scheduled events managed by Better Weekly.",timeZone:"Africa/Lagos"});
      cal=created.id;
      data(await admin.from("google_calendar_links").update({calendar_id:cal}).eq("owner_id",owner).eq("lease_id",link.lease_id));
    }
    const {today,monday,until}=bounds();
    // Fetch every membership for this account, never just the first row.
    const members=data(await admin.from("workspace_members").select("workspace_id,workspaces!inner(ended_at)").eq("user_id",owner).is("archived_at",null).is("workspaces.ended_at",null));
    const ids=members.map((m:any)=>m.workspace_id);
    const workspaces:any[]=[];
    // Bounded batches avoid excessive parallel provider/DB requests.
    for(let offset=0;offset<ids.length;offset+=5){
      const batch=await Promise.all(ids.slice(offset,offset+5).map(async(id:string)=>{
        const [workspace,prefs,overrides,plans]=await Promise.all([
          admin.from("workspaces").select("id,label").eq("id",id).single(),
          admin.from("workspace_preferences").select("reminder_time,event_reminders").eq("owner_id",owner).eq("workspace_id",id).maybeSingle(),
          admin.from("schedule_overrides").select("week_start,kind,scheduled_for").eq("workspace_id",id).gte("week_start",monday).lte("week_start",until),
          admin.from("shared_plans").select("id,timeline,period,state,title,scheduled_for,scheduled_time,last_agreed").eq("workspace_id",id).gte("period",new Date(Date.now()-100*86400000).toISOString().slice(0,10)).lte("period",until),
        ]);
        return {...data(workspace),preferences:data(prefs),overrides:data(overrides),plans:data(plans)};
      }));
      workspaces.push(...batch);
    }
    const tasks:any[]=[];
    for(let offset=0;;offset+=500){
      const page=data(await admin.from("daily_todos").select("id,title,due_date,due_time,calendar_sync,completed_at,deleted_at").eq("owner_id",owner).eq("calendar_sync",true).is("completed_at",null).is("deleted_at",null).gte("due_date",today).lte("due_date",until).order("id").range(offset,offset+499));
      tasks.push(...page);if(page.length<500)break;
    }
    const wanted=desiredAccountEvents({ownerId:owner,workspaces,anchorWorkspaceId:link.workspace_id,eventTypes:link.event_types,reminderMinutes:link.reminder_minutes,tasks});
    const path="/calendars/"+encodeURIComponent(cal)+"/events";
    let remote:any[]=[],page="";
    do{
      const q=new URLSearchParams({privateExtendedProperty:"bwOwner="+owner,showDeleted:"false",maxResults:"2500"});
      if(page)q.set("pageToken",page);
      const batch=await google(access,path+"?"+q);remote.push(...(batch.items??[]));page=batch.nextPageToken??"";
    }while(page);
    const actions=reconcile(remote,wanted,owner);
    // Small batches limit rate spikes; deterministic first creation IDs prevent duplicates after retries.
    for(let n=0;n<actions.length;n+=5){
      await Promise.all(actions.slice(n,n+5).map(async(action:any)=>{
        if(action.method==="POST"){
          const id=await hex(owner+":"+action.key);
          try{await google(access,path,"POST",{...action.event,id});}
          catch(error){
            if(!(error instanceof GoogleError)||error.status!==409)throw error;
            // A deleted Google event ID cannot always be reused. Restore if possible,
            // otherwise use a fresh ID; subsequent sync finds the app-owned key.
            try{await google(access,path+"/"+id,"PUT",action.event);}
            catch(e){if(!(e instanceof GoogleError)||![404,410].includes(e.status))throw e;
              await google(access,path,"POST",{...action.event,id:crypto.randomUUID().replace(/-/g,"")});}
          }
        }else{
          try{await google(access,path+"/"+encodeURIComponent(action.id),action.method,action.event);}
          catch(error){if(action.method!=="DELETE"||!(error instanceof GoogleError)||![404,410].includes(error.status))throw error;}
        }
      }));
    }
    await release(link,{last_sync_at:new Date().toISOString(),sync_error:null,next_sync_at:new Date(Date.now()+300000).toISOString(),
      ...(token.refresh_token?{refresh_cipher:await seal(token.refresh_token,owner)}:{})});
  }catch(error){
    const reconnect=(error as Error).message==="reconnect"||(error instanceof GoogleError&&[401,403,404].includes(error.status));
    await release(link,{sync_error:reconnect?"reconnect":"retry",next_sync_at:new Date(Date.now()+(reconnect?86400000:300000)).toISOString()});
  }
}
Deno.serve(async request=>{
  const origin=calendarBrowserOrigin(request.headers.get("Origin"));
  const cors={"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Vary":"Origin",...(origin?{"Access-Control-Allow-Origin":origin}:{})};
  const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
  if(!origin)return json({error:"forbidden"},403);
  const callback=calendarCallback(origin)!;
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(request.method!=="POST")return json({error:"method"},405);
  let input:any;
  try{input=await request.json();}catch{return json({error:"invalid_request"},400);}
  try{
    if(input.action==="worker"){
      const config=data(await admin.rpc("reminder_delivery_config"));
      if(!config?.runner||request.headers.get("Authorization")!=="Bearer "+config.runner)return json({error:"forbidden"},403);
      if(!clientId||!clientSecret)return json({ready:false},503);
      const links=data(await admin.from("google_calendar_links").select("owner_id").not("refresh_cipher","is",null).lte("next_sync_at",new Date().toISOString()).limit(10));
      await Promise.all(links.map((x:any)=>synchronize(x.owner_id)));
      await admin.from("google_calendar_oauth_states").delete().lt("expires_at",new Date().toISOString());
      return json({processed:links.length});
    }
    const bearer=request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
    if(!bearer)return json({error:"unauthorized"},401);
    const auth=await admin.auth.getUser(bearer);
    if(auth.error||!auth.data.user)return json({error:"unauthorized"},401);
    const owner=auth.data.user.id;
    const members=data(await admin.from("workspace_members").select("workspace_id,workspaces!inner(ended_at)").eq("user_id",owner).is("archived_at",null).is("workspaces.ended_at",null).order("workspace_id"));
    if(!members.length)return json({error:"forbidden"},403);
    const member=input.workspaceId?members.find((m:any)=>m.workspace_id===input.workspaceId):members.length===1?members[0]:null;
    if(input.workspaceId&&!member)return json({error:"forbidden"},403);
    const link=await linkFor(owner);
    if(input.action==="status")return json({ready:!!clientId&&!!clientSecret,connected:!!link?.refresh_cipher,
      calendarReady:!!link?.calendar_id,lastSync:link?.last_sync_at??null,error:link?.sync_error??null,
      eventTypes:link?.event_types??types,reminderMinutes:link?.reminder_minutes??10});
    if(!clientId||!clientSecret)return json({error:"not_configured"},503);
    if(input.action==="start"){
      if(!member)return json({error:"workspace_required"},400);
      const state=random(),verifier=random();
      await admin.from("google_calendar_oauth_states").delete().eq("owner_id",owner);
      data(await admin.from("google_calendar_oauth_states").insert({digest:await hex(state),owner_id:owner,
        workspace_id:member.workspace_id,verifier,expires_at:new Date(Date.now()+600000).toISOString()}));
      const params=new URLSearchParams({client_id:clientId,redirect_uri:callback,response_type:"code",scope,
        access_type:"offline",prompt:"consent select_account",state,code_challenge:b64(await digest(verifier)),code_challenge_method:"S256"});
      return json({url:"https://accounts.google.com/o/oauth2/v2/auth?"+params});
    }
    if(input.action==="complete"){
      if(typeof input.state!=="string"||typeof input.code!=="string"||input.state.length>128||input.code.length>4096)return json({error:"invalid_callback"},400);
      const pending=data(await admin.from("google_calendar_oauth_states").delete().eq("digest",await hex(input.state)).eq("owner_id",owner)
        .gt("expires_at",new Date().toISOString()).select("verifier,workspace_id").maybeSingle());
      if(!pending||!members.some((m:any)=>m.workspace_id===pending.workspace_id))return json({error:"expired_authorization"},400);
      const token=await googleToken({grant_type:"authorization_code",code:input.code,redirect_uri:callback,code_verifier:pending.verifier});
      if(!token.refresh_token)return json({error:"no_refresh_token"},400);
      if(typeof token.scope==="string"&&!token.scope.split(" ").includes(scope))return json({error:"missing_scope"},400);
      // Reuse the existing calendar only if the newly authorized account can access it.
      let calendarId=link?.calendar_id??null;
      if(calendarId){try{await google(token.access_token,"/calendars/"+encodeURIComponent(calendarId));}
        catch(error){if(error instanceof GoogleError&&[403,404].includes(error.status))calendarId=null;else throw error;}}
      if(link?.lease_until&&Date.parse(link.lease_until)>Date.now())return json({error:"busy"},409);
      data(await admin.from("google_calendar_links").upsert({owner_id:owner,workspace_id:link?.workspace_id??pending.workspace_id,
        refresh_cipher:await seal(token.refresh_token,owner),calendar_id:calendarId,sync_error:null,next_sync_at:new Date().toISOString(),lease_id:null,lease_until:null},{onConflict:"owner_id"}));
      return json({connected:true});
    }
    if(!link?.refresh_cipher)return json({error:"not_connected"},409);
    if(input.action==="preferences"){
      if(!Array.isArray(input.eventTypes)||input.eventTypes.some((x:any)=>!types.includes(x))||!Number.isInteger(input.reminderMinutes)||input.reminderMinutes<0||input.reminderMinutes>1440)return json({error:"invalid_preferences"},400);
      data(await admin.from("google_calendar_links").update({event_types:[...new Set(input.eventTypes)],reminder_minutes:input.reminderMinutes,next_sync_at:new Date().toISOString()}).eq("owner_id",owner));
      return json({saved:true});
    }
    if(input.action==="sync"){
      data(await admin.from("google_calendar_links").update({next_sync_at:new Date().toISOString()}).eq("owner_id",owner));
      return json({queued:true});
    }
    if(input.action==="disconnect"){
      const locked=await acquire(owner);if(!locked)return json({error:"busy"},409);
      try{
        // Revoke this app's token. Leave the user's existing calendar and events intact.
        const token=await open(locked.refresh_cipher,owner);
        const response=await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},
          body:new URLSearchParams({token}),signal:AbortSignal.timeout(12000)});
        if(!response.ok&&response.status!==400)throw new Error("google_unavailable");
      }catch(error){if((error as Error).message!=="reconnect"){await release(locked,{});throw error;}}
      await release(locked,{refresh_cipher:null,last_sync_at:null,sync_error:null});
      return json({disconnected:true});
    }
    return json({error:"invalid_action"},400);
  }catch(error){return json({error:(error as Error).message==="reconnect"?"reconnect":"calendar_unavailable"},503);}
});
