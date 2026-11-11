import test from 'node:test';
import assert from 'node:assert/strict';
import {connectionView,fileLifetime} from '../site/ui-state.js';
test('connection states distinguish paused, errors, selection and a named peer',()=>{
 assert.equal(connectionView({enabled:false,peer:{deviceName:'PC'}}).state,'paused');
 for(const status of ['error','checking'])assert.equal(connectionView({status}).state,status);
 assert.equal(connectionView({status:'peer-paused'}).badge,'상대 일시 정지');
 assert.equal(connectionView({available:2}).state,'selection');
 assert.equal(connectionView({}).state,'waiting');
 assert.match(connectionView({peer:{deviceName:'내 휴대폰'}}).title,/내 휴대폰/);
});
test('file lifetime handles both payload formats, expiry boundary and missing timestamps',()=>{
 const now=Date.parse('2026-11-11T00:00:00Z');
 assert.match(fileLifetime({expires_at:'2026-11-11T01:01:00Z'},now).label,/1시간 1분 남음/);
 assert.equal(fileLifetime({expiresAt:'2026-11-11T00:00:00Z'},now).expired,true);
 assert.equal(fileLifetime({expires_at:'2026-11-10T23:59:59Z'},now).expired,true);
 assert.equal(fileLifetime({},now).label,'만료 시각 확인 중');
});
