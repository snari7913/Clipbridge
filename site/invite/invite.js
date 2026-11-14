import { readTesterToken, desktopTesterInviteUrl, isMobileDevice } from '../tester-invite.js';
import { reveal } from '../ui-motion.js';
const $=id=>document.getElementById(id);
const token=readTesterToken(location.hash),mobile=isMobileDevice(navigator);
function unavailable(message){$('inviteTitle').textContent='초대 링크를 확인해 주세요.';$('registrationTitle').textContent='초대를 열 수 없어요';document.querySelector('.pro-label').textContent='초대 확인 필요';document.querySelector('.description').textContent=message;$('inviteMessage').textContent=message;$('inviteActions').hidden=true;}
async function load(){
  if(!token){unavailable('발급받은 링크 전체를 다시 열거나 새 초대를 요청해 주세요.');return;}
  $('inviteMessage').textContent='초대를 확인하고 있어요…';
  try{
    const response=await fetch('https://mlhnaizofrknrydaxpuo.supabase.co/rest/v1/rpc/get_tester_invite_preview',{method:'POST',headers:{apikey:'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K','content-type':'application/json'},body:JSON.stringify({p_token:token}),signal:AbortSignal.timeout(12000)});
    const data=await response.json();if(!response.ok)throw new Error(data.message||'invite_unavailable');
    const name=data.invitee_name;
    $('inviteTitle').textContent=name?`${name}님 Clipbridge 테스터가 되신 것을 정말 환영해요!`:'Clipbridge 테스터가 되신 것을 정말 환영해요!';
    document.querySelector('.description').textContent='이제 Clipbridge를 시작해보아요!';
    $('registrationTitle').textContent=mobile?'PC에서 시작해 주세요':'준비되셨나요?';
    $('inviteMessage').textContent=mobile?'테스터 가입은 PC에서만 가능해요. 이 링크를 Windows 또는 Mac에서 열어 주세요.':'시작하기를 누르고 로그인하면 Pro 등록을 완료할 수 있어요.';
    document.querySelector('.invitation-note').textContent='한 분이 사용할 수 있는 초대입니다. 발급일로부터 7일 안에 PC에서 등록해 주세요.';
    if(!mobile){$('openInviteApp').href=desktopTesterInviteUrl(token);$('openInviteWeb').href=`/app/?enroll=web#tester=${token}`;$('inviteActions').hidden=false;}
    reveal(document.querySelector('.registration'));
  }catch(error){unavailable(/invite_(used|expired)|invalid_invite/.test(error.message)?'만료되었거나 사용된 초대입니다. 새 링크를 요청해 주세요.':'초대를 확인하지 못했어요. 연결을 확인한 뒤 다시 열어 주세요.');}
}
void load();
