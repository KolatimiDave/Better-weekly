import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quarter,wrapped,progress} from '../app/views.js';
const state={week:'2026-12-14',reviewPeriod:'2026-10-01',user:{id:'owner'},scope:'own',data:{reviews:[],priorities:[],quarterPriorities:[],partner:{name:'Partner'}}};
for(const [view,label,title] of [[quarter,'Refresh quarterly review','Quarterly review'],[wrapped,'Refresh Review Wrapped','Review Wrapped'],[progress,'Refresh progress and blockers','Progress and blockers']]){
 test(title+' has a single icon-only refresh in its heading',()=>{
  const html=view(state);
  const matches=[...html.matchAll(/<button[^>]*data-action="refresh"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.equal(matches.length,1);
  assert.ok(matches[0][0].includes('aria-label="'+label+'"'));
  assert.ok(matches[0][0].includes('title="'+label+'"'));
  assert.ok(matches[0][0].includes('class="btn text week-refresh"'));
  assert.match(matches[0][1],/^<svg[^>]*aria-hidden="true"/);
  assert.equal(matches[0][1].replace(/<[^>]*>/g,'').trim(),'');
  assert.ok(html.slice(0,html.indexOf('</header>')).includes(matches[0][0]));
  assert.match(html,/Next(?: quarter)? ›/);
 });
}
