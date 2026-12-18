// Limit loading waits. A timed-out mutation keeps its receipt queued for a safe retry.
export const CONNECTION_WAIT_MS=5000;
export function connectionTimeout(){return Object.assign(new Error('Connection timed out'),{code:'BW_CONNECTION_TIMEOUT'});}
export function connectionFailure(error){
 if(error?.status===401||error?.status===403||error?.code==='42501')return false;
 return error?.code==='BW_CONNECTION_TIMEOUT'||error?.name==='AbortError'||error?.name==='TypeError'||error?.status===0||[502,503,504].includes(error?.status)||error?.code==='NETWORK_ERROR'||error?.name==='FunctionsFetchError';
}
export async function withinConnection(work,ms=CONNECTION_WAIT_MS){
 const controller=new AbortController();let timer;
 try{
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{reject(connectionTimeout());controller.abort();},ms);});
  return await Promise.race([typeof work==='function'?Promise.resolve().then(()=>work(controller.signal)):Promise.resolve(work),deadline]);
 }finally{clearTimeout(timer);}
}
