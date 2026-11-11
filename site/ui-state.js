export function connectionView({ enabled=true, status='waiting', peer=null, available=0, friend=false }) {
  if(!enabled)return {state:'paused',badge:'일시 정지',title:'동기화가 꺼져 있어요',help:'동기화 스위치를 켜면 선택한 기기와 다시 연결됩니다.'};
  if(peer)return {state:'connected',badge:'연결됨',title:`${peer.deviceName||'선택한 기기'}와 연결됐어요`,help:friend?'임시 코드로 연결한 기기와 전송합니다.':'선택한 기기와 텍스트·파일을 주고받을 수 있어요.'};
  if(status==='error')return {state:'error',badge:'연결 오류',title:'연결 상태를 확인하지 못했어요',help:'인터넷 연결을 확인한 뒤 다시 확인해 주세요.'};
  if(status==='checking')return {state:'checking',badge:'확인 중',title:'연결 상태를 확인하고 있어요',help:'잠시만 기다려 주세요.'};
  if(status==='peer-paused')return {state:'paused',badge:'상대 일시 정지',title:'상대 기기의 동기화가 꺼져 있어요',help:'상대 기기에서 동기화를 켜거나 다른 기기를 선택하세요.'};
  if(available)return {state:'selection',badge:'선택 필요',title:'연결할 기기를 선택해 주세요',help:'한 번에 상대 기기 한 대와 연결할 수 있어요.'};
  return {state:'waiting',badge:'기기 대기',title:'다른 기기에서 로그인해 주세요',help:'연결할 PC나 휴대폰에서도 같은 계정으로 로그인하면 기기가 나타납니다.'};
}
export function fileLifetime(file,now=Date.now()) {
  const expires=Date.parse(file?.expires_at||file?.expiresAt||'');
  if(!Number.isFinite(expires))return {expired:false,label:'만료 시각 확인 중'};
  const remaining=expires-now;
  if(remaining<=0)return {expired:true,label:'보관 기간이 만료됐어요'};
  const minutes=Math.ceil(remaining/60000),hours=Math.floor(minutes/60),rest=minutes%60;
  const duration=hours?`${hours}시간${rest?` ${rest}분`:''}`:`${minutes}분`;
  const until=new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(expires));
  return {expired:false,label:`${duration} 남음 · ${until}까지`};
}
