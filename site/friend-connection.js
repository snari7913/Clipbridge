export function normalizeFriendCode(value) {
  return String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
}

export function formatFriendCode(value) {
  return normalizeFriendCode(value).match(/.{1,4}/g)?.join('-') || '';
}

export function remainingCodeTime(expiresAt, now = Date.now()) {
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const messages = {
  invalid_code: '코드가 올바르지 않거나 만료·사용됐어요. 상대에게 새 코드를 요청하세요.',
  own_code: '내 코드는 사용할 수 없어요. 친구가 발급한 코드를 입력하세요.',
  already_connected: '현재 기기 연결을 해제한 뒤 다시 시도하세요.',
  rate_limited: '시도가 너무 많아요. 1분 뒤에 다시 시도하세요.',
};

// Shared by desktop and mobile. Membership and expiry are decided by Postgres;
// the countdown is presentation only and never authorizes a connection.
export function setupFriendConnection({ client, deviceId, root = document, onConnectionChange }) {
  const $ = (id) => root.querySelector(`#${id}`);
  let session = null;
  let connection = null;
  let code = '';
  let generation = 0;
  let pollTimer;
  let clockTimer;
  let busy = false;
  let refreshing = false;
  let peerConnected = false;
  let mode = 'create';
  let activeId = null;

  function message(text, error = false) {
    $('friendMessage').textContent = text;
    $('friendMessage').classList.toggle('is-error', error);
  }

  function setMode(value) { mode=value; render(); }
  for (const [id,value] of [['friendModeCreate','create'],['friendModeJoin','join']]) {
    $(id)?.addEventListener('click',()=>setMode(value));
    $(id)?.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const next=value==='create'?'join':'create';setMode(next);$(next==='create'?'friendModeCreate':'friendModeJoin')?.focus?.();}});
  }
  function render() {
    const summary = root.querySelector('#friendSummaryStatus');
    if (summary) summary.textContent = connection?.status === 'connected' ? (peerConnected ? '연결됨' : '연결 중…') : connection?.status === 'waiting' ? '코드 발급됨' : '임시 코드로 연결';
    const connected = connection?.status === 'connected';
    const waiting = connection?.status === 'waiting';
    const expired = waiting && Date.parse(connection.expires_at) <= Date.now();
    $('createFriendCode').disabled = busy || connected || !session;
    $('joinFriendButton').disabled = busy || connected || !session;
    $('friendCodeInput').disabled = busy || connected;
    $('friendTabs')?.classList.toggle('hidden',connected);
    $('friendCreatePane')?.classList.toggle('hidden',connected||mode!=='create');
    $('friendJoinPane')?.classList.toggle('hidden',connected||mode!=='join');
    for(const [id,value]of [['friendModeCreate','create'],['friendModeJoin','join']])if($(id)){ $(id).ariaSelected=String(mode===value);$(id).tabIndex=mode===value?0:-1; }
    $('friendDisconnect').textContent=connected?'연결 해제':'코드 취소';
    $('friendDisconnect').disabled = busy;
    $('friendDisconnect').classList.toggle('hidden', !connection);
    $('friendCodeDisplay').classList.toggle('hidden', !waiting || !code);
    $('friendCodeValue').textContent = formatFriendCode(code);
    $('friendCodeExpiry').textContent = expired ? '코드가 만료됐어요. 새 코드를 발급받으세요.'
      : `남은 시간 ${remainingCodeTime(connection?.expires_at)} · 한 번만 사용할 수 있어요`;
    $('copyFriendCode').disabled = busy || expired;
    $('createFriendCode').textContent = waiting ? '새 코드 발급' : '임시 코드 발급';
  }

  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(12_000));
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    return data;
  }

  async function apply(next) {
    const expired = connection?.status === 'waiting' && !next && Date.parse(connection.expires_at) <= Date.now();
    connection = next;
    const nextId = next?.status === 'connected' ? next.id : null;
    if (nextId !== activeId) {
      activeId = nextId;
      peerConnected = false;
      code = '';
      // Clear the previous recipient before opening the next private channel.
      await onConnectionChange(nextId ? next : null);
      message(nextId ? '기기 연결 중…' : '기기 연결이 해제됐어요. 내 계정 기기로 돌아갑니다.');
    }
    if (expired) {
      code = '';
      message('코드가 만료됐어요. 새 코드를 발급받으세요.');
    }
    if (next?.status === 'waiting' && !code) message('이 기기에서 발급한 코드가 있어요. 새 코드를 발급해 공유하세요.');
    render();
  }

  async function refresh() {
    if (!session || busy || refreshing) return;
    refreshing = true;
    const current = generation;
    try {
      const next = await rpc('get_friend_connection', { p_device_id: deviceId });
      if (current === generation) await apply(next);
    } catch {
      if (current === generation) message('기기 연결 상태를 확인하지 못했어요. 연결을 확인하고 다시 시도하세요.', true);
    } finally { refreshing = false; }
  }

  async function action(operation) {
    if (busy || !session) return;
    busy = true;
    const current = ++generation; // Discard any older polling response.
    render();
    try { await operation(current); }
    catch (error) {
      if (current === generation) message(messages[error.message] || '처리하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.', true);
    } finally { busy = false; render(); }
  }

  $('createFriendCode').addEventListener('click', () => action(async (current) => {
    const next = await rpc('create_friend_code', { p_device_id: deviceId });
    if (current !== generation) return;
    mode='create';
    await apply(next);
    code = next.code;
    message('이 코드를 상대에게 보내세요. 상대는 자기 계정으로 로그인해 입력하면 돼요.');
  }));

  $('friendJoinForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = normalizeFriendCode($('friendCodeInput').value);
    if (!/^[0-9A-F]{12}$/.test(value)) {
      message('상대가 보낸 12자리 영문·숫자 코드를 입력하세요.', true);
      return;
    }
    return action(async (current) => {
      const next = await rpc('claim_friend_code', { p_code: value, p_device_id: deviceId });
      if (current !== generation) return;
      $('friendCodeInput').value = '';
      await apply(next);
    });
  });

  $('copyFriendCode').addEventListener('click', async () => {
    if (!code || Date.parse(connection?.expires_at) <= Date.now()) return;
    try {
      await navigator.clipboard.writeText(formatFriendCode(code));
      message('코드를 복사했어요. 상대에게 보내주세요.');
    } catch { message('코드를 선택해 직접 복사해주세요.', true); }
  });

  $('friendDisconnect').addEventListener('click', () => action(async (current) => {
    await rpc('disconnect_friend', { p_connection_id: connection.id, p_device_id: deviceId });
    if (current === generation) { code = ''; await apply(null); message('기기 연결을 해제했어요.'); }
  }));

  return {
    async start(value) {
      session = value;
      const current = generation;
      clearInterval(pollTimer); clearInterval(clockTimer);
      render();
      await refresh();
      if (current !== generation || !session) return;
      pollTimer = setInterval(refresh, 2000);
      clockTimer = setInterval(render, 1000);
    },
    stop() {
      ++generation;
      session = null; connection = null; code = ''; activeId = null; peerConnected = false;
      clearInterval(pollTimer); clearInterval(clockTimer);
      render();
    },
    async disconnect() {
      // Explicit logout must revoke a waiting code or accepted connection too.
      if (connection) {
        try { await rpc('disconnect_friend', { p_connection_id: connection.id, p_device_id: deviceId }); }
        catch (error) { message('연결 해제를 완료하지 못했어요. 다시 시도하세요.', true); throw error; }
      }
      this.stop();
    },
    setPeerConnected(value) {
      if (!activeId) return;
      if (peerConnected !== value) {
        peerConnected = value;
        message(value ? '기기와 연결됐어요' : '친구가 다시 연결되기를 기다리고 있어요.');
        render();
      }
    },
  };
}
