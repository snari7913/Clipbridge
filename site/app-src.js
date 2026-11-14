import { connectionView, fileLifetime } from './ui-state.js';
import './ui-foundation.css';
import './device-selection.css';
import './ui-motion.css';
import './ui-motion.js';
import { setupDeviceSelection } from './device-selection.js';
import { setupLegalConsent } from './legal-consent.js';
import { createClient } from '../node_modules/@supabase/supabase-js/dist/module/index.js';
import { setupEmailLogin } from './email-login.js';
import { setupFriendConnection } from './friend-connection.js';
import { setupAccountMenu } from './account-menu.js';
import { legacyInviteRedirect, readTesterToken, isMobileDevice } from './tester-invite.js';

const desktopInvite = legacyInviteRedirect(location, navigator);
if (desktopInvite) location.replace(desktopInvite);
const enrollmentPage = !desktopInvite && (new URLSearchParams(location.search).get('enroll') === 'web'
  || Boolean(readTesterToken(location.hash)) || sessionStorage.getItem('clipbridge-enrollment-page') === '1');
if (enrollmentPage) {
  document.body.classList.add('enrollment-page');
  sessionStorage.setItem('clipbridge-enrollment-page', '1');
}

const SUPABASE_URL = 'https://mlhnaizofrknrydaxpuo.supabase.co';
const SUPABASE_KEY = 'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K';
const $ = (selector) => document.querySelector(selector);
const state = { session: null, channel: null, deviceId: null, latest: null, latestFile: null, seenIds: new Set(), friend: null };
let channelGeneration = 0;
let friendUI;
let devicePicker;
let accountMenu;
let legalConsent;
let reconnectTimer;

async function acknowledge(payload, copied) {
  if (!state.channel) return;
  await state.channel.send({
    type: 'broadcast', event: 'clipboard-ack',
    payload: { id: payload.id, deviceId: state.deviceId, targetDeviceId: payload.deviceId, copied },
  });
}
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

function getDeviceId() {
  let id = localStorage.getItem('clipbridge-device-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('clipbridge-device-id', id);
  }
  return id;
}

function mobilePlatform() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios ? 'ios' : /Android/i.test(navigator.userAgent) ? 'android' : /Windows/i.test(navigator.userAgent) ? 'win32' : /Mac/i.test(navigator.userAgent) ? 'darwin' : 'linux';
}

function setPill(text, online = false) {
  $('#connectionPill').textContent = text;
  $('#connectionPill').className = `connection-pill ${online ? 'online' : ''}`;
}

function updatePeers() {
  const peers = state.channel ? Object.values(state.channel.presenceState()).flat() : [];
  state.peers = peers.filter(peer => peer.deviceId !== state.deviceId);
  friendUI?.setPeerConnected(peers.some(peer => peer.deviceId === state.friend?.peer_device_id));
  devicePicker?.setPeers(state.friend ? [] : peers);
  renderPeerStatus();
}
function renderPeerStatus() {
  $('#changeDeviceButton').disabled = Boolean(state.friend) || !state.peers?.length;
  if (state.friend) {
    $('#peerStatus').textContent = state.peers?.some(peer => peer.deviceId === state.friend.peer_device_id) ? '기기와 연결됐어요' : '상대 기기의 연결을 기다리고 있어요.';
    return;
  }
  const peer = devicePicker?.current();
  const view=connectionView({status:devicePicker?.status(),peer,available:state.peers?.length||0});
  setPill(view.badge,Boolean(peer));
  $('#peerStatus').textContent=peer?view.title:view.help;
}
async function recoverSelectedFile(peer) {
  if (!peer || state.friend || !state.session) return;
  const generation = channelGeneration;
  const { data } = await supabase.from('file_transfers')
    .select('id,file_name,mime_type,size_bytes,expires_at,sender_device_id,target_device_id')
    .eq('sender_device_id',peer.deviceId).eq('target_device_id',state.deviceId)
    .eq('status','ready').gt('expires_at',new Date().toISOString())
    .order('created_at',{ascending:false}).limit(1);
  if (generation === channelGeneration && devicePicker.current()?.deviceId === peer.deviceId && data?.[0]) receiveFile({transfer:data[0],deviceId:peer.deviceId,targetDeviceId:state.deviceId});
}
$('#changeDeviceButton').addEventListener('click',()=>devicePicker?.open());

async function copyLatest(automatic = false) {
  if (!state.latest) return false;
  const latest = state.latest;
  try {
    await navigator.clipboard.writeText(latest.text);
    $('#copyAction').textContent = automatic ? '클립보드에 바로 복사됐어요' : '복사됐어요';
    $('#receiverTitle').textContent = '클립보드 복사 완료';
    await acknowledge(latest, true).catch(() => {});
    return true;
  } catch {
    $('#copyAction').textContent = '이 카드를 누르면 복사돼요';
    $('#receiverTitle').textContent = '새 클립보드 도착';
    return false;
  }
}

async function receiveClipboard(payload) {
  if (state.friend && payload?.deviceId !== state.friend.peer_device_id) return;
  if (!state.friend && !devicePicker.accepts(payload)) return;
  if (!payload?.id || typeof payload.text !== 'string' || !payload.text || new TextEncoder().encode(payload.text).length > 1_000_000 || payload.deviceId === state.deviceId) return;
  if (payload.targetDeviceId && payload.targetDeviceId !== state.deviceId) return;
  if (state.seenIds.has(payload.id)) return;
  state.seenIds.add(payload.id);
  if (state.seenIds.size > 2000) state.seenIds.delete(state.seenIds.values().next().value);
  document.body.classList.remove('has-received-file');
  state.latest = payload;
  $('#receivedText').textContent = payload.text;
  $('#copyCard').disabled = false;
  $('#copyCard').classList.remove('empty');
  $('#copyAction').textContent = '클립보드로 옮기는 중…';
  const copied = await copyLatest(true);
  if (!copied) await acknowledge(payload, false);
}

function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function receiveFile(payload) {
  if (state.friend && payload?.deviceId !== state.friend.peer_device_id) return;
  if (!state.friend && !devicePicker.accepts(payload)) return;
  if (!payload?.transfer?.id || payload.deviceId === state.deviceId) return;
  if (payload.targetDeviceId && payload.targetDeviceId !== state.deviceId) return;
  state.latestFile = payload.transfer;
  $('#mobileFileName').textContent = payload.transfer.file_name || payload.transfer.fileName;
  state.latestFileSender=payload.deviceName||'선택한 기기';
  document.body.classList.add('has-received-file');
  renderFileLifetime();
  $('#fileCard').classList.remove('hidden');
  $('#receiverTitle').textContent = '새 파일 도착';
}

function renderFileLifetime() {
  const file=state.latestFile;if(!file)return;
  const lifetime=fileLifetime(file);
  $('#mobileFileMeta').textContent=`${formatBytes(Number(file.size_bytes||file.sizeBytes))} · ${state.latestFileSender||'선택한 기기'} · ${lifetime.label}`;
  $('#fileCard').disabled=lifetime.expired;$('#mobileFileAction').textContent=lifetime.expired?'보관 기간 만료':'다운로드';
  if(lifetime.expired)document.body.classList.remove('has-received-file');
}
setInterval(renderFileLifetime,60000);

async function openChannel(session) {
  const generation = ++channelGeneration;
  clearTimeout(reconnectTimer);
  const previous = state.channel;
  state.channel = null;
  state.peers = [];
  devicePicker.stop();
  if (previous) await supabase.removeChannel(previous);
  await supabase.realtime.setAuth(session.access_token);
  if (generation !== channelGeneration || !state.session) return;
  if (!state.friend) await devicePicker.start();
  if (generation !== channelGeneration || !state.session) return;
  const friend = state.friend;
  const channel = supabase.channel(friend ? `friend:${friend.id}` : `account:${session.user.id}`, {
    config: { private: true, broadcast: { self: false }, presence: { key: state.deviceId } },
  });
  state.channel = channel;
  channel
    .on('broadcast', { event: 'device-pair-changed' }, ({payload}) => { if (!friend && state.channel === channel && (!Array.isArray(payload?.deviceIds) || payload.deviceIds.includes(state.deviceId))) void devicePicker.changed(); })
    .on('broadcast', { event: 'clipboard' }, ({ payload }) => { if (state.channel === channel) receiveClipboard(payload); })
    .on('broadcast', { event: 'file-ready' }, ({ payload }) => { if (state.channel === channel) receiveFile(payload); })
    .on('presence', { event: 'sync' }, updatePeers)
    .subscribe(async (status, error) => {
      if (generation !== channelGeneration) return;
      if (status === 'SUBSCRIBED') {
        await channel.track({
          deviceId: state.deviceId,
          deviceName: isMobileDevice(navigator) ? (mobilePlatform() === 'ios' ? 'iPhone' : '휴대폰') : (mobilePlatform() === 'darwin' ? 'Mac · 브라우저' : 'PC · 브라우저'),
          model: isMobileDevice(navigator) ? (mobilePlatform() === 'ios' ? 'iPhone' : 'Android') : '브라우저',
          platform: mobilePlatform(),
          type: isMobileDevice(navigator) ? 'mobile' : 'desktop',
          canReceive: true,
          canSend: false,
          onlineAt: new Date().toISOString(),
        });
        setPill('수신 준비됨', true);
        $('#receiverTitle').textContent = '클립보드 기다리는 중';
        updatePeers();
        if (friend) {
          const { data: transfers } = await supabase.rpc('get_friend_files', {
            p_connection_id: friend.id, p_device_id: state.deviceId,
          });
          if (generation === channelGeneration && transfers?.[0]) receiveFile({ transfer: transfers[0], deviceId: friend.peer_device_id });
          return;
        }
      } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        setPill('연결 실패');
        $('#peerStatus').textContent = error?.message || '잠시 후 다시 열어주세요.';
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          if (state.session) openChannel(state.session).catch(() => setPill('연결 실패'));
        }, 3000);
      }
    });
}

async function showSignedIn(session) {
  if (!await legalConsent.ensure(session)) {
    await supabase.auth.signOut();
    return;
  }
  state.session = session;
  $('#loginView').classList.add('hidden');
  $('#receiverView').classList.remove('hidden');
  $('#accountEmail').textContent = session.user.email || '';
  setPill('연결 중');
  await accountMenu.start(session);
  await friendUI.start(session);
  if (!state.channel) await openChannel(session);
}

$('#loginButton').addEventListener('click', async () => {
  if (!await legalConsent.request()) return;
  $('#loginButton').disabled = true;
  $('#loginMessage').textContent = 'Google 로그인으로 이동하는 중…';
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: new URL('./', location.href).href },
  });
  if (error) {
    $('#loginMessage').textContent = `로그인을 시작하지 못했어요: ${error.message}`;
    $('#loginButton').disabled = false;
  }
});

$('#copyCard').addEventListener('click', () => copyLatest(false));
$('#fileCard').addEventListener('click', async () => {
  if (!state.latestFile || !state.session || fileLifetime(state.latestFile).expired) return;
  $('#mobileFileAction').textContent = '준비 중…';
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session) throw new Error('로그인이 필요합니다.');
    const response = await fetch('/api/files', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${data.session.access_token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'download', transferId: state.latestFile.id }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json();
    if (!response.ok || !result.url) throw new Error(result.error || 'download_failed');
    location.href = result.url;
    $('#mobileFileAction').textContent = '다운로드 열림';
  } catch {
    $('#mobileFileAction').textContent = '다시 시도';
  }
});
$('#logoutButton').addEventListener('click', async () => {
  try { await friendUI.disconnect(); } catch { return; }
  state.session = null;
  ++channelGeneration;
  clearTimeout(reconnectTimer);
  await devicePicker.release().catch(() => {});
  devicePicker.stop();
  if (state.channel) await supabase.removeChannel(state.channel);
  await supabase.auth.signOut();
  location.reload();
});

async function initialize() {
  if (desktopInvite) return;
  if (enrollmentPage) {
    document.title = '테스터 등록 · Clipbridge';
    document.querySelector('#loginView .kicker').textContent = 'Clipbridge Pro · 테스터 초대';
    document.querySelector('#loginView h1').textContent = '테스터로 참여하기';
    document.querySelector('#loginView > div > p:last-child').textContent = '초대받은 계정으로 로그인하세요. 등록된 Pro 권한은 PC 앱에서도 사용할 수 있습니다.';
  }
  state.deviceId = getDeviceId();
  legalConsent = setupLegalConsent({ client: supabase });
  accountMenu = setupAccountMenu({ client: supabase });
  devicePicker = setupDeviceSelection({ client:supabase, deviceId:state.deviceId, deviceType:isMobileDevice(navigator)?'mobile':'desktop',
    onStatus:renderPeerStatus,
    onChange:peer=>{
      document.body.classList.remove('has-received-file');
      state.latest=null;state.latestFile=null;$('#copyCard').disabled=true;$('#copyCard').classList.add('empty');$('#fileCard').classList.add('hidden');
      $('#receivedText').textContent='선택한 기기에서 복사한 내용이 여기에 도착합니다.';
      renderPeerStatus();if(peer)recoverSelectedFile(peer).catch(()=>{});
    },
    onChanged:async deviceIds=>{await state.channel?.send({type:'broadcast',event:'device-pair-changed',payload:{deviceIds}}).catch(()=>{});},
  });
  friendUI = setupFriendConnection({
    client: supabase, deviceId: state.deviceId,
    onConnectionChange: async (connection) => {
      state.friend = connection;
      state.latest = null;
      state.latestFile = null;
      $('#copyCard').disabled = true;
      $('#copyCard').classList.add('empty');
      $('#receivedText').textContent = '연결한 기기에서 텍스트를 복사하면 여기에 도착합니다.';
      $('#fileCard').classList.add('hidden');
      if (connection) await devicePicker.release().catch(() => {});
      if (state.session) await openChannel(state.session);
    },
  });
  setupEmailLogin({ beforeLogin: () => legalConsent.request(), client: supabase, onSession: showSignedIn, showMessage: (text, isError = false) => {
    $('#loginMessage').textContent = text;
    $('#loginMessage').classList.toggle('is-error', isError);
  } });
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'TOKEN_REFRESHED' && session) {
      state.session = session;
      setTimeout(() => supabase.realtime.setAuth(session.access_token).catch(() => {}), 0);
    }
    if (event === 'SIGNED_OUT') {
      sessionStorage.removeItem('clipbridge-enrollment-page');
      legalConsent.reset();
      devicePicker.stop();
      accountMenu.stop();
      friendUI.stop();
      state.friend = null;
      state.session = null;
      ++channelGeneration;
      clearTimeout(reconnectTimer);
      if (state.channel) supabase.removeChannel(state.channel).catch(() => {});
      state.channel = null;
      state.latest = null;
      state.latestFile = null;
      $('#receiverView').classList.add('hidden');
      $('#loginView').classList.remove('hidden');
    }
  });
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session) await showSignedIn(data.session);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.session) openChannel(state.session).catch(() => setPill('연결 실패'));
});

initialize().catch((error) => {
  $('#loginMessage').textContent = `Clipbridge를 시작하지 못했어요: ${error.message}`;
});
