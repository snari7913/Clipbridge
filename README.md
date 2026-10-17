# Clipbridge

같은 계정으로 로그인한 Windows/macOS 기기 사이에서 텍스트 클립보드를 실시간으로 동기화하는 Tauri/Rust 데스크톱 앱입니다. Google 및 이메일 인증코드 로그인을 지원합니다. Electron을 사용하지 않습니다. Supabase는 앱 개발자가 한 번 설정하며, 최종 사용자는 Supabase 프로젝트 정보나 API 키를 입력하지 않습니다.

0.2.1부터 Electron 대신 Tauri/Rust 기반 설치 파일과 앱 내 자동 업데이트를 제공합니다.

## 현재 지원

- 시스템 브라우저를 이용한 Google 로그인
- 브라우저 이동 없이 이메일 인증코드로 로그인·가입 (PC 및 모바일)
- 같은 Supabase 계정의 기기만 참여하는 비공개 Realtime 채널
- 텍스트 클립보드 양방향 동기화
- 연결된 기기 수 표시
- 원격으로 받은 텍스트의 재전송 루프 방지
- 클립보드 내용을 데이터베이스에 저장하지 않는 Broadcast 전송
- Pro 계정의 최대 2GB 파일 전송(64MB 멀티파트 업로드, 24시간 보관)
- 데스크톱 파일 선택·진행률 표시와 데스크톱/모바일 다운로드

이미지 클립보드 자동 감지와 종단간 암호화는 후속 단계입니다. 현재 전송은 TLS와 사용자별 접근 제어로 보호되지만 응용 계층 종단간 암호화는 아직 적용되지 않았습니다. macOS 베타 DMG는 Apple 개발자 서명 및 공증 전 빌드입니다.

## Supabase 설정

1. Supabase에서 새 프로젝트를 생성합니다.
2. Google Auth Platform에서 OAuth 클라이언트를 만들고 Google의 Authorized redirect URI에 Supabase Dashboard가 보여주는 callback URL을 등록합니다.

모바일 웹앱을 배포한 뒤 Supabase **Authentication → URL Configuration → Redirect URLs**에
배포 주소의 `/app/` 경로도 추가해야 합니다. 예: `https://example.netlify.app/app/`
3. Supabase Authentication → Providers에서 Google Client ID와 Client Secret을 등록합니다.
4. Supabase Authentication → URL Configuration의 Redirect URLs에 `clipbridge://auth/callback`을 추가합니다.
5. SQL Editor에서 [`supabase/setup.sql`](supabase/setup.sql)을 실행합니다.
6. Realtime Settings에서 **Allow public access**를 끕니다.
7. Project Settings의 Project URL과 Publishable key는 앱 빌드 설정에 포함합니다. 이 작업은 개발자가 배포 전에 한 번만 합니다. Secret/service-role key는 절대 앱에 넣지 마세요.

## 2GB 파일 전송 저장소

파일은 Supabase DB를 통과하지 않습니다. 앱이 파일을 64MB 조각으로 나누어 비공개 Cloudflare R2 버킷에 직접 올리고, Supabase에는 로그인 사용자에게 귀속된 전송 메타데이터만 저장합니다. 다운로드 주소는 5분 동안만 유효합니다.

1. 앱 설치 파일을 둔 공개 버킷과 별개로 **비공개 R2 버킷**을 만듭니다. 공개 `r2.dev` URL은 켜지 마세요.
2. 버킷에 Object Read & Write 권한만 가진 R2 S3 API 토큰을 만듭니다.
3. Netlify 환경변수에 `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`을 등록합니다. 비밀값은 Git이나 앱에 넣지 않습니다.
4. R2 Object lifecycle을 1일 후 삭제로, Abort incomplete multipart uploads를 1일로 설정합니다.
5. 결제 완료 시 서버가 `public.pro_entitlements`에 사용자의 `user_id`와 `active` 상태를 기록하도록 연결합니다. 클라이언트에는 이 테이블의 쓰기 권한이 없습니다.

업로드 API는 2GiB를 초과하는 파일을 거부하고, 각 R2 URL은 업로드 15분·다운로드 5분 후 만료됩니다. 동일 계정의 다른 기기에는 Supabase 비공개 Realtime 채널로 파일 ID만 알려줍니다.

## 실행

```bash
npm install
npm start
```

두 컴퓨터에 앱을 실행하고 같은 계정으로 로그인합니다. 한쪽에서 텍스트를 복사하면 다른 쪽의 클립보드로 전달됩니다.

## Windows 빌드와 테스트

Windows 컴퓨터에서 저장소를 내려받은 뒤 `build-windows.bat`을 더블클릭합니다. 빌드 컴퓨터에는 Node.js LTS, Rust, Microsoft C++ Build Tools가 필요합니다. 완성된 앱의 최종 사용자는 이 도구들을 설치할 필요가 없습니다.
검사와 빌드가 끝나면 `src-tauri\target\release\bundle\nsis`에 설치용 `.exe`가 생성되고 결과 폴더가 자동으로 열립니다.

1. 생성된 설치 파일로 Clipbridge를 설치합니다.
2. Windows와 Mac에서 같은 계정으로 로그인합니다.
3. 한쪽에서 텍스트를 복사하고 다른 쪽에서 붙여넣습니다.
4. 수신 기기가 두 대 이상이면 표시되는 기기 선택 화면에서 Windows PC를 선택합니다.
5. 설치 직후와 재부팅 후 앱 창이 정상적으로 열리는지 확인합니다.

현재 Windows 설치 파일은 코드 서명이 없어 Microsoft Defender SmartScreen 경고가 표시될 수 있습니다.

## 자동 업데이트 배포

앱은 `site/updates/latest.json`을 확인하고 더 높은 버전이 있으면 화면 상단에 업데이트 버튼을 표시합니다. 버튼을 누르면 서명을 검증하고 설치한 뒤 앱을 다시 시작합니다.

1. `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`의 버전을 함께 올립니다.
2. `TAURI_SIGNING_PRIVATE_KEY`를 `/Users/isfp/.clipbridge/clipbridge-updater.key` 또는 안전하게 보관한 동일 키로 설정하고 빌드합니다.
3. macOS의 `Clipbridge.app.tar.gz`와 Windows의 NSIS 업데이트 번들을 R2에 업로드합니다.
4. 각 `.sig` 파일의 전체 내용을 `site/updates/latest.json`의 해당 플랫폼 항목에 넣고 URL을 R2 공개 URL로 지정합니다.
5. 사이트를 Netlify에 다시 배포합니다.

개인 서명 키는 절대 GitHub, Netlify 또는 R2에 업로드하지 마세요. `/Users/isfp/.clipbridge/clipbridge-updater.key`를 별도의 안전한 저장소에 백업해야 합니다.

## 보안 메모

- 비공개 채널은 토픽의 사용자 ID가 로그인한 JWT의 `auth.uid()`와 같은 경우에만 읽고 쓸 수 있습니다.
- Publishable key는 클라이언트 배포용 공개 키입니다. RLS가 실제 사용자 격리를 담당합니다.
- 비밀번호와 서비스 역할 키를 소스 코드에 저장하지 않습니다.
- 운영 배포 전에는 기기별 키 교환과 종단간 암호화를 추가해야 합니다.
