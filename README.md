# 마블 몰아보기

MCU 영화·시리즈·스페셜·애니메이션과 연결 작품을 한 타임라인에서 이어 보는 웹 앱입니다. 원본 영상의 초 단위 진도를 저장하고, 친구의 위치와 해당 장면에 남긴 코멘트를 함께 확인합니다.

## 주요 기능

- 실제 포스터를 공개순/세계관 순으로 탐색하고 작품·회차의 분:초로 이동합니다.
- 전체 위치 바 하나에서 현재 위치, 배속별 남은 시간, 친구들의 위치를 봅니다. 포스터 탐색과 시청 위치는 독립적이며 재생 버튼으로 현재 작품에 돌아옵니다.
- 1/1.25/1.5/2배속과 재생·정지를 지원합니다. 영상 플레이어가 아닌 진도 타이머이며 OTT 재생을 감지하지 않습니다.
- 영화·시리즈·스페셜·애니메이션·연결 작품·예정작을 개별 필터링하고 작품을 검색합니다.
- IMDb와 왓챠피디아 평점, 출처와 확인 날짜를 표시합니다. 데이터는 저장된 스냅샷입니다.
- 계정별 기록, 닉네임·아바타·색상·공유 설정, 기록 내보내기를 제공합니다.
- 친구 모임의 공통 코스와 승인형 초대, 친구 위치 마커를 지원합니다.
- 작품의 특정 시점에 140자 코멘트를 남깁니다. 전체 위치 바에 작성자 색상의 말풍선을 표시하며 꿀잼·노잼 등의 느낌, 스포일러 가리기, 수정·삭제를 지원합니다.

## 구성

| 영역   | 사용 기술                                                                                                |
| ------ | -------------------------------------------------------------------------------------------------------- |
| 화면   | React, TypeScript, [Vinext](https://github.com/cloudflare/vinext)(Vite 기반 Next.js 호환 프레임워크)     |
| 서버   | [Cloudflare Workers](https://developers.cloudflare.com/workers/)                                         |
| DB     | [Cloudflare D1](https://developers.cloudflare.com/d1/)(SQLite), Drizzle 스키마                           |
| 로그인 | [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/) 이메일 인증. 허용한 이메일만 접속 |

사이트 전체가 Cloudflare Access 뒤에 있습니다. 방문자는 이메일로 받은 일회용 코드로 로그인하고, 관리자가 허용 목록에 넣은 이메일만 들어올 수 있습니다. Worker는 Access가 붙여 주는 서명 토큰(`Cf-Access-Jwt-Assertion`)을 직접 검증하며, 검증에 실패하면 로그인되지 않은 것으로 처리합니다.

> GitHub Pages 같은 정적 호스팅에서는 동작하지 않습니다. 계정·모임·코멘트 기능에 서버와 DB가 필요합니다. 블로그에는 배포한 사이트 주소를 링크하세요.

## 로컬에서 실행

Node.js 24와 npm이 필요합니다. 로컬 실행에는 Cloudflare 계정이나 `.env` 파일이 필요하지 않습니다.

```sh
npm ci
npm run db:migrate:local   # 처음 한 번, 그리고 새 마이그레이션이 생겼을 때
npm run dev
```

`http://127.0.0.1:5173`에 접속하면 개발용 로그인 화면이 나옵니다. alice, bob, carol 중 하나로 로그인합니다. 다른 계정으로 테스트하려면 다른 브라우저나 시크릿 창을 사용하세요. 모임 만들기, 초대, 승인, 친구 위치, 코멘트를 혼자서 확인할 수 있습니다. 주소창에서 `/dev/signin?as=이름`으로 다른 이름도 쓸 수 있습니다.

개발용 로그인은 `npm run dev`에서만 동작하며 배포 빌드에는 포함되지 않습니다. 로컬 DB는 `.wrangler/state`에 저장되며 Git에 올라가지 않습니다.

## Cloudflare에 배포

무료 플랜으로 배포할 수 있습니다. Workers와 D1은 무료 한도 안에서 쓸 수 있고, Cloudflare Access(Zero Trust)는 50명까지 무료입니다. 아래 명령은 프로젝트 폴더에서 실행합니다.

### 1. DB 만들기

```sh
npx wrangler login
npx wrangler d1 create marvel-marathon
```

출력된 `database_id`를 [wrangler.jsonc](wrangler.jsonc)의 `database_id`에 붙여 넣습니다. 이 값은 비밀 정보가 아니므로 커밋해도 됩니다. 이어서 운영 DB에 테이블을 만듭니다.

```sh
npm run db:migrate:remote
```

### 2. 배포

```sh
npm run deploy
```

계정에서 처음 배포하면 workers.dev 서브도메인을 정하라고 묻습니다. 계정의 모든 Worker 주소에 쓰이는 이름입니다. 배포가 끝나면 `https://marvel-marathon.<내 서브도메인>.workers.dev` 주소가 출력됩니다. 아직 로그인 설정 전이므로 접속하면 "로그인 정보를 확인하지 못했습니다"가 표시됩니다. 이것이 정상입니다.

### 3. 접속 허용 목록 만들기

Cloudflare 대시보드에서 **Zero Trust** > **Access controls** > **Policies**로 이동해 정책을 하나 만듭니다.

- Action: **Allow**
- Include: **Emails**에 본인과 친구들의 이메일을 입력

이메일 일회용 코드 로그인은 새 Zero Trust 조직에서 기본으로 꺼져 있습니다. **Zero Trust** > **Integrations** > **Identity providers**에서 **Add new identity provider**를 누르고 **One-time PIN**을 추가합니다.

### 4. Worker를 Access로 보호

1. **Workers & Pages**에서 `marvel-marathon`을 선택합니다.
2. **Access** 탭에서 **Protect this Worker behind Access**를 선택합니다.
3. **All traffic**을 고르고, 인증 정책으로 3단계에서 만든 정책을 선택합니다.
4. **Apply Access**를 누릅니다.

### 5. Worker에 Access 정보 등록

Worker가 토큰을 검증하려면 두 값이 필요합니다.

| 이름                 | 값                                      | 확인 위치                                                                                            |
| -------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `ACCESS_TEAM_DOMAIN` | `https://<팀이름>.cloudflareaccess.com` | **Zero Trust** > **Settings**의 팀 도메인                                                            |
| `ACCESS_AUD`         | Application Audience (AUD) Tag          | **Zero Trust** > **Access controls** > **Applications** > 해당 앱 **Edit** > **Additional settings** |

4단계를 마친 뒤 사이트 주소로 접속하면 `https://<팀이름>.cloudflareaccess.com/cdn-cgi/access/login/...?kid=<AUD>&...` 로그인 페이지로 이동합니다. 이 주소의 앞부분이 팀 도메인이고 `kid` 값이 AUD 태그이므로, 대시보드에서 찾기 어려우면 여기서 확인해도 됩니다.

```sh
npx wrangler secret put ACCESS_TEAM_DOMAIN
npx wrangler secret put ACCESS_AUD
```

등록하면 바로 적용됩니다. 사이트 주소로 접속해 이메일 코드로 로그인되면 완료입니다.

### 친구 초대

1. 3단계 정책에 친구 이메일을 추가합니다. 이 단계가 사이트 접속 권한입니다.
2. 앱에서 모임을 만들고 **초대 링크 만들기**로 링크를 보냅니다.
3. 친구가 링크로 참여를 요청하면 모임장이 승인합니다.

### 업데이트

코드를 바꾼 뒤 `npm run deploy`로 다시 배포합니다. DB 구조를 바꿨다면 배포 전에 `npm run db:migrate:remote`를 실행합니다.

## 검증 명령

| 명령                   | 내용                                                                  |
| ---------------------- | --------------------------------------------------------------------- |
| `npm run check`        | TypeScript 검사와 전체 테스트                                         |
| `npm test`             | 타임라인 계산, 모임·코멘트 SQL 서비스, Access 토큰 검증 테스트        |
| `npm run format:check` | 포맷 검사 (`npm run format`으로 정리)                                 |
| `npm run build`        | 배포용 Worker와 클라이언트 빌드                                       |
| `npm run test:api`     | 실행 중인 로컬 개발 서버의 진도 API 검사. 테스트 전 기록을 복원합니다 |
| `npm run lint`         | ESLint 추가 진단. CI 필수 항목은 아닙니다                             |

GitHub Actions는 푸시와 PR마다 설치, 포맷 검사, 타입·테스트, 빌드를 실행합니다. 배포나 운영 DB 변경은 하지 않습니다.

## 프로젝트 구성

```text
app/                화면, 스타일, 로그인 확인(auth.ts)과 API 라우트
lib/                타임라인 계산, 계정·모임·코멘트 서비스, Access 토큰 검증
data/               작품·회차, 평점, 포스터 출처 스냅샷
public/posters/     작품 포스터 WebP
db/                 Drizzle 스키마
drizzle/            순서대로 적용하는 SQL 마이그레이션
tests/              회귀 테스트
scripts/            데이터 수집, API 검사, 개발용 로그인 플러그인
worker/             Cloudflare Worker 진입점
docs/               구조·개발 안내, 데이터 출처
wrangler.jsonc      Worker 이름, D1 연결 설정
```

[구조 설명](docs/ARCHITECTURE.md), [개발 안내](docs/DEVELOPMENT.md), [데이터 출처와 이용 조건](docs/DATA.md)을 참고하세요.

## 데이터와 현재 범위

카탈로그는 2026-12-01, 왓챠피디아는 2026-12-02에 확인한 자료입니다. 개봉 일정과 평점은 자동으로 갱신되지 않습니다. 포스터와 외부 데이터의 출처, 이용 조건은 [데이터 출처](docs/DATA.md)에 정리했습니다. 애플리케이션 코드와 외부 이미지·데이터의 이용 조건은 별개입니다.

공개 커뮤니티 전체 평점, OTT 연동, 실시간 영상 동기화는 구현하지 않았습니다. 친구 위치와 코멘트는 5초 간격으로 갱신합니다. 사이트 접속 허용(Cloudflare Access)과 앱 안의 모임 승인은 별도로 관리됩니다.
