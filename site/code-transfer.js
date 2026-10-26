const errors = {
 unauthorized: '로그인한 뒤 다시 시도하세요.',
 rate_limited: '요청이 많아요. 1분 뒤 다시 시도하세요.',
 invalid_text: '보낼 글을 입력하세요. 최대 64KB까지 보낼 수 있어요.',
 code_not_available: '코드를 확인하세요. 만료됐거나 다른 사람이 받은 코드일 수 있어요.',
 pro_required: '파일 보내기는 Pro 계정에서 사용할 수 있어요.',
 file_unavailable: '파일을 사용할 수 없어요. 보내는 사람에게 다시 요청하세요.',
};

export function setupCodeTransfer({ getClient, uploadFile, copyText, downloadFile }) {
 const button = document.querySelector('#codeTransferButton');
 const dialog = document.createElement('dialog');
 dialog.className = 'code-transfer-dialog';
 dialog.ariaLabel = '코드로 전송하기';
 dialog.innerHTML = `<form method="dialog" class="code-transfer-close"><button aria-label="닫기">닫기</button></form>
 <h2 id="codeTransferTitle">코드로 전송하기</h2><p>다른 계정으로 로그인한 친구와 주고받으세요.</p>
 <nav><button type="button" data-mode="send" aria-pressed="true">보내기</button><button type="button" data-mode="receive" aria-pressed="false">받기</button></nav>
 <section data-panel="send"><label>보낼 텍스트<textarea rows="4" maxlength="65536" placeholder="친구에게 보낼 글을 입력하세요"></textarea></label>
 <button type="button" data-action="create_text">텍스트 코드 만들기</button>
 <button type="button" data-action="create_file">파일 선택하고 코드 만들기 · Pro</button>
 <p class="code-transfer-note">코드는 10분 동안 유효해요. 텍스트는 전달을 위해 서버에 임시 보관돼요. 코드를 아는 사람이 받을 수 있으니 친구에게만 알려주세요.</p>
 <output></output><button type="button" data-action="copy_code" hidden>코드 복사</button><button type="button" data-action="cancel" hidden>코드 취소</button></section>
 <section data-panel="receive" hidden><label>친구가 알려준 코드<input autocomplete="off" spellcheck="false" maxlength="13" placeholder="ABC123-DEF456" /></label>
 <button type="button" data-action="claim">받기</button><pre hidden></pre><button type="button" data-action="copy_text" hidden>받은 텍스트 복사</button><button type="button" data-action="download" hidden>파일 다운로드</button></section>
 <p role="status" aria-live="polite"></p>`;
 document.body.append(dialog);
 const el = s => dialog.querySelector(s);
 el('[data-action="create_file"]').hidden = !uploadFile;
 let share, received, generation = 0, busy = false;
 const status = message => { el('[role="status"]').textContent = message; };
 async function rpc(action, values = {}) {
  const client = getClient();
  const { data: { session }, error } = await client.auth.getSession();
  if (error || !session) throw new Error(errors.unauthorized);
  const { data, error: rpcError } = await client.rpc('code_transfer_action', { p_action: action, ...values }).abortSignal(AbortSignal.timeout(15000));
  if (rpcError) throw new Error('서버에 연결하지 못했어요. 잠시 후 다시 시도하세요.');
  if (!data?.ok) throw new Error(errors[data?.error] || '전송하지 못했어요. 다시 시도하세요.');
  return data;
 }
 const reset = () => {
  generation++; share = null; received = null; busy = false;
  el('textarea').value = ''; el('input').value = ''; el('output').textContent = ''; el('pre').textContent = '';
  for (const action of ['copy_code','cancel','copy_text','download']) el(`[data-action="${action}"]`).hidden = true;
  el('pre').hidden = true; status('');
  dialog.querySelectorAll('button').forEach(b => { b.disabled = false; });
 };
 button.addEventListener('click', async () => {
  const { data } = await getClient().auth.getSession();
  if (!data.session) return;
  reset(); dialog.showModal();
 });
 dialog.addEventListener('close', reset);
 getClient().auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') { dialog.close(); reset(); } });
 dialog.addEventListener('click', async event => {
  const b = event.target.closest('button');
  if (!b) return;
  if (b.dataset.mode) {
   dialog.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== b.dataset.mode; });
   dialog.querySelectorAll('[data-mode]').forEach(tab => tab.setAttribute('aria-pressed', String(tab === b))); return;
  }
  const action = b.dataset.action;
  if (!action || busy) return;
  const current = generation;
  busy = true; b.disabled = true; status('처리 중…');
  try {
   if (action === 'copy_code') { await copyText(share.code); status('코드를 복사했어요. 친구에게 알려주세요.'); }
   else if (action === 'copy_text') { await copyText(received.text); status('복사했어요. 원하는 곳에 붙여넣으세요.'); }
   else if (action === 'download') { await downloadFile(received.shareId); status('파일 다운로드를 열었어요.'); }
   else if (action === 'cancel') { await rpc('cancel', { p_share_id: share.shareId }); if (current === generation) reset(); }
   else {
    let values = {};
    if (action === 'create_text') values.p_text = el('textarea').value;
    if (action === 'create_file') {
     status('파일을 업로드하고 있어요…');
     const file = await uploadFile();
     if (current !== generation) return;
     if (!file) { status('파일 선택을 취소했어요.'); return; }
     values.p_transfer_id = file.id;
    }
    if (action === 'claim') {
     values.p_code = el('input').value.trim(); received = null;
     el('pre').textContent = ''; el('pre').hidden = true;
     el('[data-action="copy_text"]').hidden = true; el('[data-action="download"]').hidden = true;
    }
    if (action.startsWith('create') && share) {
     await rpc('cancel', { p_share_id: share.shareId });
     if (current !== generation) return;
     share = null; el('output').textContent = '';
     el('[data-action="copy_code"]').hidden = true; el('[data-action="cancel"]').hidden = true;
    }
    const result = await rpc(action, values);
    if (current !== generation) return;
    if (action.startsWith('create')) {
     share = result; share.code = result.code.slice(0,6) + '-' + result.code.slice(6);
     el('output').textContent = share.code;
     el('[data-action="copy_code"]').hidden = false; el('[data-action="cancel"]').hidden = false;
     status(`코드가 준비됐어요. ${new Date(result.expiresAt).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}까지 받을 수 있어요.`);
    } else {
     received = result; el('pre').hidden = false;
     el('pre').textContent = result.file ? `${result.file.name} · ${(result.file.size / 1024 / 1024).toFixed(1)} MB` : result.text;
     el('[data-action="copy_text"]').hidden = !!result.file;
     el('[data-action="download"]').hidden = !result.file;
     status('받았어요. 아래 버튼으로 복사하거나 다운로드하세요.');
    }
   }
  } catch (error) { if (current === generation) status(error.message || (typeof error === 'string' ? error : '처리하지 못했어요. 다시 시도하세요.')); }
  finally { if (current === generation) { busy = false; b.disabled = false; } }
 });
 return { close: () => dialog.close() };
}
