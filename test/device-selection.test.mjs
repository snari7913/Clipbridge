import test from 'node:test';
import assert from 'node:assert/strict';
import { uniqueDevices, selectionRequired, canReceiveFrom, deviceChoiceMessage } from '../site/device-selection.js';
const pc={deviceId:'pc',type:'desktop',canReceive:true}, phone={deviceId:'phone',type:'mobile',canReceive:true};
test('one peer can connect automatically; extra peers require an explicit selection',()=>{
 const pair={peer_device_id:'phone',confirmed:false};
 assert.equal(selectionRequired(pair,[phone]),false);
 assert.equal(selectionRequired(pair,[phone,pc]),true);
 assert.equal(selectionRequired({...pair,confirmed:true},[phone,pc]),false);
 assert.equal(selectionRequired({...pair,confirmed:true},[pc]),true);
});
test('only the selected sender and addressed receiver can deliver text or files',()=>{
 const pair={peer_device_id:'phone',confirmed:true};
 assert.equal(canReceiveFrom(pair,[phone,pc],'phone','own','own'),true);
 assert.equal(canReceiveFrom(pair,[phone,pc],'pc','own','own'),false);
 assert.equal(canReceiveFrom(pair,[phone,pc],'phone','other','own'),false);
 assert.equal(canReceiveFrom(null,[phone,pc],'phone','own','own'),false);
 assert.equal(canReceiveFrom(pair,[{...phone,canReceive:false}],'phone','own','own'),false);
 assert.equal(canReceiveFrom({...pair,confirmed:false},[phone,pc],'phone','own','own'),false);
});
test('duplicate presence sessions do not cause a false multiple-device warning',()=>{
 const devices=uniqueDevices([pc,phone,{...phone}, {deviceId:'own'}],'own');
 assert.equal(devices.length,2);
 assert.match(deviceChoiceMessage([pc,{...pc,deviceId:'pc2'}]),/컴퓨터 2대/);
 assert.match(deviceChoiceMessage([phone,{...phone,deviceId:'phone2'}]),/휴대폰 2대/);
});
