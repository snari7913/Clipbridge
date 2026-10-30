export function authErrorMessage(error) {
  if (['over_email_send_rate_limit', 'over_request_rate_limit'].includes(error?.code) || error?.status === 429) return '요청이 많아요. 잠시 후 다시 시도하세요.';
  if (error?.code === 'email_provider_disabled') return '이메일 로그인이 아직 준비되지 않았어요. Google로 로그인해주세요.';
  if (['otp_expired', 'otp_disabled'].includes(error?.code)) return '인증코드가 만료됐거나 올바르지 않아요. 확인하거나 새 코드를 받아주세요.';
  if (error?.code === 'email_address_not_authorized') return '현재 이 주소로 인증 메일을 보낼 수 없어요. Google 로그인을 이용해주세요.';
  if (error?.code === 'signup_disabled') return '새 계정 가입이 아직 열리지 않았어요. 기존 계정으로 로그인해주세요.';
  return error?.message || '연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도하세요.';
}

// Both clients use the same code flow so a desktop login never depends on
// the mail app opening the correct browser or handling a custom URL scheme.
export function setupEmailLogin({ client, onSession, showMessage, beforeLogin = async () => true, root = document }) {
  const form = root.querySelector('#emailLoginForm');
  const email = root.querySelector('#loginEmail');
  const code = root.querySelector('#loginCode');
  const codeField = root.querySelector('#codeField');
  const submit = root.querySelector('#emailLoginButton');
  const resend = root.querySelector('#resendCodeButton');
  const change = root.querySelector('#changeEmailButton');
  const actions = root.querySelector('#emailCodeActions');
  let sentTo = '';
  let busy = false;
  let resendAfter = 0;
  let timer;

  function updateCooldown() {
    const seconds = Math.max(0, Math.ceil((resendAfter - Date.now()) / 1000));
    resend.disabled = busy || seconds > 0;
    resend.textContent = seconds ? `${seconds}초 후 다시 보내기` : '코드 다시 보내기';
    if (!seconds) clearInterval(timer);
  }

  function setBusy(value) {
    busy = value;
    submit.disabled = value;
    change.disabled = value;
    submit.textContent = value ? (sentTo ? '확인하는 중…' : '보내는 중…') : (sentTo ? '로그인' : '인증코드 받기');
    updateCooldown();
  }

  async function sendCode() {
    if (!await beforeLogin()) return;
    const address = email.value.trim();
    const { error } = await client.auth.signInWithOtp({ email: address, options: { shouldCreateUser: true } });
    if (error) throw error;
    sentTo = address;
    email.readOnly = true;
    code.required = true;
    codeField.classList.remove('hidden');
    actions.classList.remove('hidden');
    code.value = '';
    resendAfter = Date.now() + 60_000;
    clearInterval(timer);
    timer = setInterval(updateCooldown, 1000);
    code.focus();
    showMessage('메일로 보낸 인증코드를 입력하세요. 메일이 없으면 스팸함도 확인해주세요.');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !form.reportValidity()) return;
    setBusy(true);
    try {
      if (!sentTo) await sendCode();
      else {
        const token = code.value.replace(/\s/g, '');
        if (!/^\d{6,10}$/.test(token)) throw new Error('메일에 표시된 숫자 인증코드를 입력하세요.');
        const { data, error } = await client.auth.verifyOtp({ email: sentTo, token, type: 'email' });
        if (error) throw error;
        if (!data.session) throw new Error('로그인을 완료하지 못했어요. 새 코드를 받아주세요.');
        clearInterval(timer);
        code.value = '';
        showMessage('로그인했어요. 기기를 연결하는 중…');
        await onSession(data.session);
      }
    } catch (error) { showMessage(authErrorMessage(error), true); }
    finally { setBusy(false); }
  });

  resend.addEventListener('click', async () => {
    if (busy || Date.now() < resendAfter) return;
    setBusy(true);
    try { await sendCode(); }
    catch (error) { showMessage(authErrorMessage(error), true); }
    finally { setBusy(false); }
  });

  function reset() {
    if (busy) return;
    sentTo = '';
    email.readOnly = false;
    code.value = '';
    code.required = false;
    codeField.classList.add('hidden');
    actions.classList.add('hidden');
    clearInterval(timer);
    setBusy(false);
    showMessage('다른 기기에서도 같은 이메일로 로그인하세요.');
    email.focus();
  }
  change.addEventListener('click', reset);
  return reset;
}
