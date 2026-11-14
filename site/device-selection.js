import { openDialog, closeDialog } from './ui-motion.js';
const COMPUTER = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="7" y="8" width="34" height="25" rx="4"/><path d="M17 41h14m-7-8v8"/></svg>';
const PHONE = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="13" y="4" width="22" height="40" rx="5"/><path d="M21 9h6m-4 29h2"/></svg>';
export function deviceIcon(type) { return type==='mobile'?PHONE:COMPUTER; }
export function uniqueDevices(peers, ownId) {
  return [...new Map(peers.filter(p=>p && typeof p.deviceId==='string' && p.deviceId.length>0 && p.deviceId.length<=200 && p.deviceId!==ownId).map(p=>[p.deviceId,p])).values()];
}
export function selectionRequired(pair, peers) {
  return peers.length>0 && (!pair || !peers.some(p=>p.deviceId===pair.peer_device_id) || (!pair.confirmed && peers.length>1));
}
export function canReceiveFrom(pair, peers, sender, target, ownId) {
  return Boolean(pair && !selectionRequired(pair,peers) && peers.some(p=>p.deviceId===pair.peer_device_id && p.canReceive!==false)
    && sender===pair.peer_device_id && (!target || target===ownId));
}
export function deviceChoiceMessage(peers, ownType) {
  const pcs=peers.filter(p=>p.type!=='mobile').length+(ownType==='desktop'?1:0), phones=peers.filter(p=>p.type==='mobile').length+(ownType==='mobile'?1:0);
  if(pcs>1 && phones>1)return `컴퓨터 ${pcs}대와 휴대폰 ${phones}대가 연결됐어요.`;
  if(pcs>1) return `컴퓨터 ${pcs}대가 연결됐어요.`;
  if(phones>1) return `휴대폰 ${phones}대가 연결됐어요.`;
  return '연결할 수 있는 기기가 여러 대 있어요.';
}

export function setupDeviceSelection({client,deviceId,deviceType,root=document,onChange=()=>{},onStatus=()=>{},onChanged=async()=>{}}) {
  const dialog=root.createElement('dialog'); dialog.className='device-choice-dialog';
  dialog.setAttribute('aria-labelledby','deviceChoiceTitle');
  dialog.innerHTML='<div class="device-choice-sheet"><header><p>잠시만요!</p><h2 id="deviceChoiceTitle">연결할 기기를 선택해 주세요.</h2><p class="device-choice-description">Clipbridge는 한 번에 상대 기기 한 대와 연결할 수 있어요.<br>어떤 기기와 연결할까요?</p></header><div class="device-choice-options"></div><p class="device-choice-message" role="status" aria-live="polite"></p><button type="button" class="device-choice-later">나중에 선택</button></div>';
  root.body.append(dialog);
  const options=dialog.querySelector('.device-choice-options'), message=dialog.querySelector('.device-choice-message');
  let peers=[], pair=null, active=null, generation=0, running=false, timer, checking=false, again=false, busy=false;
  let dismissed='', autoBlocked=false, loaded=false, rendered='';
  const fingerprint=()=>peers.map(p=>p.deviceId).sort().join('|')+':'+(pair?.pair_id||'')+':'+Boolean(pair?.confirmed);
  function publishActive(peer) {
    const signature=peer ? peer.deviceId+':'+pair?.pair_id : '';
    if(active?.signature===signature || (!active && !peer))return;
    active=peer?{...peer,signature}:null; onChange(active);
  }
  function renderDialog(force=false) {
    if(!peers.length){closeDialog(dialog);return;}
    if(!force && dismissed===fingerprint())return;
    const stamp=fingerprint()+':'+busy;
    if(dialog.open && rendered===stamp && !force)return;
    rendered=stamp;
    dialog.querySelector('#deviceChoiceTitle').textContent=peers.length===1?'연결할 기기를 선택해 주세요.':deviceChoiceMessage(peers,deviceType);
    const existing=new Map([...options.children].map(button=>[button.dataset.deviceId,button]));
    let index=0;
    for(const peer of peers) {
      let button=existing.get(peer.deviceId);
      if(!button){button=root.createElement('button');button.type='button';button.className='device-choice-item';button.dataset.deviceId=peer.deviceId;button.innerHTML=(peer.type==='mobile'?PHONE:COMPUTER)+'<span><strong></strong><small></small></span>';button.addEventListener('click',()=>{void select(peer.deviceId,true);});}
      existing.delete(peer.deviceId);button.disabled=busy;button.setAttribute('aria-pressed',String(peer.deviceId===pair?.peer_device_id));
      button.querySelector('strong').textContent=peer.deviceName || (peer.type==='mobile'?'휴대폰':'컴퓨터');
      button.querySelector('small').textContent=[peer.model||peer.platform,peer.deviceId===pair?.peer_device_id?(active?'현재 연결 기기':'기존 연결 기기'):null].filter(Boolean).join(' · ');
      if(options.children[index]!==button)options.insertBefore(button,options.children[index]||null);index++;
    }
    for(const button of existing.values())button.remove();
    openDialog(dialog);
  }
  function evaluate() {
    if(!running || !loaded)return;
    const selected=peers.find(p=>p.deviceId===pair?.peer_device_id);
    if(selected && !selectionRequired(pair,peers)) {
      publishActive(selected.canReceive===false?null:selected); closeDialog(dialog);dismissed='';return;
    }
    publishActive(null);
    if(!peers.length){closeDialog(dialog);return;}
    if(peers.length===1 && !pair && !busy && !autoBlocked) {void select(peers[0].deviceId,false);return;}
    renderDialog();
  }
  async function rpc(name,args) {
    const {data,error}=await client.rpc(name,args).abortSignal(AbortSignal.timeout(10000));if(error)throw error;return data;
  }
  async function select(peerId,confirmed) {
    if(busy || !running || !peers.some(p=>p.deviceId===peerId))return;
    busy=true;const current=generation;message.textContent='기기를 연결하고 있어요…';
    if(confirmed)renderDialog(true);
    try {
      const result=await rpc('select_account_device',{p_device_id:deviceId,p_peer_id:peerId,p_confirm:confirmed});
      if(current!==generation)return;
      if(result?.error){autoBlocked=true;message.textContent='기기를 선택하면 해당 기기의 기존 연결이 바뀝니다.';}
      else {pair=result;dismissed='';message.textContent='';await onChanged(result.affected_device_ids || [deviceId,peerId]);}
    } catch {if(current===generation){autoBlocked=true;message.textContent='연결하지 못했어요. 인터넷 연결을 확인하고 다시 선택해 주세요.';}}
    finally {if(current===generation){busy=false;evaluate();}}
  }
  async function refresh() {
    if(!running)return;
    if(checking){again=true;return;}
    checking=true;const current=generation;
    try {const result=await rpc('get_account_device_pair',{p_device_id:deviceId});if(current===generation){pair=result;loaded=true;evaluate();}}
    catch {if(current===generation){loaded=false;publishActive(null);message.textContent='연결 상태를 확인하지 못했어요. 다시 시도해 주세요.';}}
    finally {checking=false;onStatus();if(again&&running){again=false;void refresh();}}
  }
  dialog.querySelector('.device-choice-later').addEventListener('click',()=>{dismissed=fingerprint();closeDialog(dialog);});
  dialog.addEventListener('cancel',event=>{event.preventDefault();dismissed=fingerprint();closeDialog(dialog);});
  return {
    current:()=>active,
    status(){if(!running)return 'idle';if(!loaded)return checking?'checking':'error';if(pair && peers.find(p=>p.deviceId===pair.peer_device_id)?.canReceive===false)return 'peer-paused';return active?'connected':peers.length?'selection':'waiting';},
    accepts:(payload)=>Boolean(running && loaded && active) && canReceiveFrom(pair,peers,payload?.deviceId,payload?.targetDeviceId,deviceId),
    setPeers(value){const next=uniqueDevices(value,deviceId);if(next.map(p=>p.deviceId).sort().join('|')!==peers.map(p=>p.deviceId).sort().join('|'))autoBlocked=false;peers=next;evaluate();},
    async start(){if(running)return;running=true;++generation;timer=setInterval(()=>{void refresh();},15000);await refresh();},
    stop(){running=false;++generation;clearInterval(timer);pair=null;loaded=false;peers=[];busy=false;dismissed='';autoBlocked=false;rendered='';closeDialog(dialog,undefined,{immediate:true});publishActive(null);},
    refresh,
    async changed(){autoBlocked=false;publishActive(null);await refresh();},
    open(){if(!running)return;message.textContent=peers.length?'':'연결할 수 있는 다른 기기가 없습니다.';renderDialog(true);},
    async release(){const affected=[deviceId,pair?.peer_device_id].filter(Boolean);await rpc('clear_account_device_pair',{p_device_id:deviceId});pair=null;publishActive(null);await onChanged(affected);},
  };
}
