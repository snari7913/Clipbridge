import { openDialog, closeDialog } from './ui-motion.js';
import { testerInviteUrl } from './tester-invite.js';

export function setupTesterIssue({ client, root=document, page=window, isActive=()=>true }) {
  const $=id=>root.querySelector('#'+id);
  const dialog=$('testerIssueDialog');
  let busy=false, generation=0;
  const message=text=>{ $('testerIssueMessage').textContent=text; };
  $('testerIssueClose')?.addEventListener('click',()=>closeDialog(dialog));
  dialog?.addEventListener('close',()=>{++generation;busy=false;$('testerIssueSubmit').disabled=false;$('testerInviteUrl').value='';});
  dialog?.addEventListener('cancel',event=>{event.preventDefault();closeDialog(dialog);});
  $('testerIssueForm')?.addEventListener('submit',async event=>{
    event.preventDefault();if(busy||!isActive())return;
    const name=$('testerInviteName').value.trim();
    if(!name||[...name].length>40){message('별명이나 이름을 1~40자로 입력해 주세요.');return;}
    busy=true;const current=++generation;$('testerIssueSubmit').disabled=true;message('초대 링크를 만들고 있어요…');
    try {
      const {data,error}=await client.rpc('create_named_tester_invite',{p_invitee_name:name}).abortSignal(AbortSignal.timeout(12000));
      if(error||!data?.token)throw error||new Error('invalid_invite');
      if(current!==generation||!isActive())return;
      $('testerInviteUrl').value=testerInviteUrl(data.token,data.invite_id);
      $('testerIssuedTitle').textContent=`${name}님 테스터 코드는 이것이에요!`;
      dialog.setAttribute?.('aria-labelledby','testerIssuedTitle');$('testerIssueNameStep').classList.add('hidden');$('testerInviteResult').classList.remove('hidden');
      message('한 명이 사용할 수 있는 초대입니다. 7일 안에 PC에서 등록해 주세요.');
    } catch {if(current===generation&&isActive())message('초대를 만들지 못했어요. 연결을 확인하고 다시 시도해 주세요.');}
    finally{if(current===generation){busy=false;$('testerIssueSubmit').disabled=false;}}
  });
  $('copyTesterLink')?.addEventListener('click',async()=>{
    try{await page.navigator.clipboard.writeText($('testerInviteUrl').value);message('초대 링크를 복사했어요.');}
    catch{$('testerInviteUrl').focus();$('testerInviteUrl').select();message('링크를 직접 복사해 주세요.');}
  });
  return {
    open(){if(!isActive())return;++generation;busy=false;$('testerIssueSubmit').disabled=false;dialog.setAttribute?.('aria-labelledby','testerIssueTitle');$('testerIssueNameStep').classList.remove('hidden');$('testerInviteResult').classList.add('hidden');$('testerInviteName').value='';message('');openDialog(dialog);$('testerInviteName').focus?.();},
    stop(){++generation;busy=false;$('testerIssueSubmit').disabled=false;$('testerInviteUrl').value='';closeDialog(dialog,undefined,{immediate:true});}
  };
}
