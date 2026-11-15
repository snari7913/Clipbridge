# Clipbridge

같은 계정으로 로그인하거나 임시 코드로 연결한 Windows/macOS 기기 사이에서 텍스트 클립보드를 실시간으로 동기화하는 Tauri/Rust 데스크톱 앱입니다. Google 및 이메일 인증코드 로그인을 지원합니다. Electron을 사용하지 않습니다. Supabase는 앱 개발자가 한 번 설정하며, 최종 사용자는 Supabase 프로젝트 정보나 API 키를 입력하지 않습니다.

0.2.1부터 Electron 대신 Tauri/Rust 기반 설치 파일과 앱 내 자동 업데이트를 제공합니다.

## 현재 지원

- 시스템 브라우저를 이용한 Google 로그인
- 브라우저 이동 없이 이메일 인증코드로 로그인·가입 (PC 및 모바일)
- 같은 Supabase 계정의 기기만 참여하는 비공개 Realtime 채널
- 텍스트 클립보드 양방향 동기화
- 각자 다른 계정으로 로그인한 기기를 10분 유효 임시 코드로 연결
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
8. 임시 코드 연결을 사용하려면 [`supabase/friend-connections.sql`](supabase/friend-connections.sql)을 SQL Editor에서 실행합니다. 기존 프로젝트에서는 `setup.sql` 전체를 다시 실행하지 않고 이 추가 SQL만 적용합니다.
9. 개발자 전용 테스터 초대와 Pro 등록은 [`supabase/beta-testers.sql`](supabase/beta-testers.sql)을 적용합니다.

## 베타 테스터 초대

로그인 후 오른쪽 위 계정 메뉴에서 내 계정과 Pro 상태를 확인할 수 있습니다. 이메일 인증이 완료된 `snari7913@gmail.com` 계정에만 **테스터 링크 발급**이 표시되며 서버에서도 이 계정만 발급할 수 있습니다.

발급한 링크는 7일 동안 한 명이 사용할 수 있습니다. 링크를 받은 사람이 열고 자기 계정으로 로그인하면 **Pro 등록 완료**가 표시됩니다. 이미 로그인했다면 바로 등록됩니다. 기존 유료 Pro의 조건은 덮어쓰지 않으며, 베타 Pro는 별도 만료 없이 유지됩니다. 사용한 링크로 해제된 권한을 다시 활성화할 수는 없습니다.

## 임시 코드로 다른 계정의 기기 연결

1. 두 사람은 각자 자기 계정으로 로그인합니다. 계정을 공유할 필요가 없습니다.
2. **다른 계정의 기기 연결 → 임시 코드 발급**을 누르고 표시된 코드를 상대에게 보냅니다.
3. 상대가 **받은 코드 입력 → 기기 연결**에서 코드를 입력하면 두 기기에 **기기와 연결됐어요**가 표시됩니다.
4. 연결 중에는 텍스트와 새로 보낸 파일을 연결한 상대 기기로 전달합니다. 내 계정의 다른 기기로 동시에 보내지 않습니다. 모바일에서는 기존과 같이 수신과 복사를 지원합니다.
5. **연결 해제** 또는 로그아웃하면 상대 연결을 종료합니다. 연결 해제 후에는 원래의 내 계정 기기 연결로 돌아갑니다.

코드는 서버 기준 10분 동안, 한 번만 사용할 수 있습니다. 새 코드를 발급하면 이전 코드는 취소됩니다. 코드 입력이 완료된 연결은 10분이 지나도 유지되며, 연결 해제 전에는 새 코드를 발급하거나 다른 연결을 맺을 수 없습니다. 상대 기기의 오프라인·재접속은 연결을 해제하지 않습니다.

Pro 계정은 기존처럼 최대 2GB 파일을 보낼 수 있고, 연결된 상대는 Pro 가입 없이 그 파일을 받을 수 있습니다. 상대에게 전체 파일 목록을 공개하지 않고, 이 연결에서 명시적으로 보낸 파일에만 접근을 허용합니다. 파일은 24시간 보관되며 연결을 해제하면 새 다운로드 URL 발급 권한도 사라집니다. 이미 발급한 다운로드 URL은 최대 5분 동안 유효합니다.

상대 기기가 잠시 오프라인이어서 알림을 놓친 경우에도, 연결이 유지되어 있으면 재접속 시 마지막으로 공유한 파일을 다시 표시합니다.

배포 시 위 SQL과 클라이언트 업데이트 외에 Netlify의 `site/netlify/functions/files.mjs`도 함께 배포해야 합니다. 실제 프로젝트에 SQL을 적용하기 전에는 임시 코드 발급과 연결이 동작하지 않습니다.

배포 후 `/api/health`에서 앱 버전, 배포 커밋, 파일 저장소 설정 여부를 확인할 수 있습니다. 이 경로는 인증 정보나 저장소 키를 반환하지 않습니다. 데스크톱 CI는 Windows 설치 파일과 Apple Silicon macOS DMG를 생성합니다. 기존 업데이터의 개인 서명 키가 없는 빌드에서는 자동 업데이트 목록을 변경하지 않고 수동 설치 파일만 배포합니다.

개발 검증:

```bash
node --test test/*.test.mjs
# PostgreSQL initdb/pg_ctl/psql이 PATH에 있는 일반 사용자로 실행합니다.
# 별도의 임시 클러스터를 생성·삭제하며 기존 DB에 연결하지 않습니다.
node scripts/test-friend-connections.mjs
# 또는 PostgreSQL 바이너리 디렉터리를 인자로 지정합니다.
# node scripts/test-friend-connections.mjs /usr/lib/postgresql/17/bin
```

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

개인 서명 키는 저장소 파일이나 Netlify/R2의 공개 경로에 업로드하지 마세요. `/Users/isfp/.clipbridge/clipbridge-updater.key`를 별도의 안전한 저장소에 백업해야 합니다.

GitHub에서 자동 업데이트를 배포하려면 같은 개인 키를 저장소의 암호화된 Actions Secret `TAURI_SIGNING_PRIVATE_KEY`에 등록합니다. 암호가 있는 키는 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`도 등록합니다. 새 키를 만들면 기존 설치 앱이 업데이트를 신뢰하지 않으므로 원래 키를 사용해야 합니다.

`Check updater signing` 워크플로는 키의 존재와 기존 공개 키와의 일치를 확인합니다. 확인 후 `Build desktop apps`를 수동 실행하며 `publish_updates`를 켜면 양 플랫폼의 서명된 업데이트 파일을 생성합니다. 게시 작업은 두 파일의 서명을 기존 공개 키로 검증한 다음에만 `site/updates/<버전>/`과 `latest.json`을 갱신합니다. 연결된 Netlify 사이트에서 이 커밋을 배포하면 앱 상단의 업데이트 버튼이 활성화됩니다. 키가 없거나 서명이 다르면 업데이트 목록을 변경하지 않습니다.

## 보안 메모

- 비공개 채널은 토픽의 사용자 ID가 로그인한 JWT의 `auth.uid()`와 같은 경우에만 읽고 쓸 수 있습니다.
- Publishable key는 클라이언트 배포용 공개 키입니다. RLS가 실제 사용자 격리를 담당합니다.
- 비밀번호와 서비스 역할 키를 소스 코드에 저장하지 않습니다.
- 운영 배포 전에는 기기별 키 교환과 종단간 암호화를 추가해야 합니다.

### 가입 약관 동의 (0.5.1)

`supabase/legal-consent.sql`을 적용합니다. Google 로그인과 이메일 코드 발급 전에 이용약관 및 개인정보 수집·이용 동의를 받습니다. 로그인 후 서버에서 최신 동의 내역을 확인하고, 누락된 경우 동의 후 동기화를 시작합니다. 기존 계정도 이번 버전에서 한 번 동의합니다. 동의 버전(`2026-10-30`)과 서버 시각은 `legal_consents`에 계정별로 보관하며 직접 조회·쓰기는 차단됩니다. 공개 정책을 변경할 때 `site/legal-content.js`의 앱 내 전문도 함께 갱신합니다.

### One-to-one account device selection (0.5.8)

Apply `supabase/device-selection.sql` before deploying the web/API and desktop app. It adds server-controlled reciprocal device pairs and optional file recipient metadata. A single available peer connects automatically. If additional devices join before a pair is confirmed, the clients pause transfer and ask the user to choose one peer. Explicit selection updates both ends atomically and releases their previous partners; PC-to-PC connections remain supported. The menu can reopen the selector. Selection updates use the account's private broadcast channel plus periodic recovery, and file recovery filters both sender and recipient. Cross-account temporary-code connections keep their existing explicit peer.

The renderer build emits `src/renderer.bundle.css` and `site/app/app.bundle.css` from the shared selection stylesheet. Both HTML entry points must load these assets.

### 버전 규칙과 기존 설치본 자동 전환

앱 표시·실제 버전(package·Cargo·Tauri·설치 파일)은 0.5.3이며 다음은 0.5.4, 0.5.5입니다. 최신 앱은 `/updates/current.json`을 확인합니다. 이전 0.5.20 설치본과 초기 0.5.3 설치본은 `/updates/latest.json`을 확인하므로 이 경로는 전환 전용 프로토콜 0.5.21-bridge.1을 유지합니다. 전환 패키지는 실제 버전이 0.5.3이지만 원래 키로 `--app-version 0.5.21-bridge.1`을 지정해 별도 서명하며, 설치 후 새 피드로 옮겨 반복 업데이트를 막습니다. 예전 앱의 첫 알림에는 전환 번호가 표시될 수 있습니다. 수동 재설치는 요구하지 않습니다.

전환을 처음 게시할 때 `publish_updates=true`, `publish_legacy_bridge=true`로 빌드합니다. 이후 일반 배포는 `publish_updates=true`만 사용해 current.json만 갱신하고 이전 앱용 전환 피드는 보존합니다. 두 플랫폼의 서명과 서명된 프로토콜 버전을 모두 확인하기 전에는 전환 피드를 바꾸지 않습니다. 기존 공개 서명 파일을 덮어쓰지 않습니다.

### 이름이 있는 PC 테스터 초대

`supabase/tester-personalization.sql`을 웹/앱 배포 전에 적용합니다. 개발자 전용 이름 입력 창에서 별명/이름(1~40자)을 받아 초대를 생성합니다. 공개 미리보기 식별자는 쿼리에, 실제 등록 토큰은 URL fragment에 두며 서버가 카카오톡 Open Graph 제목을 렌더링합니다. 공개 식별자로는 이름만 조회할 수 있고 초대를 사용할 수 없습니다. 모바일 등록은 UI 및 서버 User-Agent 검사에서 차단합니다. User-Agent는 기기 인증 수단이 아니며 PC 모드·위조를 완벽히 구분하지는 못합니다. Pro를 PC에서 등록한 계정의 모바일 사용은 유지합니다.

### 시험용 MSI

`build-msi-preview.yml`은 수동 실행 전용입니다. 현재 앱 버전으로 별도 `Clipbridge MSI Preview` 제품·앱 식별자·프로토콜을 사용하고 자동 업데이트는 끕니다. Windows Installer 데이터베이스와 관리 추출을 검증한 뒤 7일 보관 빌드 아티팩트를 만듭니다. 시험용 MSI는 기존 EXE 배포나 일반 업데이트 피드를 바꾸지 않으며 Authenticode 서명은 포함하지 않습니다.
