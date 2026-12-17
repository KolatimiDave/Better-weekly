export function manageUpdates({canReload,onPending,beforeReload=()=>{}}){
  if(!('serviceWorker' in navigator))return ()=>{};
  const sw=navigator.serviceWorker;
  let controller=sw.controller,pending=false,reloading=false,registration,lastCheck=0;
  function apply(){
    if(!pending||reloading)return;
    if(!canReload()){onPending(true);return;}
    reloading=true;onPending(false);beforeReload();location.reload();
  }
  sw.addEventListener('controllerchange',()=>{
    const next=sw.controller;
    if(controller&&next&&next!==controller){pending=true;apply();}
    controller=next;
  });
  async function check(){
    if(document.visibilityState==='hidden'||!navigator.onLine||Date.now()-lastCheck<60000)return;
    lastCheck=Date.now();
    try{await registration?.update();}catch{}
    apply();
  }
  sw.register('/sw.js',{updateViaCache:'none'}).then(value=>{registration=value;check();}).catch(()=>{});
  window.addEventListener('focus',check);window.addEventListener('online',check);
  document.addEventListener('visibilitychange',check);
  setInterval(check,300000);
  return apply;
}
