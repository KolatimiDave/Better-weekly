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


test('Public product landing presents fictional screenshots, clear onboarding links and product features',async()=>{
 const html=await readFile(new URL('../public/about.html',import.meta.url),'utf8');
 for(const image of ['week-desktop.jpg','reviews-desktop.jpg','todos-mobile.jpg'])assert.ok(html.includes('/showcase/'+image));
 for(const feature of ['Quick nudge','Review Wrapped','Separate workspaces','Optional Google Calendar','Install on your devices'])assert.ok(html.includes(feature));
 assert.match(html,/fictional example data/);assert.match(html,/href="\/#signin"/);assert.match(html,/href="\/#invitations"/);
 const vercel=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.ok(vercel.rewrites.some(r=>r.source==='/welcome'&&r.destination==='/about.html'));
});
