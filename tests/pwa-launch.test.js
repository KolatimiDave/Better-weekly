import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const source=await readFile(new URL('../public/sw.js',import.meta.url),'utf8');
function worker({cached,networkFails=false}={}){
  const handlers={},calls=[];
  const network={ok:true,source:'network'};
  runInNewContext(source,{
    self:{location:{origin:'https://better-weekly.test'},addEventListener:(name,fn)=>handlers[name]=fn},
    caches:{open:async()=>({match:async()=>cached})},
    fetch:async(request,options)=>{calls.push({request,options});if(networkFails)throw Error('Offline');return network;},
    URL,Response,
  });
  function navigate(path='/'){
    let response;
    handlers.fetch({request:{method:'GET',mode:'navigate',url:'https://better-weekly.test'+path},respondWith:p=>response=p});
    return response;
  }
  return {navigate,calls,network};
}
test('Cached startup shell opens without waiting for any network request',async()=>{
  const cached={source:'versioned-shell'};
  const w=worker({cached});
  assert.equal(await w.navigate(),cached);
  assert.equal(w.calls.length,0);
});
test('A cache miss still fetches the app from the network',async()=>{
  const w=worker();
  assert.equal(await w.navigate(),w.network);
  assert.equal(w.calls.length,1);
});
test('Auth and query navigations remain network-first',async()=>{
  const cached={source:'versioned-shell'};
  const w=worker({cached});
  assert.equal(await w.navigate('/?code=example'),w.network);
  assert.equal(w.calls.length,1);
  assert.equal(w.calls[0].options.cache,'no-store');
  const offline=worker({cached,networkFails:true});
  assert.equal(await offline.navigate('/?code=example'),cached);
});
test('Offline launches still show the cached app',async()=>{
  const cached={source:'versioned-shell'};
  const w=worker({cached,networkFails:true});
  assert.equal(await w.navigate(),cached);
  assert.equal(w.calls.length,0);
});
test('Launch assets preserve icon and use an independent 1.5-second intro',async()=>{
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../app/style.css',import.meta.url),'utf8');
  const main=await readFile(new URL('../app/main.js',import.meta.url),'utf8');
  const manifest=JSON.parse(await readFile(new URL('../public/manifest.webmanifest',import.meta.url),'utf8'));
  assert.match(html,/Small steps\. Better weeks\./);
  assert.match(html,/class="launch-progress" aria-hidden="true"/);
  assert.match(css,/prefers-reduced-motion:reduce/);
  assert.match(html,/#launch-overlay\{[^}]*animation:launch-dismiss 1\.5s step-end forwards!important/);
  assert.match(html,/#app\{animation:launch-reveal 1\.5s step-end both!important/);
  assert.match(html,/class="launch-wait" role="status"/);
  assert.match(main,/syncGuideAfterLaunch/);
  assert.ok(html.includes("!matchMedia('(prefers-reduced-motion: reduce)').matches"));
  assert.match(html,/overlay\.remove\(\)/);
  assert.match(html,/html\.bw-intro #launch-overlay\{display:grid/);
  assert.doesNotMatch(main,/drawLoading\(|installedLaunch/);
  assert.doesNotMatch(main,/launchReady|setTimeout\(resolve, 950\)/);
  assert.equal(manifest.icons[0].src,'/app-icon-192.png');
  assert.equal(manifest.icons[1].src,'/app-icon-512.png');
});

test('Launch animation has its own critical CSS and the app stylesheet is deferred in production',async()=>{
  const {deferAppStyles}=await import('../scripts/defer-app-styles.mjs');
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const critical=html.match(/<style id="launch-critical">([\s\S]*?)<\/style>/)?.[1]??'';
  assert.match(critical,/\.launch-screen\s*\{/);
  assert.match(critical,/@keyframes launch-orbit/);
  assert.match(critical,/@keyframes launch-type/);
  assert.match(critical,/prefers-reduced-motion:reduce/);
  const tag='<link rel="stylesheet" crossorigin href="/assets/style-abc.css">';
  const transformed=deferAppStyles(tag);
  assert.match(transformed,/media="print" data-app-style/);
  assert.match(transformed,/onload="this.media='all'"/);
  assert.ok(transformed.includes('<noscript>'+tag+'</noscript>'));
  assert.throws(()=>deferAppStyles('<html></html>'),/stylesheet not found/);
});
