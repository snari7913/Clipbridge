import { createClient } from '../node_modules/@supabase/supabase-js/dist/module/index.js';

const $ = (selector) => document.querySelector(selector);
const state = { supabase: null, session: null, channel: null, device: null, enabled: true, seenIds: new Set(), peers: [] };

function setBadge(text, online = false) {
  const badge = $('#connectionBadge');
  badge.textContent = text;
  badge.className = `badge ${online ? 'online' : 'offline'}`;
}

function showMessage(text, isError = false) {
  $('#authMessage').textContent = text;
  $('#authMessage').style.color = isError ? '#a33c2e' : '#08675d';
}

function updatePresenceStatus() {
  const presences = state.channel ? Object.values(state.channel.presenceState()).flat() : [];
  const unique = new Map();
  for (const peer of presences) {
    if (peer.deviceId && peer.deviceId !== state.device.id) unique.set(peer.deviceId, peer);
  }
  state.peers = [...unique.values()];
  const otherDevices = state.peers.length;
  if (otherDevices > 0) {
    setBadge('연결됨', true);
    $('#peerCount').textContent = `다른 기기 ${otherDevices}대 연결됨`;
    $('#syncStatus').textContent = '클립보드 연결됨';
    $('#lastActivity').textContent = '복사할 내용을 기다리는 중…';
  } else {
    setBadge('연결 중…');
    $('#peerCount').textContent = '다른 기기를 기다리는 중';
    $('#syncStatus').textContent = '다른 기기를 기다리는 중';
    $('#lastActivity').textContent = '클립보드 대기 중…';
  }
}

function platformLabel(peer) {
  if (peer.type === 'mobile') return peer.platform === 'ios' ? 'iPhone' : '모바일';
  if (peer.platform === 'darwin') return peer.model || 'Mac';
  if (peer.platform === 'win32') return peer.model || 'Windows PC';
  return peer.model || peer.platform || '기기';
}

async function sendClipboard(text, targetDeviceId) {
  const id = crypto.randomUUID();
  state.seenIds.add(id);
  const status = await state.channel.send({
    type: 'broadcast', event: 'clipboard',
    payload: {
      id, text, targetDeviceId,
      deviceId: state.device.id,
      deviceName: state.device.name,
      createdAt: new Date().toISOString(),
    },
  });
  $('#lastActivity').textContent = status === 'ok' ? '선택한 기기로 전송했습니다.' : '전송에 실패했습니다.';
}

function chooseTarget(text, peers) {
  const options = $('#targetOptions');
  options.replaceChildren();
  for (const peer of peers) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `target-device ${peer.type === 'mobile' ? 'mobile' : ''}`;

    const icon = document.createElement('span');
    icon.className = 'target-device-icon';
    icon.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = peer.deviceName || platformLabel(peer);
    const model = document.createElement('small');
    model.textContent = platformLabel(peer);
    const action = document.createElement('em');
    action.textContent = '이 기기로 보낼게요';
    button.append(icon, name, model, action);
    button.addEventListener('click', async () => {
      $('#targetDialog').close();
      await sendClipboard(text, peer.deviceId);
    });
    options.append(button);
  }
  if (!$('#targetDialog').open) $('#targetDialog').showModal();
}

async function openAccountChannel(session) {
  if (state.channel) await state.supabase.removeChannel(state.channel);
  await state.supabase.realtime.setAuth(session.access_token);
  const topic = `account:${session.user.id}`;
  state.channel = state.supabase.channel(topic, {
    config: { private: true, broadcast: { self: false }, presence: { key: state.device.id } },
  });

  state.channel
    .on('broadcast', { event: 'clipboard' }, async ({ payload }) => {
      if (!state.enabled || payload.deviceId === state.device.id || state.seenIds.has(payload.id)) return;
      if (payload.targetDeviceId && payload.targetDeviceId !== state.device.id) return;
      state.seenIds.add(payload.id);
      const result = await window.clipBridge.applyRemoteText(payload.text);
      if (result.ok) $('#lastActivity').textContent = `${payload.deviceName}에서 텍스트를 받았습니다.`;
    })
    .on('presence', { event: 'sync' }, () => {
      updatePresenceStatus();
    })
    .subscribe(async (status, error) => {
      if (status === 'SUBSCRIBED') {
        await state.channel.track({
          deviceId: state.device.id,
          deviceName: state.device.name,
          model: state.device.model,
          platform: state.device.platform,
          type: 'desktop',
          canReceive: true,
          onlineAt: new Date().toISOString(),
        });
        setBadge('연결 중…');
        $('#syncStatus').textContent = '다른 기기를 기다리는 중';
        $('#lastActivity').textContent = '클립보드 대기 중…';
        await window.clipBridge.setSync(state.enabled);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setBadge('채널 연결 실패');
        $('#syncStatus').textContent = error?.message || '실시간 채널을 확인하세요';
      }
    });
}

async function showSignedIn(session) {
  state.session = session;
  $('#setupView').classList.add('hidden');
  $('#syncView').classList.remove('hidden');
  $('#accountEmail').textContent = session.user.email;
  $('#deviceName').textContent = state.device.name;
  $('#devicePlatform').textContent = state.device.platform === 'darwin' ? 'macOS' : state.device.platform === 'win32' ? 'Windows' : state.device.platform;
  await openAccountChannel(session);
}

async function handleAuthCallback(callbackUrl) {
  try {
    showMessage('Google 로그인을 완료하는 중…');
    const url = new URL(callbackUrl);
    const code = url.searchParams.get('code');
    const authError = url.searchParams.get('error_description');
    if (authError) throw new Error(authError);
    if (!code) throw new Error('로그인 코드가 없습니다.');
    const { data, error } = await state.supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
    await showSignedIn(data.session);
  } catch (error) {
    showMessage(`로그인을 완료하지 못했습니다: ${error.message}`, true);
    $('#googleLoginButton').disabled = false;
  }
}

$('#googleLoginButton').addEventListener('click', async () => {
  $('#googleLoginButton').disabled = true;
  showMessage('브라우저에서 Google 로그인을 완료하세요.');
  const { data, error } = await state.supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: 'clipbridge://auth/callback', skipBrowserRedirect: true },
  });
  if (error || !data.url) {
    showMessage(error?.message || '로그인 주소를 만들지 못했습니다.', true);
    $('#googleLoginButton').disabled = false;
    return;
  }
  const result = await window.clipBridge.openAuthBrowser(data.url);
  if (!result.ok) {
    showMessage('브라우저를 열지 못했습니다.', true);
    $('#googleLoginButton').disabled = false;
  }
});

$('#syncToggle').addEventListener('change', async (event) => {
  state.enabled = event.target.checked;
  await window.clipBridge.setSync(state.enabled);
  if (state.enabled) updatePresenceStatus();
  else {
    setBadge('일시 정지');
    $('#syncStatus').textContent = '동기화 일시 정지';
    $('#lastActivity').textContent = '클립보드를 전송하지 않습니다.';
  }
});

$('#logoutButton').addEventListener('click', async () => {
  await window.clipBridge.setSync(false);
  if (state.channel) await state.supabase.removeChannel(state.channel);
  await state.supabase.auth.signOut();
  location.reload();
});

window.clipBridge.onLocalClipboard(async ({ text }) => {
  if (!state.enabled || !state.channel) return;
  const recipients = state.peers.filter((peer) => peer.canReceive !== false);
  if (recipients.length === 0) {
    $('#lastActivity').textContent = '받을 기기가 연결되어 있지 않습니다.';
  } else if (recipients.length === 1) {
    await sendClipboard(text, recipients[0].deviceId);
  } else {
    chooseTarget(text, recipients);
  }
});

async function initialize() {
  window.clipBridge.onAuthCallback(handleAuthCallback);
  state.device = await window.clipBridge.getDeviceInfo();
  const config = await window.clipBridge.getConfig();
  const configured = config.supabaseUrl.startsWith('https://') && config.supabasePublishableKey.length > 20;

  if (!configured) {
    $('#googleLoginButton').disabled = true;
    showMessage('개발자 설정이 아직 완료되지 않았습니다.', true);
    return;
  }

  state.supabase = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const { data } = await state.supabase.auth.getSession();
  if (data.session) await showSignedIn(data.session);
}

initialize().catch((error) => showMessage(`앱을 시작하지 못했습니다: ${error.message}`, true));
