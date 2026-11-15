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

test('scroll and countdown changes do not replay movement; real layout changes still animate',async()=>{
 const frames=[],handlers=new Map();let observer,scrollY=0,top=100,moves=0,cancelled=0;
 const view={get scrollY(){return scrollY;},scrollX:0,innerHeight:800,matchMedia:()=>({matches:false,addEventListener(){}}),requestAnimationFrame:fn=>frames.push(fn),addEventListener(){},MutationObserver:class{constructor(fn){observer=fn;}observe(){}}};
 const root={defaultView:view,body:{},querySelectorAll:selector=>selector.includes('#setupView')?[]:[card],addEventListener:(name,fn)=>handlers.set(name,fn)};
 const card={ownerDocument:root,isConnected:true,parentElement:null,closest:()=>null,matches:selector=>selector.includes('.file-transfer'),getClientRects:()=>[{}],getBoundingClientRect:()=>({left:0,top:top-scrollY,height:80}),getAttribute:()=> 'after',animate(){moves++;let reject;const finished=new Promise((_,r)=>{reject=r;});return{finished,cancel(){cancelled++;reject(new Error('cancelled'));}};}};
 const {setupMotion}=await import('../site/ui-motion.js');setupMotion(root);const flush=()=>{while(frames.length)frames.shift()();};flush();
 const mutation=()=>observer([{type:'attributes',attributeName:'class',oldValue:'before',target:card}]);
 scrollY=80;mutation();flush();assert.equal(moves,0);
 observer([{type:'childList',addedNodes:[{nodeType:3}],removedNodes:[],target:{matches:()=>false}}]);assert.equal(frames.length,0);
 top=140;mutation();flush();assert.equal(moves,1);
 handlers.get('scroll')();await Promise.resolve();assert.equal(cancelled,1);mutation();flush();assert.equal(moves,1);
});
