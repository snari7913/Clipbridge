import { createClient } from '../node_modules/@supabase/supabase-js/dist/module/index.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { openUrl } from '@tauri-apps/plugin-opener';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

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
    } catch (nativeError) {
      try {
        await openUrl(url);
        return { ok: true };
      } catch (pluginError) {
        return { ok: false, error: String(nativeError || pluginError) };
      }
    }
  },
  onAuthCallback: (callback) => {
    getCurrent().then((urls) => urls?.forEach(callback)).catch(() => {});
    onOpenUrl((urls) => urls.forEach(callback)).catch(() => {});
  },
  setSync: (enabled) => invoke('set_sync', { enabled }),
  applyRemoteText: (text) => invoke('apply_remote_text', { text }),
  chooseAndUploadFile: (accessToken, senderDeviceId) => invoke('choose_and_upload_file', { accessToken, senderDeviceId }),
  downloadTransfer: (accessToken, transferId) => invoke('download_transfer', { accessToken, transferId }),
  logEvent: (event, details = {}) => invoke('log_event', { event, details }),
  onLocalClipboard: (callback) => listen('clipboard-local-change', (event) => callback(event.payload)),
  onFileProgress: (callback) => listen('file-upload-progress', (event) => callback(event.payload)),
};

const $ = (selector) => document.querySelector(selector);
const state = { supabase: null, session: null, channel: null, device: null, enabled: true, seenIds: new Set(), peers: [], pending: new Map(), reconnectTimer: null, update: null };

function formatBytes(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function showReceivedFile(transfer, senderName = '다른 기기') {
  state.latestFile = transfer;
  $('#receivedFileName').textContent = transfer.file_name || transfer.fileName;
  $('#receivedFileMeta').textContent = `${formatBytes(Number(transfer.size_bytes || transfer.sizeBytes))} · ${senderName}에서 보냄 · 24시간 보관`;
  $('#receivedFile').classList.remove('hidden');
}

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
  $('#authMessage').style.color = isError ? '#a33c2e' : '#08675d';
}

async function checkForUpdate() {
  try {
    const update = await check({ timeout: 15_000 });
    if (!update) return;
    state.update = update;
    $('#updateTitle').textContent = `Clipbridge ${update.version} 업데이트 가능`;
    $('#updateDetail').textContent = update.body || '새 버전을 바로 설치할 수 있어요.';
    $('#updateBanner').classList.remove('hidden');
    logEvent('update-available', { version: update.version });
  } catch (error) {
    logEvent('update-check-error', { message: error.message });
  }
}

$('#updateButton').addEventListener('click', async () => {
  if (!state.update) return;
  const button = $('#updateButton');
  button.disabled = true;
  let downloaded = 0;
  let total = 0;
  try {
    await state.update.downloadAndInstall((event) => {
      if (event.event === 'Started') total = event.data.contentLength || 0;
      if (event.event === 'Progress') downloaded += event.data.chunkLength;
      if (event.event === 'Finished') {
        button.textContent = '설치 완료 · 다시 시작 중';
      } else if (total > 0) {
        button.textContent = `업데이트 중 ${Math.min(100, Math.round((downloaded / total) * 100))}%`;
      } else {
        button.textContent = '업데이트 내려받는 중…';
      }
    });
    await relaunch();
  } catch (error) {
    button.disabled = false;
    button.textContent = '다시 시도';
    $('#updateDetail').textContent = `업데이트하지 못했어요: ${error.message}`;
    logEvent('update-install-error', { message: error.message });
  }
});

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
  const payload = {
    id, text, targetDeviceId: targetDeviceId || null,
    deviceId: state.device.id,
    deviceName: state.device.name,
    createdAt: new Date().toISOString(),
  };
  state.pending.set(id, { attempts: 0, acknowledged: false });

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const pending = state.pending.get(id);
    if (!pending || pending.acknowledged) break;
    pending.attempts = attempt;
    const status = await state.channel.send({ type: 'broadcast', event: 'clipboard', payload });
    logEvent('clipboard-sent', { id, attempt, status, targeted: Boolean(targetDeviceId) });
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
  clearTimeout(state.reconnectTimer);
  if (state.channel) await state.supabase.removeChannel(state.channel);
  await state.supabase.realtime.setAuth(session.access_token);
  const topic = `account:${session.user.id}`;
  state.channel = state.supabase.channel(topic, {
    config: { private: true, broadcast: { self: false }, presence: { key: state.device.id } },
  });

  state.channel
    .on('broadcast', { event: 'clipboard' }, async ({ payload }) => {
      if (!state.enabled || payload.deviceId === state.device.id) return;
      if (payload.targetDeviceId && payload.targetDeviceId !== state.device.id) return;
      if (state.seenIds.has(payload.id)) {
        await state.channel.send({
          type: 'broadcast', event: 'clipboard-ack',
          payload: { id: payload.id, deviceId: state.device.id, targetDeviceId: payload.deviceId },
        });
        return;
      }
      state.seenIds.add(payload.id);
      const result = await clipBridge.applyRemoteText(payload.text);
      if (result.ok) {
        $('#lastActivity').textContent = `${payload.deviceName}에서 텍스트를 받았습니다.`;
        logEvent('clipboard-received', { id: payload.id, from: payload.deviceId, length: payload.text.length });
        await state.channel.send({
          type: 'broadcast', event: 'clipboard-ack',
          payload: { id: payload.id, deviceId: state.device.id, targetDeviceId: payload.deviceId },
        });
      }
    })
    .on('broadcast', { event: 'clipboard-ack' }, ({ payload }) => {
      if (payload.targetDeviceId !== state.device.id) return;
      const pending = state.pending.get(payload.id);
      if (!pending) return;
      pending.acknowledged = true;
      $('#lastActivity').textContent = '다른 기기의 클립보드에 도착했습니다.';
      logEvent('clipboard-acknowledged', { id: payload.id, by: payload.deviceId });
    })
    .on('broadcast', { event: 'file-ready' }, ({ payload }) => {
      if (payload.deviceId === state.device.id) return;
      if (payload.targetDeviceId && payload.targetDeviceId !== state.device.id) return;
      showReceivedFile(payload.transfer, payload.deviceName);
      $('#lastActivity').textContent = `${payload.deviceName}에서 파일을 보냈습니다.`;
      logEvent('file-received', { id: payload.transfer.id, from: payload.deviceId });
    })
    .on('presence', { event: 'sync' }, () => {
      updatePresenceStatus();
    })
    .subscribe(async (status, error) => {
      if (status === 'SUBSCRIBED') {
        const trackStatus = await state.channel.track({
          deviceId: state.device.id,
          deviceName: state.device.name,
          model: state.device.model,
          platform: state.device.platform,
          type: 'desktop',
          canReceive: true,
          onlineAt: new Date().toISOString(),
        });
        logEvent('channel-subscribed', { topic, trackStatus });
        setBadge('연결 중…');
        $('#syncStatus').textContent = '다른 기기를 기다리는 중';
        $('#lastActivity').textContent = '클립보드 대기 중…';
        await clipBridge.setSync(state.enabled);
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setBadge('채널 연결 실패');
        $('#syncStatus').textContent = error?.message || '실시간 채널을 확인하세요';
        logEvent('channel-error', { status, message: error?.message || '' });
        state.reconnectTimer = setTimeout(() => {
          if (state.session) openAccountChannel(state.session).catch(() => {});
        }, 3000);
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
  const result = await clipBridge.openAuthBrowser(data.url);
  if (!result.ok) {
    showMessage(`브라우저를 열지 못했습니다: ${result.error || '기본 브라우저 설정을 확인하세요.'}`, true);
    $('#googleLoginButton').disabled = false;
  }
});

$('#syncToggle').addEventListener('change', async (event) => {
  state.enabled = event.target.checked;
  await clipBridge.setSync(state.enabled);
  if (state.enabled) updatePresenceStatus();
  else {
    setBadge('일시 정지');
    $('#syncStatus').textContent = '동기화 일시 정지';
    $('#lastActivity').textContent = '클립보드를 전송하지 않습니다.';
  }
});

$('#logoutButton').addEventListener('click', async () => {
  await clipBridge.setSync(false);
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
  try {
    const transfer = await clipBridge.chooseAndUploadFile(state.session.access_token, state.device.id);
    if (!transfer) {
      $('#fileTransferStatus').textContent = '파일 선택을 취소했습니다.';
      return;
    }
    await state.channel.send({
      type: 'broadcast',
      event: 'file-ready',
      payload: {
        transfer,
        deviceId: state.device.id,
        deviceName: state.device.name,
        createdAt: new Date().toISOString(),
      },
    });
    $('#fileTransferStatus').textContent = `${transfer.fileName} 전송 완료 · 24시간 동안 받을 수 있어요.`;
    $('#lastActivity').textContent = '파일 전송을 완료했습니다.';
    logEvent('file-uploaded', { id: transfer.id, size: transfer.sizeBytes });
  } catch (error) {
    $('#fileTransferStatus').textContent = error.message || String(error);
    logEvent('file-upload-error', { message: error.message || String(error) });
  } finally {
    button.disabled = false;
    button.textContent = '파일 보내기';
  }
});

$('#downloadFileButton').addEventListener('click', async () => {
  if (!state.latestFile || !state.session) return;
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
    setTimeout(() => { button.disabled = false; button.textContent = '다운로드'; }, 1500);
  }
});

clipBridge.onFileProgress(({ uploadedBytes, totalBytes }) => {
  const percent = Math.min(100, Math.round((uploadedBytes / totalBytes) * 100));
  $('#sendFileButton').textContent = `업로드 ${percent}%`;
  $('#fileTransferStatus').textContent = `${formatBytes(uploadedBytes)} / ${formatBytes(totalBytes)}`;
});

clipBridge.onLocalClipboard(async ({ text }) => {
  if (!state.enabled || !state.channel) return;
  const recipients = state.peers.filter((peer) => peer.canReceive !== false);
  if (recipients.length === 0) {
    // Presence may briefly be stale even while another client is subscribed.
    // Broadcast anyway so clipboard delivery never depends on the device list.
    await sendClipboard(text, null);
  } else if (recipients.length === 1) {
    await sendClipboard(text, recipients[0].deviceId);
  } else {
    chooseTarget(text, recipients);
  }
});

async function initialize() {
  clipBridge.onAuthCallback(handleAuthCallback);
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
  state.supabase.auth.onAuthStateChange((event, session) => {
    if (!session || !['SIGNED_IN', 'TOKEN_REFRESHED'].includes(event)) return;
    state.session = session;
    state.supabase.realtime.setAuth(session.access_token).then(() => {
      logEvent('realtime-token-updated', { event });
    }).catch((error) => logEvent('realtime-token-error', { message: error.message }));
  });
  const { data } = await state.supabase.auth.getSession();
  if (data.session) await showSignedIn(data.session);
  setTimeout(checkForUpdate, 1200);
}

initialize().catch((error) => showMessage(`앱을 시작하지 못했습니다: ${error.message}`, true));
