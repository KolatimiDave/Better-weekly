// Only use after the provider has verified this JWT with auth.getUser(token).
// AMR timestamps reflect actual authentication, unlike refreshed JWT iat.
export function recentlyPasswordAuthenticated(token,owner,now=Date.now()){
 try{
  const part=token.split('.')[1];if(!part)return false;
  const json=atob(part.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(part.length/4)*4,'='));
  const claims=JSON.parse(json),seconds=Math.floor(now/1000);
  return claims.sub===owner&&typeof claims.session_id==='string'&&Array.isArray(claims.amr)&&claims.amr.some(m=>m.method==='password'&&Number.isFinite(m.timestamp)&&m.timestamp>=seconds-300&&m.timestamp<=seconds+30);
 }catch{return false;}
}
