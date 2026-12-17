import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarFile } from '../app/reminders.js';

test('Calendar uses the moved Lagos date and the same dated check-in link', () => {
  const calendar = calendarFile('2026-12-07','friday','2026-12-12','18:30','workspace','https://example.com');
  assert.match(calendar,/DTSTART:20261212T173000Z/);
  assert.match(calendar,/DTEND:20261212T174500Z/);
  assert.match(calendar,/URL:https:\/\/example\.com\/#checkins\/2026-12-07\/friday/);
  assert.match(calendar,/BEGIN:VALARM/);
});

import { completedTodos } from '../app/todo.js';

test('Completed to-dos sort chronologically and alphabetically with stable ties', () => {
  const sample=[
    {id:'b',title:'Same',completed_at:'2026-12-12T18:30:00Z'},
    {id:'a',title:'same',completed_at:'2026-12-12T18:30:00Z'},
    {id:'c',title:'Alpha',completed_at:'2026-12-09T18:30:00Z'},
  ];
  assert.deepEqual(completedTodos(sample,'','newest').map(row=>row.id),['a','b','c']);
  assert.deepEqual(completedTodos(sample,'','oldest').map(row=>row.id),['c','b','a']);
  assert.deepEqual(completedTodos(sample,'','alphabetical').map(row=>row.id),['c','a','b']);
  assert.deepEqual(completedTodos(sample,'unknown','newest'),[]);
});

import {decodePublicKey} from '../app/reminders.js';
test('Web Push key is decoded into the uncompressed P-256 public-key bytes',()=>{
  const bytes=Buffer.alloc(65);bytes[0]=4;bytes[64]=255;
  const decoded=decodePublicKey(bytes.toString('base64url'));
  assert.deepEqual([...decoded],[...bytes]);
  assert.throws(()=>decodePublicKey('bad'));
});

test('Workspace calendar downloads open the correct relationship',()=>{
 const workspace='a0000000-0000-4000-8000-000000000001';
 const calendar=calendarFile('2026-12-07','friday','2026-12-12','18:30',workspace,'https://example.com',true);
 assert.ok(calendar.includes('URL:https://example.com/#w/'+workspace+'/checkins/2026-12-07/friday'));
});


import {preferencesFor,defaultReminderChannels} from '../app/reminders.js';
test('Unsaved default and individual reminder preferences include in-app and phone push',()=>{
 assert.deepEqual(defaultReminderChannels,['in_app','push']);
 for(const kind of ['wednesday','friday','sunday']){
  assert.deepEqual(preferencesFor(null,kind).channels,['in_app','push']);
  assert.deepEqual(preferencesFor({event_reminders:{}},kind).channels,['in_app','push']);
 }
});
test('Explicit reminder choices override defaults including disabled reminders',()=>{
 assert.deepEqual(preferencesFor({channels:['email']},'friday').channels,['email']);
 assert.deepEqual(preferencesFor({channels:[]},'friday').channels,[]);
 assert.deepEqual(preferencesFor({channels:['in_app','push'],event_reminders:{friday:{channels:['calendar'],time:'08:00'}}},'friday'),{time:'08:00',channels:['calendar']});
});


import {channelNames,currentPush} from '../app/reminders.js';
import {settings} from '../app/views.js';
test('Push notification wording is device-neutral across settings and test status',()=>{
 assert.equal(channelNames.push,'Push notifications');
 const view=settings({data:{preferences:{}},email:null,calendar:null,pushAvailable:false,pushConnected:false});
 assert.match(view,/Push notifications/);
 assert.doesNotMatch(view,/Phone notifications|Phone push/);
 assert.match(view,/Push notifications need an online connection to check availability/);
 const previousWindow=globalThis.window,previousNotification=globalThis.Notification,previousPushManager=globalThis.PushManager;
 try{
  globalThis.window={Notification:true,PushManager:true};
  globalThis.Notification={permission:'granted'};
  globalThis.PushManager=function PushManager(){};
  assert.equal(currentPush(true),'Push notifications are enabled on this device.');
  globalThis.Notification.permission='default';
  assert.equal(currentPush(false),'Permission needed on this device');
 }finally{
  if(previousWindow===undefined)delete globalThis.window;else globalThis.window=previousWindow;
  if(previousNotification===undefined)delete globalThis.Notification;else globalThis.Notification=previousNotification;
  if(previousPushManager===undefined)delete globalThis.PushManager;else globalThis.PushManager=previousPushManager;
 }
});


test('Email status separates provider acceptance from delivery and shows test timestamp and recipient',()=>{
 const html=settings({user:{email:'fixture@example.test'},data:{preferences:{}},email:{ready:true,test_status:'accepted',test_at:'2026-12-17T10:30:00Z'},calendar:null,pushAvailable:false,pushConnected:false});
 assert.match(html,/delivery-status accepted/);assert.match(html,/fixture@example.test/);assert.match(html,/Last test:/);assert.match(html,/Receipt is not confirmed/);
 assert.match(html,/19:00 · In-app, Push notifications · Default/);
});
