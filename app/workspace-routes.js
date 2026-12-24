const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const workspacePages=new Set(['week','goals','checkins','activity','priority','progress','quarter','wrapped','inbox','settings','workspace-settings','sync']);
const accountPages=new Set(['home','workspaces','personal','profile','create-workspace','invitations','signup','signin','recover','reset','verify-resend']);
export function workspaceRoute(workspace,route='week'){
 if(!UUID.test(workspace))throw Error('Invalid workspace');
 if(typeof route!=='string'||!workspacePages.has(route.split('/')[0])||!/^[a-z0-9/-]+$/i.test(route))throw Error('Invalid destination');
 return '#w/'+workspace+'/'+route;
}
export function parseRoute(hash){
 const raw=String(hash??'').replace(/^#/,'');
 const parts=raw.split('/');
 if(parts[0]==='w'){
  if(!UUID.test(parts[1]??'')||!workspacePages.has(parts[2])||!/^[a-z0-9/-]+$/i.test(parts.slice(2).join('/')))return {page:'home',workspace:null,invalid:true};
  return {workspace:parts[1],page:parts[2],args:parts.slice(3),route:parts.slice(2).join('/')};
 }
 if(raw==='join-workspace')return {page:'invitations',workspace:null,args:[],canonical:'#invitations'};
 if(raw==='todos')return {page:'personal',workspace:null,args:[],canonical:'#personal'};
 if(accountPages.has(parts[0])&&parts.length===1)return {page:parts[0],workspace:null,args:[]};
 if(workspacePages.has(parts[0])&&/^[a-z0-9/-]+$/i.test(raw))return {page:parts[0],workspace:null,legacy:true,args:parts.slice(1),route:raw};
 return {page:'home',workspace:null,args:[],invalid:Boolean(raw)};
}
export function resolveRoute(hash,memberships,{autoOpen=false}={}){
 const route=parseRoute(hash);
 memberships=memberships.filter(row=>!row.ended_at&&!row.archived_at);
 // Only a startup or sign-in request may bypass the directory. Explicit account routes remain accessible.
 if(autoOpen&&route.page==='home'&&!route.invalid&&memberships.length===1){
  return {...route,page:'week',workspace:memberships[0].id,canonical:workspaceRoute(memberships[0].id)};
 }
 const allowed=new Set(memberships.map(row=>row.id));
 if(route.workspace&&!allowed.has(route.workspace))return {page:'home',workspace:null,denied:true};
 if(route.legacy){
  if(memberships.length!==1)return {page:'home',workspace:null,choose:true};
  return {...route,workspace:memberships[0].id,canonical:workspaceRoute(memberships[0].id,route.route)};
 }
 return route;
}
