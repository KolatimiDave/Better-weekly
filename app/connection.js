// Limit data-loading waits; never reinterpret authentication/permission errors as offline.
export const CONNECTION_WAIT_MS=5000;
export function connectionTimeout(){return Object.assign(new Error('Connection timed out'),{code:'BW_CONNECTION_TIMEOUT'});}
export function connectionFailure(error){return error?.code==='BW_CONNECTION_TIMEOUT'||error?.name==='AbortError'||error?.name==='TypeError'||error?.status===0||error?.code==='NETWORK_ERROR';}
export async function withinConnection(work,ms=CONNECTION_WAIT_MS){
 let timer;
 try{return await Promise.race([Promise.resolve(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(connectionTimeout()),ms);})]);}
 finally{clearTimeout(timer);}
}
