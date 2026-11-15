(() => {
  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const showDesktopPage = new URLSearchParams(window.location.search).has('desktop');

  const downloads = [...document.querySelectorAll('.platform-download')];
  const availability = document.querySelector('#platform-availability');
  const meta = document.querySelector('#platform-meta');
  const note = document.querySelector('#platform-note');
  const mobileEntry = document.querySelector('.mobile-entry');

  const setDownload = ({ href, labels, status, details, help }) => {
    downloads.forEach((link, index) => {
      link.href = href;
      link.textContent = labels[index] || labels.at(-1);
      link.hidden = false;
    });
    if (availability) availability.textContent = status;
    if (meta) meta.textContent = details;
    if (note) note.textContent = help;
    if (mobileEntry) mobileEntry.hidden = true;
  };

  if (isMobile && !showDesktopPage) {
    setDownload({href:'app/',labels:['웹에서 시작','휴대폰에서 시작','웹 앱 열기'],status:'모바일 웹 베타',details:'별도 설치 없이 브라우저에서 사용',help:'연결할 PC나 다른 기기에서도 같은 계정으로 로그인해 주세요.'});
    if(mobileEntry){mobileEntry.hidden=false;mobileEntry.href='?desktop=1';mobileEntry.textContent='PC 앱 설치 안내';}
    return;
  }
  if (/Windows/i.test(ua)) {
    setDownload({
      href: 'https://clipbridge.duckdns.org/downloads/windows/0.5.4/b7e9bd71313b/Clipbridge_0.5.4_x64.zip',
      labels: ['Windows용 받기', 'Clipbridge for Windows', 'Windows용 앱 다운로드'],
      status: 'Windows 공개 베타',
      details: 'Windows 10/11 64비트 · MSI ZIP · 베타 0.5.4',
      help: 'ZIP 압축을 푼 뒤 MSI 파일을 실행해 주세요. Windows 보안 안내가 표시될 수 있습니다.'
    });
    return;
  }

  if (/Macintosh|Mac OS X/i.test(ua)) {
    setDownload({
      href: 'https://clipbridge.duckdns.org/updates/0.5.4/dd08594c23de/Clipbridge-0.5.4-darwin-aarch64.app.tar.gz',
      labels: ['macOS용 받기', 'Clipbridge for macOS', 'macOS용 앱 다운로드'],
      status: 'macOS 공개 베타',
      details: 'Apple Silicon · 베타 0.5.4',
      help: '현재 베타 앱은 개발자 서명이 없습니다. 처음 실행할 때 macOS의 보안 안내가 표시될 수 있습니다.'
    });
    return;
  }

  downloads.forEach((link) => { link.hidden = true; });
  if (availability) availability.textContent = '이 운영체제는 아직 준비 중입니다';
  if (meta) meta.hidden = true;
  if (note) note.textContent = '현재 Clipbridge 데스크톱 앱은 Windows와 macOS를 지원합니다.';
})();
