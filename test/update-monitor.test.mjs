import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateMonitor, refreshAvailableUpdate } from '../src/update-monitor.js';

function fixture(check = async () => {}) {
  let time = 0, updating = false, calls = 0;
  const scheduled = {};
  const monitor = createUpdateMonitor({
    checkForUpdate: async () => { calls++; await check(); }, now: () => time,
    isUpdating: () => updating,
    timers: {setTimeout(fn,delay) { scheduled.start = fn; assert.equal(delay,1200); },
      setInterval(fn,delay) { scheduled.periodic = fn; assert.equal(delay,300000); },clearTimeout() {},clearInterval() {}},
  });
  return {monitor,scheduled,get calls(){return calls;}, advance(ms){time+=ms;}, setUpdating(value){updating=value;}};
}

test('a background session checks at startup and periodically without logging out', async () => {
  const f = fixture(); f.monitor.start();
  f.scheduled.start(); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.calls,1);
  f.advance(300000); f.scheduled.periodic(); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.calls,2);
});

test('reopening a running app finds newly published updates and coalesces focus events', async () => {
  const f = fixture();
  await f.monitor.request();
  await f.monitor.request(); assert.equal(f.calls,1);
  f.advance(30000);
  await f.monitor.request(); assert.equal(f.calls,2);
});

test('requests cannot overlap and never run during an installation', async () => {
  let resolveCheck;
  const f = fixture(()=>new Promise(resolve=>{resolveCheck=resolve;}));
  const pending = f.monitor.request();
  f.advance(300000); assert.equal(await f.monitor.request(),false); assert.equal(f.calls,1);
  resolveCheck(); await pending;
  f.setUpdating(true); assert.equal(await f.monitor.request(),false);
  f.setUpdating(false); const next=f.monitor.request(); resolveCheck(); await next;
  assert.equal(f.calls,2);
});

test('a temporary network failure does not stop subsequent checks', async () => {
  let fail = true;
  const f=fixture(async()=>{if(fail)throw Error('offline');});
  assert.equal(await f.monitor.request(),false);
  fail=false;f.advance(30000);assert.equal(await f.monitor.request(),true);
});

test('automatic checks preserve retry UI/resources and dispose duplicate native resources', async () => {
  const closed=[];let shown=0;
  await refreshAvailableUpdate({check:async()=>({version:'0.5.6',close:async()=>closed.push('new')}),
    getCurrent:()=>({version:'0.5.6',close:async()=>closed.push('current')}),isUpdating:()=>false,onAvailable:()=>shown++});
  assert.deepEqual(closed,['new']);assert.equal(shown,0);
});

test('an install starting during a background request cannot have its update replaced', async () => {
  let updating=false;let closed=false;
  await refreshAvailableUpdate({check:async()=>{updating=true;return {version:'0.5.6',close:async()=>{closed=true;}};},
    getCurrent:()=>null,isUpdating:()=>updating,onAvailable:()=>assert.fail('install state replaced')});
  assert.equal(closed,true);
});

test('newer releases are shown and superseded native resources are released', async () => {
  const events=[];
  await refreshAvailableUpdate({check:async()=>({version:'0.5.7'}),getCurrent:()=>({version:'0.5.6',close:async()=>events.push('close')}),
    isUpdating:()=>false,onAvailable:update=>events.push(update.version)});
  assert.deepEqual(events,['0.5.7','close']);
});
