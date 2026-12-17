import {friendlyError} from './user-errors.js';
export async function calendarAction(client,action,payload={}){
  const {data,error}=await client.functions.invoke('google-calendar',{body:{action,...payload}});
  if(error){
    const info=await error.context?.json?.().catch(()=>null);
    const keys={busy:'calendarBusy',reconnect:'calendarReconnect',expired_authorization:'calendarExpired',missing_scope:'calendarScope',no_refresh_token:'calendarOfflineAccess'};
    throw friendlyError(Object.hasOwn(keys,info?.error)?keys[info.error]:'calendarUnavailable');
  }
  return data;
}
export function readCalendarCallback(){
  if(location.pathname!=='/api/google-calendar/callback')return null;
  const query=new URLSearchParams(location.search);
  const result={code:query.get('code'),state:query.get('state'),error:query.has('error')};
  history.replaceState(null,'','/#settings');
  return result;
}
