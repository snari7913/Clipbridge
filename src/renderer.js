import { releaseLabel } from '../site/release-version.js';
import { openUrl } from '@tauri-apps/plugin-opener';
import { connectionView, fileLifetime } from '../site/ui-state.js';
import '../site/ui-foundation.css';
import '../site/device-selection.css';
import { setupDeviceSelection, deviceIcon } from '../site/device-selection.js';
import { setupLegalConsent } from '../site/legal-consent.js';
import { createClient } from '../node_modules/@supabase/supabase-js/dist/module/index.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { setupEmailLogin } from '../site/email-login.js';
import { setupFriendConnection } from '../site/friend-connection.js';
import { setupAccountMenu } from '../site/account-menu.js';
import { readDesktopTesterInvite } from '../site/tester-invite.js';
import { withTimeout, needsReconnect, validClipboardPayload } from './desktop-recovery.js';
import { updateErrorMessage } from './update-errors.js';
import { performUpdate } from './update-flow.js';
import { createUpdateMonitor, refreshAvailableUpdate } from './update-monitor.js';

const clipBridge = {
  getDeviceInfo: () => invoke('get_device_info'),
  getConfig: async () => ({
    supabaseUrl: 'https://mlhnaizofrknrydaxpuo.supabase.co',
    supabasePublishableKey: 'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K',
  }),
  openAuthBrowser: async (url) => {
    try {
      await invoke('open_auth_browser', { url });
      return { ok: true };
    } catch (error) { return { ok: false, error: String(error) }; }
  },
  onAuthCallback: async (callback) => {
    await onOpenUrl((urls) => urls.forEach(callback));
    const urls = await getCurrent();
    urls?.forEach(callback);
  },
  setSync: (enabled) => invoke('set_sync', { enabled }),
  applyRemoteText: (text) => invoke('apply_remote_text', { text }),
  chooseAndUploadFile: (accessToken, senderDeviceId, targetDeviceId) => invoke('choose_and_upload_file', { accessToken, senderDeviceId, targetDeviceId }),
  downloadTransfer: (accessToken, transferId) => invoke('download_transfer', { accessToken, transferId }),
  logEvent: (event, details = {}) => invoke('log_event', { event, details }),
  onLocalClipboard: (callback) => listen('clipboard-local-change', (event) => callback(event.payload)),
  onFileProgress: (callback) => listen('file-upload-progress', (event) => callback(event.payload)),
};

const $ = (selector) => document.querySelector(selector);
const state = { supabase: null, session: null, channel: null, device: null, enabled: true, seenIds: new Set(), peers: [], pending: new Map(), reconnectTimer: null, update: null, friend: null };
let channelGeneration = 0;
let friendUI;
let devicePicker;
let accountMenu;
let legalConsent;
const authCallbacks = new Set();
const applyingIds = new Set();
let recovering = false;
let lastConnectionCheck = Date.now();

async function recoverConnection() {
  if (!state.session || recovering) return;
  recovering = true;
  try {
    const { data, error } = await withTimeout(state.supabase.auth.getSession(), 15_000, '로그인 연결 확인 시간이 초과됐습니다.');
    if (error) throw error;
    if (!data.session) return;
    state.session = data.session;
    await invoke('set_access_token', { token: data.session.access_token });
    const now = Date.now();
    if (needsReconnect({ channelState: state.channel?.state, socketConnected: state.supabase.realtime.isConnected(), elapsedMs: now - lastConnectionCheck })) {
      await openAccountChannel(data.session);
    }
    lastConnectionCheck = now;
  } catch (error) {
    logEvent('recovery-error', { message: error.message || String(error) });
  } finally { recovering = false; }
}

function rememberId(id) {
  state.seenIds.add(id);
  if (state.seenIds.size > 2000) state.seenIds.delete(state.seenIds.values().next().value);
}

function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function renderReceivedFile() {
  const file=state.latestFile;if(!file)return;
  const lifetime=fileLifetime(file);
  $('#receivedFileMeta').textContent=`${formatBytes(Number(file.sizeBytes||file.size_bytes))} · ${state.latestFileSender||'선택한 기기'} · ${lifetime.label}`;
  $('#downloadFileButton').disabled=lifetime.expired;
  $('#downloadFileButton').textContent=lifetime.expired?'기간 만료':'다운로드';
}
function showReceivedFile(transfer,senderName='선택한 기기') {
  state.latestFile=transfer;state.latestFileSender=senderName;
  $('#receivedFileName').textContent=transfer.fileName||transfer.file_name;
  $('#receivedFile').classList.remove('hidden');renderReceivedFile();
}
setInterval(renderReceivedFile,60000);

function logEvent(event, details = {}) {
  clipBridge.logEvent(event, details).catch(() => {});
}

function setBadge(text, online = false) {
  const badge = $('#connectionBadge');
  badge.textContent = text;
  badge.className = `badge ${online ? 'online' : 'offline'}`;
}

function showMessage(text, isError = false) {
  $('#authMessage').textContent = text;
  $('#authMessage').style.color = isError ? '#a33c2e' : '#087c71';
}

async function checkForUpdate() {
  try {
    await refreshAvailableUpdate({
      check, getCurrent: () => state.update, isUpdating: () => Boolean(state.updating),
      onAvailable: update => {
        state.update = update;
        $('#updateTitle').textContent = `Clipbridge ${releaseLabel(update.version)} 업데이트 가능`;
        $('#updateDetail').textContent = '새 버전을 사용할 수 있습니다.';
        $('#updateButton').textContent = '지금 업데이트';
        $('#updateBanner').classList.remove('hidden');
        logEvent('update-available', { version: update.version });
      },
    });
  } catch (error) {
    logEvent('update-check-error', { message: updateErrorMessage(error) });
  }
}
const updateMonitor = createUpdateMonitor({
  checkForUpdate, isUpdating: () => Boolean(state.updating),
});

$('#updateButton').addEventListener('click', async () => {
  if (state.updating) return;
  state.updating = true;
  const attempt = state.updateAttempt = (state.updateAttempt || 0) + 1;
  const button = $('#updateButton');
  button.disabled = true;
  button.textContent = '업데이트 확인 중…';
  $('#updateDetail').textContent = '업데이트 정보를 다시 확인하고 있습니다.';
  let downloaded = 0;
  let total = 0;
  let stage = 'download';
  try {
    const updated = await performUpdate({
      check, previous: state.update, relaunch,
      onUpdate: (update) => {
        state.update = update;
        if (update) {
          $('#updateTitle').textContent = `Clipbridge ${releaseLabel(update.version)} 업데이트 가능`;
          $('#updateDetail').textContent = update.body || '새 버전을 내려받습니다.';
        }
      },
      onStage: (value) => {
        stage = value;
        button.textContent = { check: '업데이트 확인 중…', download: '다운로드 준비 중…', install: '업데이트 설치 중…', restart: '설치 완료 · 다시 시작 중' }[value];
      },
      onProgress: (event) => {
      if (!state.updating || state.updateAttempt !== attempt) return;
      if (event.event === 'Started') total = event.data.contentLength || 0;
      if (event.event === 'Progress') downloaded += event.data.chunkLength;
      if (event.event === 'Finished') {
        button.textContent = '다운로드 완료 · 서명 확인 중…';
      } else if (total > 0) {
        button.textContent = `업데이트 중 ${Math.min(100, Math.round((downloaded / total) * 100))}%`;
      } else {
        button.textContent = '업데이트 내려받는 중…';
      }
      },
    });
    if (!updated) $('#updateBanner').classList.add('hidden');
  } catch (error) {
    button.disabled = false;
    button.textContent = '다시 시도';
    const message = updateErrorMessage(error);
    const label = { check: '업데이트 확인', download: '다운로드·서명 확인', install: '설치', restart: '다시 시작' }[error.stage || stage];
    $('#updateDetail').textContent = `${label} 중 오류: ${message}`;
    logEvent('update-install-error', { stage, message });
  } finally {
    state.updating = false;
    button.disabled = false;
  }
});

function updatePresenceStatus() {
  if (!state.enabled) return;
  const presences = state.channel ? Object.values(state.channel.presenceState()).flat() : [];
  const unique = new Map();
  for (const peer of presences) {
    if (peer.deviceId && peer.deviceId !== state.device.id && (!state.friend || peer.deviceId === state.friend.peer_device_id)) unique.set(peer.deviceId, peer);
  }
  state.peers = [...unique.values()];
  devicePicker?.setPeers(state.friend ? [] : state.peers);
  renderConnectionStatus();
}
function renderConnectionStatus() {
  if(!state.device)return;
  const peer=state.friend?state.peers.find(p=>p.deviceId===state.friend.peer_device_id):devicePicker?.current();
  const view=connectionView({enabled:state.enabled,status:devicePicker?.status(),peer,available:state.peers.length,friend:Boolean(state.friend)});
  const signature=view.state+':'+(peer?.deviceId||'');
  const changed=state.connectionSignature!==signature;state.connectionSignature=signature;
  $('#syncView').dataset.state=view.state;
  setBadge(view.badge,view.state==='connected');
  $('#syncStatus').textContent=view.state==='connected'?'기기와 연결됐어요':view.title;
  $('#accountEmail').textContent=peer?.deviceName || (state.friend?'상대 기기':'기기를 선택해 주세요');
  $('#peerDeviceIcon').innerHTML=deviceIcon(peer?.type);
  $('#peerCount').textContent=peer?(peer.model||peer.platform||'연결된 기기'):view.badge;
  $('#changePeerButton').textContent=view.state==='connected'?'기기 변경':view.state==='error'?'다시 확인':'기기 선택';
  $('#changePeerButton').disabled=Boolean(state.friend)||(!state.peers.length&&view.state!=='error');
  $('#changeDeviceButton').disabled=Boolean(state.friend)||!state.peers.length;
  $('#connectionHelp').classList.toggle('hidden',view.state==='connected');
  $('#connectionHelpText').textContent=view.help;
  $('#copyMobileLink').classList.toggle('hidden',view.state!=='waiting');
  friendUI?.setPeerConnected(Boolean(peer));
  if(changed)$('#lastActivity').textContent=view.state==='connected'?'복사할 내용을 기다리고 있어요.':'위 안내를 확인해 주세요.';
}
$('#changePeerButton').addEventListener('click',()=>{if(devicePicker?.status()==='error')void devicePicker.changed();else devicePicker?.open();});
$('#copyMobileLink').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('https://clipbridge.duckdns.org/app/');$('#connectionHelpText').textContent='링크를 복사했어요. 휴대폰에서 열고 같은 계정으로 로그인하세요.';}catch{$('#connectionHelpText').textContent='휴대폰에서 clipbridge.duckdns.org/app/ 을 열어주세요.';}});
$('#proInfoButton').addEventListener('click',()=>openUrl('https://clipbridge.duckdns.org/pro.html').catch(()=>{}));

async function sendClipboard(text, targetDeviceId) {
  const channel = state.channel;
  if (!channel || !state.session || !state.enabled) return;
  if (!state.friend && devicePicker.current()?.deviceId !== targetDeviceId) return;
  const id = crypto.randomUUID();
  rememberId(id);
  const payload = {
    id, text, targetDeviceId: targetDeviceId || null,
    deviceId: state.device.id,
    deviceName: state.device.name,
    createdAt: new Date().toISOString(),
  };
  state.pending.set(id, { attempts: 0, acknowledged: false, targetDeviceId });

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const pending = state.pending.get(id);
    if (!state.friend && devicePicker.current()?.deviceId !== targetDeviceId) break;
    if (!pending || pending.acknowledged || state.channel !== channel || !state.enabled) break;
    pending.attempts = attempt;
    const status = await channel.send({ type: 'broadcast', event: 'clipboard', payload }).catch(() => 'error');
    logEvent('clipboard-sent', { id, attempt, status, targeted: Boolean(targetDeviceId) });
    if (pending.acknowledged || state.channel !== channel || !state.enabled) break;
    if (status !== 'ok') {
      $('#lastActivity').textContent = `전송 재시도 중… (${attempt}/3)`;
    } else {
      $('#lastActivity').textContent = targetDeviceId ? '선택한 기기에 전송 중…' : '다른 기기에 전송 중…';
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
  }

  const pending = state.pending.get(id);
  if (pending && !pending.acknowledged) {
    $('#lastActivity').textContent = '전송했지만 상대 기기의 수신 확인이 없습니다.';
    logEvent('clipboard-ack-timeout', { id, attempts: pending.attempts });
  }
  setTimeout(() => state.pending.delete(id), 30_000);
}

async function recoverSelectedFile(peer) {
  if (!peer || state.friend || !state.session) return;
  const generation = channelGeneration;
  const { data } = await state.supabase.from('file_transfers')
    .select('id,file_name,mime_type,size_bytes,expires_at,sender_device_id,target_device_id')
    .eq('sender_device_id',peer.deviceId).eq('target_device_id',state.device.id)
    .eq('status','ready').gt('expires_at',new Date().toISOString())
    .order('created_at',{ascending:false}).limit(1);
  if (generation === channelGeneration && devicePicker.current()?.deviceId === peer.deviceId && data?.[0]) showReceivedFile(data[0],peer.deviceName || '선택한 기기');
}
$('#changeDeviceButton').addEventListener('click', () => devicePicker?.open());

async function openAccountChannel(session) {
  const generation = ++channelGeneration;
  clearTimeout(state.reconnectTimer);
  const previous = state.channel;
  state.channel = null;
  state.peers = [];
  devicePicker.stop();
  await clipBridge.setSync(false);
  if (previous) await state.supabase.removeChannel(previous);
  await state.supabase.realtime.setAuth(session.access_token);
  if (generation !== channelGeneration || !state.session) return;
  if (!state.friend) await devicePicker.start();
  if (generation !== channelGeneration || !state.session) return;
  const friend = state.friend;
  const topic = friend ? `friend:${friend.id}` : `account:${session.user.id}`;
  const channel = state.supabase.channel(topic, {
    config: { private: true, broadcast: { self: false }, presence: { key: state.device.id } },
  });
  state.channel = channel;

  channel
    .on('broadcast', { event: 'device-pair-changed' }, ({payload}) => { if (!friend && state.channel === channel && (!Array.isArray(payload?.deviceIds) || payload.deviceIds.includes(state.device.id))) void devicePicker.changed(); })
    .on('broadcast', { event: 'clipboard' }, async ({ payload }) => {
      if (state.channel !== channel || !validClipboardPayload(payload)) return;
      if (!state.enabled || payload.deviceId === state.device.id) return;
      if (friend && payload.deviceId !== friend.peer_device_id) return;
      if (!friend && !devicePicker.accepts(payload)) return;
      if (payload.targetDeviceId && payload.targetDeviceId !== state.device.id) return;
      if (state.seenIds.has(payload.id)) {
        await channel.send({
          type: 'broadcast', event: 'clipboard-ack',
          payload: { id: payload.id, deviceId: state.device.id, targetDeviceId: payload.deviceId },
        });
        return;
      }
      if (applyingIds.has(payload.id)) return;
      applyingIds.add(payload.id);
      let result;
      try { result = await clipBridge.applyRemoteText(payload.text); }
      catch (error) { result = { ok: false, error: String(error) }; }
      finally { applyingIds.delete(payload.id); }
      if (state.channel !== channel || !state.enabled) return;
      if (result.ok) {
        rememberId(payload.id);
        $('#lastActivity').textContent = `${payload.deviceName}에서 텍스트를 받았습니다.`;
        logEvent('clipboard-received', { id: payload.id, from: payload.deviceId, length: payload.text.length });
        await channel.send({
          type: 'broadcast', event: 'clipboard-ack',
          payload: { id: payload.id, deviceId: state.device.id, targetDeviceId: payload.deviceId },
        });
      } else {
        $('#lastActivity').textContent = '클립보드를 사용 중입니다. 수신을 다시 시도하고 있어요.';
        logEvent('clipboard-receive-error', { id: payload.id, error: result.error || 'apply_failed' });
      }
    })
    .on('broadcast', { event: 'clipboard-ack' }, ({ payload }) => {
      if (!payload || state.channel !== channel) return;
      if (payload.targetDeviceId !== state.device.id) return;
      const pending = state.pending.get(payload.id);
      if (!pending || payload.deviceId !== pending.targetDeviceId) return;
      pending.acknowledged = true;
      $('#lastActivity').textContent = payload.copied === false
        ? '선택한 기기에 도착했습니다. 해당 화면의 카드를 눌러 복사하세요.'
        : '다른 기기의 클립보드에 도착했습니다.';
      logEvent('clipboard-acknowledged', { id: payload.id, by: payload.deviceId });
    })
    .on('broadcast', { event: 'file-ready' }, ({ payload }) => {
      if (!state.enabled || state.channel !== channel || !payload?.transfer?.id) return;
      if (payload.deviceId === state.device.id) return;
      if (friend && payload.deviceId !== friend.peer_device_id) return;
      if (!friend && !devicePicker.accepts(payload)) return;
      if (payload.targetDeviceId && payload.targetDeviceId !== state.device.id) return;
      showReceivedFile(payload.transfer, payload.deviceName);
      $('#lastActivity').textContent = `${payload.deviceName}에서 파일을 보냈습니다.`;
      logEvent('file-received', { id: payload.transfer.id, from: payload.deviceId });
    })
    .on('presence', { event: 'sync' }, () => {
      updatePresenceStatus();
    })
    .subscribe(async (status, error) => {
      if (generation !== channelGeneration || state.channel !== channel) return;
      if (status === 'SUBSCRIBED') {
        const trackStatus = await channel.track({
          deviceId: state.device.id,
          deviceName: state.device.name,
          model: state.device.model,
          platform: state.device.platform,
          type: 'desktop',
          canReceive: state.enabled,
          onlineAt: new Date().toISOString(),
        });
        logEvent('channel-subscribed', { topic, trackStatus });
        setBadge('연결 중…');
        $('#syncStatus').textContent = '다른 기기를 기다리는 중';
        $('#lastActivity').textContent = '클립보드 대기 중…';
        if (generation !== channelGeneration) return;
        await clipBridge.setSync(state.enabled && (Boolean(friend) || Boolean(devicePicker.current())));
        updatePresenceStatus();
        if (friend) {
          const { data: transfers } = await state.supabase.rpc('get_friend_files', {
            p_connection_id: friend.id, p_device_id: state.device.id,
          });
          if (generation === channelGeneration && transfers?.[0]) showReceivedFile(transfers[0], '연결한 기기');
          return;
        }
      } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        await clipBridge.setSync(false);
        setBadge('채널 연결 실패');
        $('#syncStatus').textContent = error?.message || '실시간 채널을 확인하세요';
        logEvent('channel-error', { status, message: error?.message || '' });
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(() => {
          if (state.session) openAccountChannel(state.session).catch(() => {});
        }, 3000);
      }
    });
}

async function showSignedIn(session) {
  if (!await legalConsent.ensure(session)) {
    await state.supabase.auth.signOut();
    return;
  }
  state.session = session;
  await invoke('set_access_token', { token: session.access_token });
  $('#setupView').classList.add('hidden');
  $('#syncView').classList.remove('hidden');
  $('#accountEmail').textContent = '연결할 기기를 확인하고 있어요';
  $('#deviceName').textContent = state.device.name;
  $('#devicePlatform').textContent = state.device.platform === 'darwin' ? 'macOS' : state.device.platform === 'win32' ? 'Windows' : state.device.platform;
  await accountMenu.start(session);
  await friendUI.start(session);
  if (!state.channel) await openAccountChannel(session);
}

async function handleAuthCallback(callbackUrl) {
  if (authCallbacks.has(callbackUrl)) return;
  try {
    const url = new URL(callbackUrl);
    const invite = readDesktopTesterInvite(url);
    if (invite) { await accountMenu.acceptInvite(invite); return; }
    if (url.protocol !== 'clipbridge:' || url.hostname !== 'auth' || url.pathname !== '/callback') return;
    authCallbacks.add(callbackUrl);
    showMessage('Google 로그인을 완료하는 중…');
    const code = url.searchParams.get('code');
    const authError = url.searchParams.get('error_description');
    if (authError) throw new Error(authError);
    if (!code) throw new Error('로그인 코드가 없습니다.');
    const { data, error } = await state.supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    await invoke('close_auth_browser').catch(() => {});
    await showSignedIn(data.session);
  } catch (error) {
    showMessage(`로그인을 완료하지 못했습니다: ${error.message}`, true);
    $('#googleLoginButton').disabled = false;
  }
}

let googleLoginPending = false;
$('#googleLoginButton').addEventListener('click', async () => {
  if (!state.supabase || googleLoginPending) return;
  if (!await legalConsent.request()) return;
  googleLoginPending = true;
  $('#googleLoginButton').disabled = true;
  try {
  showMessage('브라우저에서 Google 로그인을 완료하세요.');
  const { data, error } = await withTimeout(state.supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: 'clipbridge://auth/callback', skipBrowserRedirect: true },
  }), 20_000, '로그인 요청 시간이 초과됐습니다. 인터넷 연결을 확인하고 다시 시도하세요.');
  if (error || !data.url) {
    showMessage(error?.message || '로그인 주소를 만들지 못했습니다.', true);
    $('#googleLoginButton').disabled = false;
    return;
  }
  const result = await withTimeout(clipBridge.openAuthBrowser(data.url), 15_000, '브라우저 실행 시간이 초과됐습니다. 이메일 로그인도 사용할 수 있어요.');
  if (!result.ok) {
    showMessage(`브라우저를 열지 못했습니다: ${result.error || '기본 브라우저 설정을 확인하세요.'}`, true);
    $('#googleLoginButton').disabled = false;
  }
  } catch (error) {
    showMessage(error.message || String(error), true);
  } finally {
    googleLoginPending = false;
    $('#googleLoginButton').disabled = false;
  }
});

$('#syncToggle').addEventListener('change', async (event) => {
  state.enabled = event.target.checked;
  await clipBridge.setSync(state.enabled && state.channel?.state === 'joined' && (Boolean(state.friend) || Boolean(devicePicker.current())));
  if (state.channel?.state === 'joined') {
    await state.channel.track({
      deviceId: state.device.id, deviceName: state.device.name, model: state.device.model,
      platform: state.device.platform, type: 'desktop', canReceive: state.enabled,
      onlineAt: new Date().toISOString(),
    });
  }
  if (state.enabled) updatePresenceStatus();
  else {
    setBadge('일시 정지');
    $('#syncStatus').textContent = '동기화 일시 정지';
    $('#lastActivity').textContent = '클립보드를 전송하지 않습니다.';
  }
});

$('#logoutButton').addEventListener('click', async () => {
  try { await friendUI.disconnect(); } catch { return; }
  state.session = null;
  ++channelGeneration;
  clearTimeout(state.reconnectTimer);
  state.pending.clear();
  await invoke('set_access_token', { token: null });
  await clipBridge.setSync(false);
  await devicePicker.release().catch(() => {});
  devicePicker.stop();
  if (state.channel) await state.supabase.removeChannel(state.channel);
  await state.supabase.auth.signOut();
  location.reload();
});

$('#sendFileButton').addEventListener('click', async () => {
  if (!state.session || !state.channel) return;
  const button = $('#sendFileButton');
  button.disabled = true;
  button.textContent = '파일 선택 중…';
  $('#fileTransferStatus').textContent = '2GB 이하 파일을 선택하세요.';
  $('#fileTransferStatus').dataset.tone='progress';
  button.setAttribute('aria-busy','true');
  state.uploading=true;state.cancelRequested=false;
  try {
    const { data, error } = await state.supabase.auth.getSession();
    if (error || !data.session) throw new Error('다시 로그인한 후 시도하세요.');
    if (!await accountMenu.canSendFiles()) throw new Error('파일 보내기는 Clipbridge Pro 계정에서 사용할 수 있어요.');
    const channel = state.channel;
    const friend = state.friend;
    const targetDeviceId = friend?.peer_device_id || devicePicker.current()?.deviceId;
    if (!targetDeviceId) throw new Error('먼저 연결할 기기를 선택해 주세요.');
    $('#transferProgress').classList.remove('hidden');$('#uploadProgress').value=0;$('#uploadProgressText').textContent='파일 선택 후 전송을 시작합니다.';$('#cancelFileButton').disabled=false;
    const transfer = await clipBridge.chooseAndUploadFile(data.session.access_token, state.device.id, friend ? null : targetDeviceId);
    if (!transfer) {
      $('#fileTransferStatus').textContent = '파일 선택을 취소했습니다.';
      return;
    }
    if (state.channel !== channel || !state.session || (!friend && devicePicker.current()?.deviceId !== targetDeviceId)) throw new Error('연결이 변경됐습니다. 파일은 업로드됐지만 전송 알림을 보내지 못했어요.');
    if (friend) {
      const { error: shareError } = await state.supabase.rpc('share_friend_file', {
        p_connection_id: friend.id, p_device_id: state.device.id, p_transfer_id: transfer.id,
      });
      if (shareError) throw new Error('상대 기기에 파일 접근 권한을 전달하지 못했어요. 연결을 확인하세요.');
      if (state.channel !== channel || !state.session) throw new Error('연결이 변경됐습니다. 파일 알림을 보내지 못했어요.');
    }
    const status = await channel.send({
      type: 'broadcast',
      event: 'file-ready',
      payload: {
        transfer,
        targetDeviceId,
        deviceId: state.device.id,
        deviceName: state.device.name,
        createdAt: new Date().toISOString(),
      },
    });
    if (status !== 'ok') throw new Error('파일은 업로드됐지만 수신 기기에 알림을 보내지 못했어요. 연결을 확인하세요.');
    $('#fileTransferStatus').textContent = friend
      ? `${transfer.fileName} 전송 완료 · 연결을 유지한 상태에서 24시간 안에 받으세요.`
      : `${transfer.fileName} 전송 완료 · 24시간 동안 받을 수 있어요.`;
    $('#fileTransferStatus').dataset.tone='success';
    $('#lastActivity').textContent = '파일 전송을 완료했습니다.';
    logEvent('file-uploaded', { id: transfer.id, size: transfer.sizeBytes });
  } catch (error) {
    $('#fileTransferStatus').textContent = state.cancelRequested?'파일 전송을 취소했어요.':(error.message || String(error));
    $('#fileTransferStatus').dataset.tone=state.cancelRequested?'neutral':'error';
    logEvent('file-upload-error', { message: error.message || String(error) });
  } finally {
    button.disabled = false;
    button.textContent = '파일 보내기';
    button.removeAttribute('aria-busy');state.uploading=false;$('#transferProgress').classList.add('hidden');
  }
});

$('#downloadFileButton').addEventListener('click', async () => {
  if (!state.latestFile || !state.session || fileLifetime(state.latestFile).expired) return;
  const button = $('#downloadFileButton');
  button.disabled = true;
  button.textContent = '다운로드 준비 중…';
  try {
    await clipBridge.downloadTransfer(state.session.access_token, state.latestFile.id);
    button.textContent = '다운로드 열림';
  } catch (error) {
    button.textContent = '다시 시도';
    $('#receivedFileMeta').textContent = error.message || String(error);
  } finally {
    setTimeout(renderReceivedFile, 1500);
  }
});

$('#cancelFileButton').addEventListener('click',async()=>{
  if(!state.uploading)return;state.cancelRequested=true;$('#cancelFileButton').disabled=true;$('#uploadProgressText').textContent='전송을 취소하고 있어요…';
  try { const accepted=await invoke('cancel_file_upload');if(!accepted){state.cancelRequested=false;$('#uploadProgressText').textContent='파일 저장을 마무리하고 있어요.';} } catch {state.cancelRequested=false;$('#cancelFileButton').disabled=false;$('#uploadProgressText').textContent='취소 요청을 보내지 못했어요. 다시 시도해 주세요.';}
});

clipBridge.onFileProgress(({ uploadedBytes, totalBytes, stage }) => {
  const percent = Math.min(100, Math.round((uploadedBytes / totalBytes) * 100));
  if(!state.uploading)return;
  $('#sendFileButton').textContent='전송 중';
  $('#uploadProgress').value=percent;$('#uploadProgressText').textContent=`${percent}% · ${formatBytes(uploadedBytes)} / ${formatBytes(totalBytes)}`;
  $('#fileTransferStatus').textContent = `${formatBytes(uploadedBytes)} / ${formatBytes(totalBytes)}`;
  if(stage==='finalizing'){$('#cancelFileButton').disabled=true;$('#uploadProgressText').textContent='전송 완료 · 파일 저장을 마무리하고 있어요.';}
});

clipBridge.onLocalClipboard(async ({ text }) => {
  if (!state.enabled || !state.channel) return;
  const target = state.friend?.peer_device_id || devicePicker.current()?.deviceId;
  if (!target) { $('#lastActivity').textContent = '연결할 기기를 선택해 주세요.'; return; }
  await sendClipboard(text, target);
});

async function initialize() {
  state.device = await clipBridge.getDeviceInfo();
  const config = await clipBridge.getConfig();
  const configured = config.supabaseUrl.startsWith('https://') && config.supabasePublishableKey.length > 20;

  if (!configured) {
    $('#googleLoginButton').disabled = true;
    showMessage('개발자 설정이 아직 완료되지 않았습니다.', true);
    return;
  }

  state.supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  legalConsent = setupLegalConsent({ client: state.supabase });
  accountMenu = setupAccountMenu({ client: state.supabase });
  devicePicker = setupDeviceSelection({ client:state.supabase, deviceId:state.device.id, deviceType:'desktop',
    onStatus: renderConnectionStatus,
    onChange: peer => {
      state.pending.clear(); state.latestFile = null; $('#receivedFile').classList.add('hidden');
      clipBridge.setSync(state.enabled && Boolean(peer) && state.channel?.state === 'joined').catch(() => {});
      renderConnectionStatus();
      if (peer) recoverSelectedFile(peer).catch(() => {});
    },
    onChanged: async deviceIds => { await state.channel?.send({type:'broadcast',event:'device-pair-changed',payload:{deviceIds}}).catch(() => {}); },
  });
  friendUI = setupFriendConnection({
    client: state.supabase, deviceId: state.device.id,
    onConnectionChange: async (connection) => {
      state.friend = connection;
      state.pending.clear();
      state.latestFile = null;
      $('#receivedFile').classList.add('hidden');
      $('#fileTransferStatus').textContent = connection
        ? '연결한 기기로 파일을 보냅니다. 상대는 연결 중에 다운로드할 수 있어요.'
        : '파일은 계정 전용 저장소에 24시간 보관됩니다.';
      if (connection) await devicePicker.release().catch(() => {});
      if (state.session) await openAccountChannel(state.session);
    },
  });
  setupEmailLogin({ beforeLogin: () => legalConsent.request(), client: state.supabase, onSession: showSignedIn, showMessage });
  clipBridge.onAuthCallback(handleAuthCallback).catch((error) => showMessage(`로그인 연결을 준비하지 못했습니다: ${error.message}`, true));
  state.supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      legalConsent.reset();
      devicePicker.stop();
      accountMenu.stop();
      friendUI.stop();
      state.friend = null;
      state.session = null;
      ++channelGeneration;
      clearTimeout(state.reconnectTimer);
      state.pending.clear();
      state.peers = [];
      state.latestFile = null;
      invoke('set_access_token', { token: null }).catch(() => {});
      clipBridge.setSync(false).catch(() => {});
      if (state.channel) state.supabase.removeChannel(state.channel).catch(() => {});
      state.channel = null;
      $('#syncView').classList.add('hidden');
      $('#setupView').classList.remove('hidden');
      $('#googleLoginButton').disabled = false;
      return;
    }
    if (!session || !state.session || !['SIGNED_IN', 'TOKEN_REFRESHED'].includes(event)) return;
    state.session = session;
    invoke('set_access_token', { token: session.access_token }).catch(() => {});
    setTimeout(() => state.supabase.realtime.setAuth(session.access_token).then(() => {
      logEvent('realtime-token-updated', { event });
    }).catch((error) => logEvent('realtime-token-error', { message: error.message })), 0);
  });
  const { data } = await state.supabase.auth.getSession();
  if (data.session) await showSignedIn(data.session);
}

initialize().catch((error) => showMessage(`앱을 시작하지 못했습니다: ${error.message}`, true));

window.addEventListener('online', () => { recoverConnection(); void updateMonitor.request(); });
listen('app-resumed', () => { recoverConnection(); void devicePicker?.changed(); void updateMonitor.request(); }).catch(() => {});
window.addEventListener('focus', () => { void updateMonitor.request(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void updateMonitor.request();
});
updateMonitor.start();
setInterval(recoverConnection, 30_000);
