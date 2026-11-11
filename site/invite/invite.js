import { readTesterToken, desktopTesterInviteUrl, isMobileDevice } from '../tester-invite.js';
const token = readTesterToken(location.hash);
if (!token) {
  document.querySelector('#inviteTitle').textContent='초대 링크를 확인해 주세요.';
  document.querySelector('#registrationTitle').textContent='초대를 열 수 없어요';
  document.querySelector('.pro-label').textContent='초대 확인 필요';
  document.querySelector('.description').textContent='발급받은 링크 전체를 다시 열거나, 초대를 보낸 사람에게 새 링크를 요청해 주세요.';
  document.querySelector('.invitation-note').textContent='형식이 올바른 초대 링크가 필요합니다.';
  const retry=document.createElement('a');retry.href='mailto:snari7913@gmail.com';retry.className='secondary';retry.textContent='새 초대 문의하기';document.querySelector('.registration-heading').append(retry);
  document.querySelector('#inviteMessage').textContent = '올바른 초대 링크가 아닙니다. 발급받은 링크 전체를 다시 열어주세요.';
} else if (isMobileDevice(navigator)) {
  location.replace(`/app/#tester=${token}`);
} else {
  document.querySelector('#openInviteApp').href = desktopTesterInviteUrl(token);
  document.querySelector('#openInviteWeb').href = `/app/?enroll=web#tester=${token}`;
  document.querySelector('#inviteActions').hidden = false;
}
