import { openDialog, closeDialog } from './ui-motion.js';
import { LEGAL_VERSION, LEGAL_DOCUMENTS } from './legal-content.js';

const CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path class="icon-check-tick" d="m5 12 4 4L19 6"/><path class="icon-check-mixed" d="M5 12h14"/></svg>';
const VIEW_ICON = '<svg class="legal-view-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 17 17 7M7 7h10v10"/></svg>';

const PENDING = 'clipbridge-legal-consent';

export function setupLegalConsent({ client, root = document, storage = sessionStorage }) {
  const dialog = root.createElement('dialog');
  dialog.className = 'legal-dialog';
  dialog.setAttribute('aria-labelledby', 'legalTitle');
  dialog.innerHTML = `<div class="legal-sheet"><header class="legal-heading"><h2 id="legalTitle">이용약관 동의</h2><p>계속하려면 필수 항목에 동의해 주세요.</p></header><div id="legalAgreement"><p class="legal-summary">이메일과 계정·기기 정보를 로그인과 연결에 사용합니다. 텍스트는 실시간으로 전달되며, 전송한 파일은 최대 24시간 다운로드할 수 있습니다.</p><label class="legal-check"><input id="legalAll" type="checkbox"><span class="legal-check-icon" aria-hidden="true">${CHECK_ICON}</span><strong>전체 동의</strong></label><div class="legal-check-row"><label class="legal-check"><input id="legalTerms" type="checkbox"><span class="legal-check-icon" aria-hidden="true">${CHECK_ICON}</span><span>서비스 이용약관 동의 <small>필수</small></span></label><button type="button" data-legal="terms" aria-label="서비스 이용약관 전문 보기">보기 ${VIEW_ICON}</button></div><div class="legal-check-row"><label class="legal-check"><input id="legalPrivacy" type="checkbox"><span class="legal-check-icon" aria-hidden="true">${CHECK_ICON}</span><span>개인정보 수집·이용 동의 <small>필수</small></span></label><button type="button" data-legal="privacy" aria-label="개인정보처리방침 전문 보기">보기 ${VIEW_ICON}</button></div><p class="legal-footnote">만 14세 이상만 이용할 수 있습니다. 동의 내역은 계정에 보관되며, 문의·철회는 snari7913@gmail.com으로 요청할 수 있어요.</p></div><article id="legalDocument" class="legal-document hidden" tabindex="0"></article><footer class="legal-actions"><button id="legalCancel" type="button">취소</button><button id="legalContinue" type="button" disabled>동의하고 계속</button><button id="legalBack" class="hidden" type="button">돌아가기</button></footer></div>`;
  root.body.append(dialog);
  const $ = id => dialog.querySelector('#' + id);
  let finish;
  let prompting;
  let acceptedUser;
  let inFlight;
  let documentOnly = false;
  function updateChecks() {
    const all = $('legalTerms').checked && $('legalPrivacy').checked;
    $('legalAll').checked = all;
    $('legalAll').indeterminate = !all && ($('legalTerms').checked || $('legalPrivacy').checked);
    $('legalContinue').disabled = !all;
  }
  $('legalAll').addEventListener('change', () => {
    $('legalTerms').checked = $('legalPrivacy').checked = $('legalAll').checked;
    updateChecks();
  });
  for (const id of ['legalTerms', 'legalPrivacy']) $(id).addEventListener('change', updateChecks);
  function agreementView() {
    $('legalTitle').textContent = '이용약관 동의';
    $('legalAgreement').classList.remove('hidden');
    $('legalDocument').classList.add('hidden');
    $('legalBack').classList.add('hidden');
    $('legalContinue').classList.remove('hidden');
    $('legalCancel').classList.remove('hidden');
  }
  function showDocument(name) {
    $('legalTitle').textContent = name === 'terms' ? '서비스 이용약관' : '개인정보처리방침';
    $('legalDocument').innerHTML = LEGAL_DOCUMENTS[name];
    $('legalAgreement').classList.add('hidden');
    $('legalDocument').classList.remove('hidden');
    $('legalContinue').classList.add('hidden');
    $('legalCancel').classList.add('hidden');
    $('legalBack').classList.remove('hidden');
    $('legalBack').textContent = documentOnly ? '닫기' : '동의 화면으로';
    $('legalDocument').scrollTop = 0;
    $('legalDocument').focus();
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-legal]');
    if (!button) return;
    const name = button.dataset.legal;
    if (!LEGAL_DOCUMENTS[name]) return;
    if (!dialog.open) { documentOnly = true; openDialog(dialog); }
    showDocument(name);
  });
  $('legalBack').addEventListener('click', () => {
    if (documentOnly) closeDialog(dialog);
    else { agreementView(); $('legalContinue').focus(); }
  });
  $('legalCancel').addEventListener('click', () => closeDialog(dialog));
  $('legalContinue').addEventListener('click', () => {
    if (!$('legalTerms').checked || !$('legalPrivacy').checked) return;
    storage.setItem(PENDING, LEGAL_VERSION);
    finish?.(true);
    finish = null;
    closeDialog(dialog);
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(dialog); });
  dialog.addEventListener('close', () => { finish?.(false); finish = null; });
  async function request() {
    if (storage.getItem(PENDING) === LEGAL_VERSION) return true;
    if (prompting) return prompting;
    documentOnly = false;
    agreementView();
    $('legalTerms').checked = $('legalPrivacy').checked = false;
    updateChecks();
    prompting = new Promise(resolve => { finish = resolve; });
    openDialog(dialog);
    try { return await prompting; } finally { prompting = null; }
  }
  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(12_000));
    if (error) throw new Error('약관 동의 내역을 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
    return data;
  }
  return {
    request,
    async ensure(session) {
      if (acceptedUser === session.user.id) return true;
      if (inFlight) return inFlight;
      inFlight = (async () => {
        const existing = await rpc('has_legal_consent');
        if (!existing) {
          if (!await request()) return false;
          await rpc('accept_legal_consent', { p_version: LEGAL_VERSION });
        }
        acceptedUser = session.user.id;
        storage.removeItem(PENDING);
        return true;
      })();
      try { return await inFlight; } finally { inFlight = null; }
    },
    reset() { acceptedUser = null; storage.removeItem(PENDING); },
  };
}
