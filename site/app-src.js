import { createClient } from '../node_modules/@supabase/supabase-js/dist/module/index.js';

const SUPABASE_URL = 'https://mlhnaizofrknrydaxpuo.supabase.co';
const SUPABASE_KEY = 'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K';
const $ = (selector) => document.querySelector(selector);
const state = { session: null, channel: null, deviceId: null, latest: null, latestFile: null, seenIds: new Set() };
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
  return ios ? 'ios' : /Android/i.test(navigator.userAgent) ? 'android' : 'mobile';
}

function setPill(text, online = false) {
  $('#connectionPill').textContent = text;
  $('#connectionPill').className = `connection-pill ${online ? 'online' : ''}`;
}

function updatePeers() {
  const peers = state.channel ? Object.values(state.channel.presenceState()).flat() : [];
  const computers = new Set(peers.filter((peer) => peer.type === 'desktop').map((peer) => peer.deviceId));
  $('#peerStatus').textContent = computers.size ? `컴퓨터 ${computers.size}대와 연결되어 있어요.` : '연결된 컴퓨터를 기다리고 있어요.';
}

async function copyLatest(automatic = false) {
  if (!state.latest) return false;
  try {
    await navigator.clipboard.writeText(state.latest.text);
    $('#copyAction').textContent = automatic ? '클립보드에 바로 복사됐어요' : '복사됐어요';
    $('#receiverTitle').textContent = '클립보드 복사 완료';
    return true;
  } catch {
    $('#copyAction').textContent = '이 카드를 누르면 복사돼요';
    $('#receiverTitle').textContent = '새 클립보드 도착';
    return false;
  }
}

async function receiveClipboard(payload) {
  if (!payload?.id || payload.deviceId === state.deviceId || state.seenIds.has(payload.id)) return;
  if (payload.targetDeviceId && payload.targetDeviceId !== state.deviceId) return;
  state.seenIds.add(payload.id);
  state.latest = payload;
  $('#receivedText').textContent = payload.text;
  $('#copyCard').disabled = false;
  $('#copyCard').classList.remove('empty');
  $('#copyAction').textContent = '클립보드로 옮기는 중…';
  await copyLatest(true);
  await state.channel.send({
    type: 'broadcast', event: 'clipboard-ack',
    payload: { id: payload.id, deviceId: state.deviceId, targetDeviceId: payload.deviceId },
  });
}

function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function receiveFile(payload) {
  if (!payload?.transfer?.id || payload.deviceId === state.deviceId) return;
  if (payload.targetDeviceId && payload.targetDeviceId !== state.deviceId) return;
  state.latestFile = payload.transfer;
  $('#mobileFileName').textContent = payload.transfer.file_name || payload.transfer.fileName;
  $('#mobileFileMeta').textContent = `${formatBytes(Number(payload.transfer.size_bytes || payload.transfer.sizeBytes))} · 24시간 보관`;
  $('#fileCard').classList.remove('hidden');
  $('#receiverTitle').textContent = '새 파일 도착';
}

async function openChannel(session) {
  if (state.channel) await supabase.removeChannel(state.channel);
  await supabase.realtime.setAuth(session.access_token);
  state.channel = supabase.channel(`account:${session.user.id}`, {
    config: { private: true, broadcast: { self: false }, presence: { key: state.deviceId } },
  });
  state.channel
    .on('broadcast', { event: 'clipboard' }, ({ payload }) => receiveClipboard(payload))
    .on('broadcast', { event: 'file-ready' }, ({ payload }) => receiveFile(payload))
    .on('presence', { event: 'sync' }, updatePeers)
    .subscribe(async (status, error) => {
      if (status === 'SUBSCRIBED') {
        await state.channel.track({
          deviceId: state.deviceId,
          deviceName: mobilePlatform() === 'ios' ? 'iPhone' : '휴대폰',
          model: mobilePlatform() === 'ios' ? 'iPhone' : 'Android',
          platform: mobilePlatform(),
          type: 'mobile',
          canReceive: true,
          canSend: false,
          onlineAt: new Date().toISOString(),
        });
        setPill('수신 준비됨', true);
        $('#receiverTitle').textContent = '클립보드 기다리는 중';
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setPill('연결 실패');
        $('#peerStatus').textContent = error?.message || '잠시 후 다시 열어주세요.';
      }
    });
}

async function showSignedIn(session) {
  state.session = session;
  $('#loginView').classList.add('hidden');
  $('#receiverView').classList.remove('hidden');
  $('#accountEmail').textContent = session.user.email || '';
  setPill('연결 중');
  await openChannel(session);
}

$('#loginButton').addEventListener('click', async () => {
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
  if (!state.latestFile || !state.session) return;
  $('#mobileFileAction').textContent = '준비 중…';
  try {
    const response = await fetch('/api/files', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${state.session.access_token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ action: 'download', transferId: state.latestFile.id }),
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
  if (state.channel) await supabase.removeChannel(state.channel);
  await supabase.auth.signOut();
  location.reload();
});

async function initialize() {
  state.deviceId = getDeviceId();
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (data.session) await showSignedIn(data.session);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}

initialize().catch((error) => {
  $('#loginMessage').textContent = `Clipbridge를 시작하지 못했어요: ${error.message}`;
});
