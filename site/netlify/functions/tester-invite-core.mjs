export function renderInviteCard(template,name){
  const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const title=name?`${name}님 Clipbridge 테스터가 되신 것을 축하해요!`:'Clipbridge 테스터로 초대됐어요!';
  const safe=escape(title);
  return template.replace(/<title>[^<]*<\/title>/,`<title>${safe}</title>`).replace('</head>',`<meta property="og:type" content="website"><meta property="og:title" content="${safe}"><meta property="og:description" content="이제 Clipbridge를 시작해보아요! 테스터 가입은 PC에서 가능합니다."><meta property="og:image" content="https://clipbridge.duckdns.org/assets/icon.png"><meta property="og:site_name" content="Clipbridge"></head>`);
}
