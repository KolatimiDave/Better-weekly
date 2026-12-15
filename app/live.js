// Realtime carries only a revision number, never the underlying private content.
export function subscribeWorkspace(client,owner,onRevision,{workspace=null,pollMs=15000,visible=()=>document.visibilityState!=='hidden',online=()=>navigator.onLine}={}){
  let active=true,reading=false,timer;
  async function check(){
    if(!active||reading||!visible()||!online())return;
    reading=true;
    try{
      let query=client.from('workspace_change_signals').select('revision').eq('owner_id',owner);
      if(workspace)query=query.eq('workspace_id',workspace);
      const {data,error}=await query.maybeSingle();
      if(active&&!error&&data)onRevision(Number(data.revision));
    }catch{}finally{reading=false;}
  }
  const channel=client.channel('workspace-revision:'+owner+(workspace?':'+workspace:''))
    .on('postgres_changes',{event:'UPDATE',schema:'public',table:'workspace_change_signals',filter:'owner_id=eq.'+owner},event=>{
      if(active&&event.new?.owner_id===owner&&(!workspace||event.new.workspace_id===workspace))onRevision(Number(event.new.revision));
    }).subscribe(status=>{if(status==='SUBSCRIBED')check();});
  timer=setInterval(check,pollMs);
  window.addEventListener('focus',check);
  window.addEventListener('online',check);
  document.addEventListener('visibilitychange',check);
  return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',check);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);client.removeChannel(channel).catch(()=>{});};
}

// The account hub uses its own revision stream. The workspace stream remains
// separate, and the poll fallback works if a realtime publication is delayed.
export function subscribeAccount(client,owner,onRevision,{pollMs=15000,visible=()=>document.visibilityState!=='hidden',online=()=>navigator.onLine}={}){
 let active=true,reading=false,timer;
 async function check(){
  if(!active||reading||!visible()||!online())return;
  reading=true;
  try{const {data,error}=await client.from('account_change_signals').select('revision').eq('owner_id',owner).maybeSingle();if(active&&!error&&data)onRevision(Number(data.revision));}
  catch{}finally{reading=false;}
 }
 const channel=client.channel('account-revision:'+owner)
 .on('postgres_changes',{event:'*',schema:'public',table:'account_change_signals',filter:'owner_id=eq.'+owner},event=>{
  if(active&&event.new?.owner_id===owner)onRevision(Number(event.new.revision));
 }).subscribe(status=>{if(status==='SUBSCRIBED')check();});
 timer=setInterval(check,pollMs);window.addEventListener('focus',check);window.addEventListener('online',check);document.addEventListener('visibilitychange',check);
 return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',check);window.removeEventListener('online',check);document.removeEventListener('visibilitychange',check);client.removeChannel(channel).catch(()=>{});};
}
