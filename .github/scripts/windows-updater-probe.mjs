import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const output = process.argv[2];
let target;
let lastError = '';
let observedTargets = [];
for (let attempt = 0; attempt < 60; attempt++) {
  try {
    let pages;
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
      try { pages = await (await fetch('http://'+host+':9222/json/list')).json(); break; }
      catch (error) { lastError = error.message; }
    }
    if (!pages) { await delay(500); continue; }
    observedTargets = pages.map(p => ({type:p.type,url:p.url}));
    target = pages.find(p => p.webSocketDebuggerUrl && p.url.includes('tauri'))
      || pages.find(p => p.webSocketDebuggerUrl && p.type !== 'browser');
    if (target) break;
  } catch (error) { lastError = error.message; }
  await delay(500);
}
if (!target) {
  writeFileSync(output,JSON.stringify({stage:'connect',lastError,observedTargets},null,2));
  throw new Error('Installed app WebView did not expose its local test endpoint: '+lastError);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, {once:true}); ws.addEventListener('error', reject, {once:true}); });
const result = await new Promise((resolve, reject) => {
  const deadline = setTimeout(() => reject(new Error('Native upgrade probe timed out')), 180_000);
  ws.addEventListener('close', () => { clearTimeout(deadline); resolve({status:'app-exited-for-installer'}); }, {once:true});
  ws.addEventListener('message', ({data}) => {
    const message = JSON.parse(data);
    if (message.id !== 1) return;
    clearTimeout(deadline);
    if (message.error || message.result?.exceptionDetails) reject(new Error(JSON.stringify(message.error || message.result.exceptionDetails)));
    else resolve(message.result?.result?.value);
  });
  ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{awaitPromise:true,returnByValue:true,expression:`(async()=>{
    const result={stage:'check',downloaded:0};
    try {
      const ipc=window.__TAURI_INTERNALS__;
      const update=await ipc.invoke('plugin:updater|check',{timeout:15000});
      if(!update)throw new Error('No update detected for installed 0.3.2');
      result.currentVersion=update.currentVersion;result.targetVersion=update.version;
      result.stage='download-and-install';
      const channel=ipc.transformCallback(raw=>{
        const event=raw.message;
        if(event?.event==='Progress')result.downloaded+=event.data.chunkLength;
        if(event?.event==='Finished')result.downloadFinished=true;
      });
      await ipc.invoke('plugin:updater|download_and_install',{rid:update.rid,onEvent:'__CHANNEL__:'+channel});
      return {...result,ok:true};
    }catch(error){return {...result,ok:false,error:typeof error==='string'?error:(error?.message||String(error))};}
  })()`}}));
});
writeFileSync(output,JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
ws.close();
if(result?.ok === false)process.exitCode=1;
