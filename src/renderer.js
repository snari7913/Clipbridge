import { createClient } from '../node_modules/@supabase/supabase-js/dist/module/index.js';

const $ = (selector) => document.querySelector(selector);
const state = { supabase: null, session: null, channel: null, device: null, enabled: true, seenIds: new Set() };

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
  const count = state.channel ? Object.keys(state.channel.presenceState()).length : 0;
  const otherDevices = Math.max(0, count - 1);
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

async function openAccountChannel(session) {
  if (state.channel) await state.supabase.removeChannel(state.channel);
  const topic = `account:${session.user.id}`;
  state.channel = state.supabase.channel(topic, {
    config: { private: true, broadcast: { self: false }, presence: { key: state.device.id } },
  });

  state.channel
    .on('broadcast', { event: 'clipboard' }, async ({ payload }) => {
      if (!state.enabled || payload.deviceId === state.device.id || state.seenIds.has(payload.id)) return;
      state.seenIds.add(payload.id);
      const result = await window.clipBridge.applyRemoteText(payload.text);
      if (result.ok) $('#lastActivity').textContent = `${payload.deviceName}에서 텍스트를 받았습니다.`;
    })
    .on('presence', { event: 'sync' }, () => {
      updatePresenceStatus();
    })
    .subscribe(async (status, error) => {
      if (status === 'SUBSCRIBED') {
        await state.channel.track({ deviceName: state.device.name, platform: state.device.platform, onlineAt: new Date().toISOString() });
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
  const id = crypto.randomUUID();
  state.seenIds.add(id);
  const status = await state.channel.send({
    type: 'broadcast', event: 'clipboard',
    payload: { id, text, deviceId: state.device.id, deviceName: state.device.name, createdAt: new Date().toISOString() },
  });
  $('#lastActivity').textContent = status === 'ok' ? '방금 복사한 텍스트를 전송했습니다.' : '전송에 실패했습니다.';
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
