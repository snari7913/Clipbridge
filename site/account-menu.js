import { testerInviteUrl, normalizeTesterToken } from './tester-invite.js';
export { testerInviteUrl };

const INVITE_STORAGE = 'clipbridge-tester-invite';

export function setupAccountMenu({ client, root = document, storage = sessionStorage, page = window }) {
  const $ = id => root.querySelector(`#${id}`);
  let session;
  let generation = 0;
  let busy = false;
  const fragment = new URLSearchParams(page.location.hash.slice(1));
  const token = fragment.get('tester');
  if (token && /^[0-9a-f]{64}$/i.test(token)) {
    storage.setItem(INVITE_STORAGE, token.toLowerCase());
    fragment.delete('tester');
    page.history.replaceState(null, '', page.location.pathname + page.location.search + (fragment.size ? '#' + fragment : ''));
  }
  if (storage.getItem(INVITE_STORAGE)) {
    $('testerNotice').classList.remove('hidden');
    $('testerNotice').textContent = '테스터 초대 링크입니다. 로그인하면 Pro 등록이 완료됩니다.';
  }

  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(12_000));
    if (error) throw error;
    return data;
  }
  function render(access) {
    $('issueTesterLink').classList.toggle('hidden', access.developer !== true);
    $('accountRole').textContent = access.developer === true ? '개발자' : access.pro === true ? 'Pro 사용 중' : '무료 계정';
    const pro = access.pro === true;
    $('sendFileButton')?.classList.toggle('hidden', !pro);
    if ($('proTitle')) $('proTitle').textContent = pro ? '최대 2GB 파일 보내기' : '파일 보내기는 Pro 전용이에요';
    $('proStatus').textContent = pro ? '최대 2GB 파일을 선택한 기기로 보낼 수 있어요.' : '테스터 초대로 Pro를 등록하면 파일을 보낼 수 있어요.';
    $('proPanel')?.classList.toggle('is-locked',!pro);
    $('proInfoButton')?.classList.toggle('hidden',pro);
  }
  async function refresh() {
    if (!session) return;
    const current = generation;
    try {
      const access = await rpc('get_account_access');
      if (current !== generation) return null;
      render(access);
      return access;
    } catch {
      if (current === generation) {
        render({ developer: false, pro: false });
        $('proStatus').textContent = '권한을 확인하지 못했어요. 계정 메뉴를 다시 열어 확인해 주세요.';
        $('accountMenuMessage').textContent = '계정 상태를 확인하지 못했어요. 다시 열어주세요.';
      }
      return null;
    }
  }
  $('closeAccountMenu')?.addEventListener('click', () => { $('accountMenu').open = false; $('accountMenu').querySelector?.('summary')?.focus(); });
  $('accountMenu').addEventListener('toggle', () => { if ($('accountMenu').open) refresh(); });
  root.addEventListener('keydown', event => { if(event.key==='Escape' && $('accountMenu').open && !event.target?.closest?.('dialog')){ $('accountMenu').open=false; $('accountMenu').querySelector?.('summary')?.focus(); } });
  root.addEventListener('click', event => { if (!$('accountMenu').contains(event.target)) $('accountMenu').open = false; });
  $('issueTesterLink').addEventListener('click', async () => {
    if (busy || !session) return;
    busy = true;
    const current = generation;
    $('issueTesterLink').disabled = true;
    $('accountMenuMessage').textContent = '링크 발급 중…';
    try {
      const data = await rpc('create_tester_invite');
      if (current !== generation) return;
      $('testerInviteUrl').value = testerInviteUrl(data.token);
      $('testerInviteResult').classList.remove('hidden');
      $('accountMenuMessage').textContent = '한 명이 사용할 수 있는 링크입니다. 7일 안에 등록해 주세요.';
    } catch { if (current === generation) $('accountMenuMessage').textContent = '링크를 발급하지 못했어요. 개발자 계정과 연결을 확인하세요.'; }
    finally { busy = false; $('issueTesterLink').disabled = false; }
  });
  $('copyTesterLink').addEventListener('click', async () => {
    try { await page.navigator.clipboard.writeText($('testerInviteUrl').value); $('accountMenuMessage').textContent = '테스터 링크를 복사했어요.'; }
    catch { $('testerInviteUrl').focus(); $('testerInviteUrl').select(); $('accountMenuMessage').textContent = '링크를 직접 복사해 주세요.'; }
  });

  return {
    async acceptInvite(value) {
      const token = normalizeTesterToken(value);
      if (!token) throw new Error('invalid_invite');
      storage.setItem(INVITE_STORAGE, token);
      $('testerNotice').classList.remove('hidden');
      $('testerNotice').textContent = '테스터 초대 링크입니다. 로그인하면 Pro 등록이 완료됩니다.';
      if (session) await this.start(session);
    },
    async canSendFiles() { return (await refresh())?.pro === true; },
    async start(value) {
      session = value;
      const current = ++generation;
      render({ developer: false, pro: false });
      $('accountMenu').classList.remove('hidden');
      $('menuAccountEmail').textContent = value.user.email || '내 계정';
      $('accountRole').textContent = '계정 확인 중';
      $('accountMenuMessage').textContent = '';
      $('testerInviteUrl').value = '';
      $('testerInviteResult').classList.add('hidden');
      $('issueTesterLink').classList.add('hidden');
      const pending = storage.getItem(INVITE_STORAGE);
      if (pending) {
        $('testerNotice').classList.remove('hidden');
        $('testerNotice').textContent = 'Pro 등록 중…';
        try {
          const existing = await rpc('get_account_access');
          if (current !== generation) return;
          if (existing.pro === true) {
            storage.removeItem(INVITE_STORAGE);
            $('testerNotice').textContent = '이미 Pro를 사용 중인 계정입니다.';
            render(existing);
            return;
          }
          const access = await rpc('redeem_tester_invite', { p_token: pending });
          if (current !== generation) return;
          storage.removeItem(INVITE_STORAGE);
          $('testerNotice').textContent = access.pro ? 'Pro 등록 완료' : '이 초대의 Pro 권한이 해제되어 있어요.';
          render(access);
        } catch (error) {
          if (current !== generation) return;
          const message = error.message || String(error);
          const alreadyPro = /already_pro/.test(message);
          const invalid = /invite_(used|expired)|invalid_invite/.test(message);
          if (invalid || alreadyPro) storage.removeItem(INVITE_STORAGE);
          $('testerNotice').textContent = alreadyPro ? '이미 Pro를 사용 중인 계정입니다.' : invalid ? '만료되었거나 사용된 테스터 링크입니다. 새 링크를 요청해 주세요.' : 'Pro 등록을 완료하지 못했어요. 연결을 확인하고 다시 열어주세요.';
        }
      }
      await refresh();
    },
    stop() {
      ++generation; session = null;
      render({ developer: false, pro: false });
      $('accountMenu').open = false;
      $('accountMenu').classList.add('hidden');
      $('issueTesterLink').classList.add('hidden');
      $('testerInviteUrl').value = '';
      $('testerInviteResult').classList.add('hidden');
    },
  };
}
