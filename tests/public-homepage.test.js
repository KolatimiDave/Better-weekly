import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
test('Public OAuth homepage explains the app and Google data access without authentication or JavaScript',async()=>{
 const html=await readFile(new URL('../public/about.html',import.meta.url),'utf8');
 assert.match(html,/<h1[^>]*>Make progress, one week at a time\.<\/h1>/);
 assert.match(html,/calendar\.app\.created/);
 assert.match(html,/Google Calendar synchronization is one-way/);
 assert.match(html,/href="\/privacy\.html"/);
 assert.match(html,/href="\/terms\.html"/);
 assert.match(html,/href="\/#signup"/);
 assert.doesNotMatch(html,/<script\b|<form\b/);
});
