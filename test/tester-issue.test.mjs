import test from 'node:test';
import assert from 'node:assert/strict';
import {setupTesterIssue} from '../site/tester-issue.js';
test('a late invitation response cannot reopen or fill a closed issue window',async()=>{
 const nodes=new Map();const root={querySelector(key){if(!nodes.has(key)){const classes=new Set();nodes.set(key,{value:'',textContent:'',open:false,handlers:{},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},addEventListener(k,fn){this.handlers[k]=fn;},showModal(){this.open=true;},close(){this.open=false;this.handlers.close?.();}});}return nodes.get(key);}};
 let resolve;const pending=new Promise(r=>{resolve=r;});const client={rpc(){return{abortSignal(){return pending;}};}};
 const issuer=setupTesterIssue({client,root,page:{},isActive:()=>true});const get=id=>root.querySelector('#'+id);
 issuer.open();get('testerInviteName').value='수민';const request=get('testerIssueForm').handlers.submit({preventDefault(){}});
 get('testerIssueClose').handlers.click();resolve({data:{token:'a'.repeat(64),invite_id:'12345678-1234-4234-8234-123456789abc'},error:null});await request;
 assert.equal(get('testerIssueDialog').open,false);assert.equal(get('testerInviteUrl').value,'');issuer.open();assert.equal(get('testerInviteName').value,'');
});
