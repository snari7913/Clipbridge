# 이메일 로그인 설정

PC와 모바일은 `signInWithOtp` / `verifyOtp(type: 'email')`를 사용합니다. 이메일을 입력해 코드를 요청하고, 같은 화면에서 코드를 입력하면 로그인합니다. 신규 사용자는 계정이 자동 생성됩니다.

Supabase Dashboard에서 개발자가 한 번 설정합니다.

1. Authentication → Sign In / Providers → Email을 켭니다. 신규 가입도 허용합니다.
2. Authentication → Email Templates → Magic Link 템플릿에 다음 내용을 넣습니다. 기본 템플릿은 링크만 보내므로 `{{ .Token }}`을 반드시 표시해야 합니다.

```html
<h2>Clipbridge 로그인</h2>
<p>앱에 아래 인증코드를 입력하세요.</p>
<p style="font-size: 28px; letter-spacing: 6px;">{{ .Token }}</p>
<p>요청한 적이 없다면 이 메일을 무시해주세요.</p>
```

3. 일반 사용자에게 발송하려면 Custom SMTP도 설정합니다. Supabase 기본 메일 서비스는 허용된 팀 이메일과 발송량 제한이 있으므로 공개 서비스용으로 사용하지 않습니다.
4. 데스크톱과 모바일에서 같은 이메일로 코드를 받아 로그인하고, 기기 연결 및 클립보드 수신을 확인합니다. 잘못된 코드, 만료 코드, 재전송도 확인합니다.

인증코드·세션 토큰은 로그에 기록하지 않습니다. 발송 실패·요청 제한·만료 오류는 로그인 화면에서 안내합니다. UI의 재전송 간격은 60초이며 서버의 제한도 별도로 적용됩니다.

문서: https://supabase.com/docs/guides/auth/auth-email-passwordless
