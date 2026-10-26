import test from 'node:test';
import assert from 'node:assert/strict';
import { setupCodeTransfer } from '../site/code-transfer.js';

function fixture(t, reply) {
 const oldDocument = globalThis.document;
 const elements = new Map();
 const get = selector => {
  if (!elements.has(selector)) elements.set(selector,{value:'',textContent:'',hidden:false,disabled:false,handlers:{},addEventListener(name,fn){this.handlers[name]=fn;}});
  return elements.get(selector);
 };
 const dialog = get('dialog');
 dialog.querySelector = get;
 dialog.querySelectorAll = () => [];
 dialog.showModal = () => { dialog.open=true; };
 dialog.close = () => { dialog.open=false; dialog.handlers.close?.(); };
 globalThis.document = {querySelector:get,createElement:()=>dialog,body:{append(){}}};
 t.after(()=>{globalThis.document=oldDocument;});
 const calls=[],copies=[];
 let session={access_token:'token'}, authCallback;
 const client = {
  auth:{ getSession:async()=>({data:{session}}),onAuthStateChange:fn=>{authCallback=fn;} },
  rpc:(name,args)=>{calls.push({name,args});return {abortSignal:async()=>({data:await reply(args),error:null})};},
 };
 setupCodeTransfer({getClient:()=>client,copyText:async text=>{copies.push(text);}});
 return {get,dialog,calls,copies,open:()=>get('#codeTransferButton').handlers.click(),
  click:action=>dialog.handlers.click({target:{closest:()=>({dataset:{action}})}}),
  logout:()=>{session=null;authCallback('SIGNED_OUT');}};
}

test('requires login before opening and sends only explicitly entered text',async t=>{
 const ui=fixture(t,()=>({ok:true,code:'ABC123DEF456',shareId:'share',expiresAt:new Date(Date.now()+600000).toISOString()}));
 await ui.open(); assert.equal(ui.dialog.open,true);
 ui.get('textarea').value='친구에게 보내요';
 await ui.click('create_text');
 assert.deepEqual(ui.calls[0],{name:'code_transfer_action',args:{p_action:'create_text',p_text:'친구에게 보내요'}});
 assert.equal(ui.get('output').textContent,'ABC123-DEF456');
 await ui.click('copy_code'); assert.deepEqual(ui.copies,['ABC123-DEF456']);
 ui.logout(); await ui.open(); assert.equal(ui.dialog.open,false);
 assert.equal(ui.get('textarea').value,'');
});

test('received HTML stays text and copying requires a separate action',async t=>{
 const text='<img src=x onerror=alert(1)>';
 const ui=fixture(t,()=>({ok:true,text,shareId:'share',file:null}));
 await ui.open();ui.get('input').value='ABC123-DEF456';await ui.click('claim');
 assert.equal(ui.get('pre').textContent,text);
 assert.deepEqual(ui.copies,[]);
 await ui.click('copy_text');assert.deepEqual(ui.copies,[text]);
});

test('expired codes show a useful error and do not expose received content',async t=>{
 const ui=fixture(t,()=>({ok:false,error:'code_not_available'}));
 await ui.open();await ui.click('claim');
 assert.match(ui.get('[role="status"]').textContent,/만료/);
 assert.equal(ui.get('pre').textContent,'');
});

test('a response arriving after logout cannot restore private text',async t=>{
 let finish;
 const ui=fixture(t,()=>new Promise(resolve=>{finish=resolve;}));
 await ui.open();
 const pending=ui.click('claim');
 await new Promise(resolve=>setImmediate(resolve));
 ui.logout(); finish({ok:true,text:'private message',shareId:'share'});
 await pending;
 assert.equal(ui.dialog.open,false);
 assert.equal(ui.get('pre').textContent,'');
});
