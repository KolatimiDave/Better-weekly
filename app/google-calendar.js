export async function calendarAction(client,action,payload={}){
  const {data,error}=await client.functions.invoke('google-calendar',{body:{action,...payload}});
  if(error){
    const info=await error.context?.json?.().catch(()=>null);
    const messages={busy:'Calendar sync is in progress. Try again shortly.',reconnect:'Reconnect your Google Calendar.',expired_authorization:'Authorization expired. Connect again.',missing_scope:'Allow Better Weekly to manage its dedicated calendar.',no_refresh_token:'Google did not grant offline access. Connect again.'};
    throw new Error(messages[info?.error]??'Google Calendar is unavailable. Please try again.');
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
