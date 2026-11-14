import test from 'node:test';
import assert from 'node:assert/strict';
import {openDialog,closeDialog} from '../site/ui-motion.js';
function fixture(reduce=false){
 const pending=[];let closes=0;
 const dialog={open:false,inert:false,ownerDocument:{defaultView:{matchMedia:()=>({matches:reduce}),getComputedStyle:()=>({opacity:'1',transform:'none'})}},showModal(){this.open=true;},close(){this.open=false;closes++;},animate(){let resolve,reject;const finished=new Promise((a,b)=>{resolve=a;reject=b;});const animation={finished,cancel(){reject(new Error('cancelled'));},finish(){resolve();}};pending.push(animation);return animation;}};
 return{dialog,pending,get closes(){return closes;}};
}
test('dialog closing waits for its exit and cannot close a reopened dialog',async()=>{
 const f=fixture();openDialog(f.dialog);closeDialog(f.dialog);assert.equal(f.dialog.open,true);assert.equal(f.dialog.inert,true);
 openDialog(f.dialog);assert.equal(f.dialog.inert,false);f.pending.at(-1).finish();await Promise.resolve();await Promise.resolve();assert.equal(f.dialog.open,true);assert.equal(f.closes,0);
 closeDialog(f.dialog);f.pending.at(-1).finish();await Promise.resolve();await Promise.resolve();assert.equal(f.dialog.open,false);assert.equal(f.closes,1);
});
test('reduced motion and logout close immediately without lingering modal state',()=>{
 const reduced=fixture(true);openDialog(reduced.dialog);closeDialog(reduced.dialog);assert.equal(reduced.closes,1);assert.equal(reduced.pending.length,0);
 const f=fixture();openDialog(f.dialog);closeDialog(f.dialog);closeDialog(f.dialog,undefined,{immediate:true});assert.equal(f.dialog.open,false);assert.equal(f.dialog.inert,false);
});
