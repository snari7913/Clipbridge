import { readTesterToken, desktopTesterInviteUrl, isMobileDevice } from '../tester-invite.js';
const token = readTesterToken(location.hash);
if (!token) {
  document.querySelector('#inviteMessage').textContent = '올바른 초대 링크가 아닙니다. 발급받은 링크 전체를 다시 열어주세요.';
} else if (isMobileDevice(navigator)) {
  location.replace(`/app/#tester=${token}`);
} else {
  document.querySelector('#openInviteApp').href = desktopTesterInviteUrl(token);
  document.querySelector('#openInviteWeb').href = `/app/?enroll=web#tester=${token}`;
  document.querySelector('#inviteActions').hidden = false;
}
