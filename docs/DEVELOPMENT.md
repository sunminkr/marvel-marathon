# 개발 안내

## 시작과 검증

설치·실행·배포 순서는 [README](../README.md)에 있습니다. Node.js 24를 사용합니다. 테스트는 Node의 TypeScript 타입 제거 기능과 내장 SQLite를 사용하며, 테스트마다 메모리 DB에 실제 SQL을 실행합니다. `npm test`에는 개발 서버나 Cloudflare 계정이 필요하지 않습니다.

커밋 전에 다음을 실행합니다.

```sh
npm run format:check
npm run check
npm run build
git diff --check
git status --short
```

포맷은 `npm run format`으로 정리합니다. 데이터·포스터·Drizzle 마이그레이션은 자동 포맷 범위에서 제외합니다. `npm run lint`는 추가 진단용이며 CI 필수 검증에는 포함하지 않습니다.

`npm run test:api`는 실행 중인 로컬 개발 서버(`http://127.0.0.1:5173`) 전용입니다. 개인 진도 API의 저장·충돌·인증·Origin·입력 검사와 계정 간 분리를 확인하고, 테스트 전 기록을 복원합니다. 강제 종료되면 복원 절차가 실행되지 않을 수 있습니다.

코멘트 화면을 변경할 때는 현재 구간 작성 → 저장 → 새로고침 → 수정/삭제를 확인합니다. 모임에서는 친구 마커와 말풍선 동시 표시, 근접 말풍선 묶음, 명시적 시점 이동, 스포일러 가리기, 모바일 폭을 함께 확인합니다. 개인 코멘트와 모임 코멘트가 섞이지 않아야 합니다. 개발 서버에서 alice·bob 등 여러 계정으로 로그인해 확인할 수 있습니다.

## DB 변경

1. `db/schema.ts`를 수정합니다.
2. `npm run db:generate`로 새 SQL과 Drizzle 메타데이터를 생성합니다.
3. 새 SQL을 검토하고 `npm run db:migrate:local`로 로컬 DB에 적용합니다.
4. 스키마와 SQL·메타데이터를 함께 커밋합니다.
5. 배포 전에 `npm run db:migrate:remote`로 운영 DB에 적용합니다.

마이그레이션 적용 기록은 Wrangler가 DB 안의 `d1_migrations` 테이블에 남기므로 이미 적용한 파일은 다시 실행되지 않습니다. 이미 적용한 마이그레이션 파일은 수정하지 않습니다. 로컬 DB는 `.wrangler/state`에 있으며 운영 DB와 분리됩니다. 로컬 DB를 처음부터 다시 만들려면 `.wrangler/state`를 지우고 `npm run db:migrate:local`을 실행합니다.

## 로그인과 설정

운영 로그인은 Cloudflare Access이며 자세한 검증 방식은 [구조 설명](ARCHITECTURE.md#로그인)에 있습니다. Worker 설정은 [wrangler.jsonc](../wrangler.jsonc)에 있고, `ACCESS_TEAM_DOMAIN`·`ACCESS_AUD`는 `npx wrangler secret put`으로 등록합니다. 저장소에는 비밀 값을 넣지 않습니다.

`npm run build` 결과를 로컬에서 실행하면 개발용 로그인이 없어 로그인할 수 없습니다. 화면 확인은 `npm run dev`로 합니다.

## Git과 배포

이 폴더가 저장소 루트입니다. `package-lock.json`을 유지하고 의존성 변경 시 함께 갱신합니다. 코멘트·모임 API는 서버 기능이므로 정적 내보내기로 대체하지 않습니다.

`.gitignore`는 의존성, 빌드 결과, 개인 환경 변수, 로컬 DB(`.wrangler/`)를 제외합니다. 실제 사용자 데이터의 JSON 내보내기 파일은 저장소에 추가하지 않습니다.

`.github/workflows/ci.yml`은 푸시·PR을 검증합니다. 저장소 읽기 권한만 사용하고 비밀 키 없이 실행하며, 배포·마이그레이션 단계는 없습니다.

## 외부 자료

데이터를 다시 수집하는 스크립트는 개발자가 명시적으로 실행할 때만 사용합니다. `scripts/import-catalog.mjs`는 카탈로그·포스터, `scripts/collect-watchapedia.mjs`는 평점 스냅샷을 다룹니다. 생성 결과의 작품·시즌 매칭과 출처를 검토한 뒤 커밋합니다. `sharp`는 포스터 처리용 개발 의존성입니다. 출처와 이용 조건은 [데이터 출처](DATA.md)에 있습니다.
