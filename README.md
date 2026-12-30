# 토요 축구교제 (saturday-soccer)

**매주 토요일 축구교제 출석 체크 · 포지션 · 경기 앨범 관리 웹앱**

매주 토요일 모이는 축구 교제 모임을 위해 만든 웹앱입니다. 이번 주 공지와 참석 체크, 멤버별 출석 스탬프·베네핏, 참석자 포지션 밸런스, 경기 사진·영상 앨범과 후기, 스태프 운영 도구를 하나의 HTML 파일(`index.html`)로 제공합니다.

2026-12-24부터 **공지 · 참석(멤버) · 운영진 · 따뜻한 한마디**는 Supabase(`soccer_*` 테이블)와 Vercel Serverless API(`/api/*`)를 통해 **실시간 공유**됩니다. 누가 어느 기기(카톡 인앱 브라우저 포함)로 열어도 같은 명단과 참석 현황을 보고, 내가 누른 참석이 다른 사람 화면에도 그대로 보입니다. **경기 사진·영상·후기 앨범**은 용량·속도를 고려해 1차 연동에서 제외했고 기존처럼 기기(`localStorage`)에만 저장됩니다.

## 주요 기능 (하단 5개 탭)

1. **🏟️ 이번 주** — 모임 공지(날짜·시간·장소·준비물·스태프·따뜻한 나눔), 내 참석 체크(명단에서 선택 또는 **이름 직접 입력으로 바로 등록·체크**, 참석해요 / 미정이에요 / 다음 주에), 이번 주 참석 현황(확정·미정), 따뜻한 한마디·기도제목
2. **📸 경기 앨범** — 경기별 앨범 만들기, 사진 여러 장 올리기(자동 압축), 짧은 영상(1.5MB 이하) 또는 유튜브/구글포토 링크, 좋아요, 경기 후기·감사 나눔, 사진 크게 보기(라이트박스) — *이 탭만 기기 로컬 저장*
3. **🏅 출석·혜택** — 정기 참여 베네핏 기준(3주 연속 · 월 3회 이상 · 누적 10회)과 멤버별 출석 스탬프(최근 10회)
4. **👥 포지션** — 이번 주 참석자 포지션 밸런스(FW · MF · DF · GK/올라운드)와 함께 뛰는 멤버 소개
5. **🛡️ 스태프** — 스태프 역할·권한, 우측 상단 `멤버 모드 ↔ 스태프 모드` 전환 후 공지 수정, 현장 출석 확정(+1회 누적), 새 멤버·새가족 추가, 멤버 개별 빼기·멤버 전체 리셋(전체 비우기 0명 / 기본 샘플 복원), 운영진 추가·빼기

상단 히어로에는 이번 주 참석 인원, 3주 이상 연속 출석 인원, 모임 회비 잔액과 함께 **실시간 공유 상태 배지**(`실시간 공유` / `연결 대기` / `불러오는 중`)·`🔄 새로고침` 버튼이 표시됩니다.

## 사용 방법

- 화면을 열면 `GET /api/state`로 최신 공지·명단·참석·운영진·응원 글을 받아 그립니다(`cache: 'no-store'`). 카톡 인앱 브라우저에서도 캐시 없이 최신 상태를 보여 주며, `🔄 새로고침` 버튼이나 화면 복귀·45초 주기로 다시 받아 옵니다.
- **내 참석 체크**에서 내 이름을 고르고 `⚽ 참석해요` / `🤔 미정이에요` / `🙏 다음 주에`를 누르면 `POST /api/rsvp`로 저장되고, 서버가 돌려준 최신 상태로 화면을 다시 그립니다.
- 명단에 없는 사람은 **➕ 명단에 없다면 이름 직접 입력**에 이름(과 원하면 포지션)을 넣고 같은 버튼을 누르면 새 멤버로 등록되면서 바로 체크됩니다. 이미 명단에 있는 이름(앞뒤 공백 제외, 대소문자·공백 정리 기준)을 다시 입력하면 중복으로 만들지 않고 그 멤버의 이번 주 참석 상태만 바꿉니다.
- 스태프 모드의 공지 저장·출석 +1·새 멤버·빼기·전체 리셋·운영진 추가/빼기는 `POST /api/manage`로 서버에 반영됩니다.
- 서버 연결에 실패하면 배지가 `연결 대기`로 바뀌고, 마지막으로 받아 둔 상태(캐시) 또는 기기 저장값으로 화면을 보여 줍니다. 상태 변경 요청이 실패하면 친절한 토스트로 안내합니다.
- 경기 앨범 탭(`사진·영상·후기`)은 이 기기에만 저장됩니다.

## 매주 토요일 자동 날짜

- 모임 날짜는 **한국 시간(Asia/Seoul, UTC+9) 기준**으로 서버(`api/state.js`)가 계산한 다가오는 토요일(`autoDate`)을 씁니다. 일~금요일에 열면 **다가오는 토요일**, 토요일 당일에 열면 **오늘(토요일)**로 표시됩니다(배지 `12/26(토)` · 공지의 `날짜` 줄 `2026년 12월 26일 (토)`).
- 저장된 공지 날짜가 이미 지났거나 해석할 수 없으면 다가오는 토요일로 자동 표시됩니다. 스태프가 직접 정한 미래(오늘 포함) 날짜는 그 날짜가 지나갈 때까지 그대로 둡니다.
- 참석 체크는 그 주차(공지 날짜 ISO, `status_week`)에 체크한 것만 `이번 주`로 셉니다. 지난주에 남은 참석 상태는 `미체크`로 보이고, 누적·연속 출석 기록은 그대로 유지됩니다.

## 실시간 공유 구조 (Supabase `soccer_*` + Vercel API)

### Supabase (프로젝트 `openbuild` · `irircpzwbysecxegjjbj`)

`sql/soccer_schema.sql`을 Supabase 대시보드 → SQL Editor에서 실행합니다(여러 번 실행해도 안전). **`soccer_` 전용 테이블 4개만** 만들며 기존 `pamus_*` · `openbuild-gallery` 테이블은 건드리지 않습니다.

| 테이블 | 내용 |
|---|---|
| `soccer_members` | 멤버 명단·참석 상태·출석 기록 (`id`, `name`, `role`, `pos`, `status`, `status_week`, `total`, `streak`, `welcome`, `note`, `created_at`, `updated_at`) |
| `soccer_notice` | 이번 주 공지 단일 행(`id='current'`): `date_label`, `date_iso`, `date_manual`, `time`, `place`, `gear`, `warm_msg`, `balance`, `updated_at` |
| `soccer_staff` | 운영진 (`id`, `name`, `role`, `created_at`) |
| `soccer_cheers` | 따뜻한 한마디·기도제목 (`id`, `author`, `time_label`, `text`, `created_at`) |

- 모든 테이블 **RLS 활성화 + 정책 없음 + `anon`/`authenticated` 권한 revoke** → publishable 키로는 읽고 쓸 수 없고, 서버의 `service_role`(secret key)만 접근합니다. 전화번호·주소 같은 개인정보 컬럼은 없습니다.
- 초기 시드: 공지 기본값 1행(날짜는 비워 두고 서버가 자동 계산), 공개판 가명 스태프 `김민수(총무)` · `박지훈(진행)`. 멤버·응원 글은 0건에서 시작합니다.

### Vercel 환경변수 (프로젝트 `saturday-soccer`)

| 변수 | 설명 |
|---|---|
| `SUPABASE_URL` | `https://irircpzwbysecxegjjbj.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret key (**서버 전용 비밀값 · 커밋·노출 금지**) |
| `SOCCER_ADMIN_PIN` (선택) | 설정하면 `POST /api/manage`가 body `pin`(또는 `x-soccer-pin` 헤더)을 검증합니다. 미설정이어도 동작하며 응답의 `pinSet:false`·화면의 안내 문구로 미설정 상태를 표시합니다. |

### API (외부 패키지 0개, 내장 `fetch`만 사용)

- `api/_supabase.js` — 경량 PostgREST REST 헬퍼(타임아웃 8초, `soccer_*` 테이블 전용)
- `api/_soccer.js` — 한국 시간 날짜 계산, 입력 정리(XSS-safe), 상태 변환, 관리자 PIN 검증
- `GET /api/state` — `{ ok, serverTime, todayISO, autoDate, notice, members, staff, cheers, adminPinRequired, dbConfigured }`, `Cache-Control: no-store`
- `POST /api/rsvp` — `{ status: 'going'|'maybe'|'no', name?, pos?, memberId? }` → 중복 이름이면 기존 멤버 갱신, 없으면 신규 등록. 응답에 `created`, `member`, 최신 `state` 포함
- `POST /api/cheer` — `{ text, author }` → 응원 한마디 추가(내용 200자·작성자 이름 30자 제한, `author`가 비어 있으면 400 `AUTHOR_REQUIRED`). 작성자는 참석 선택값이 아니라 글쓴이가 직접 입력한 이름을 씁니다. 응답에 `cheer`, 최신 `state`
- `POST /api/manage` — `{ action, pin?, ... }`
  - `notice.save` `{ dateLabel, time, place, gear, warmMsg, balance }` (지난·알 수 없는 날짜는 다가오는 토요일로 자동 설정, `autoAdjusted` 반환)
  - `attendance.add` `{ memberId }` (누적·연속 +1, 이번 주 참석 확정)
  - `member.add` `{ name, pos?, note? }` / `member.delete` `{ id }`
  - `members.reset` `{ mode: 'empty' | 'sample' }`
  - `staff.add` `{ name, role? }` / `staff.delete` `{ id }`
- 모든 API는 JSON 오류(`{ ok:false, error, message }`), 입력 길이 제한(이름 40·응원 200·공지 각 필드 상한), HTML 태그·제어문자 제거를 적용합니다.
- 상태 변경 응답은 최신 `state`를 함께 돌려주므로 프론트엔드는 응답만으로 다시 그립니다.

## 기본 명단 0명 시작 · 공개용 샘플 데이터 안내

- 멤버 명단과 출석·참석 기록은 **0명에서 시작**합니다. 첫 화면 `✋ 내 참석 체크`에 이름을 직접 입력해 등록·체크하거나, 스태프 모드의 `🔄 멤버 전체 리셋 → 기본 샘플 복원`으로 샘플 명단(`SAMPLE_MEMBERS`)을 채울 수 있습니다.
- 이 저장소는 공개 갤러리 배포용 빌드이므로, `SAMPLE_MEMBERS` 20명과 스태프 이름은 **실제 정보가 아닌 가상의 샘플**입니다. 모임 장소는 실제 장소인 `무학여고 운동장 (9:50 집결)`로 되어 있습니다.
  - 스태프: `김민수(총무) · 박지훈(진행)`
  - 샘플 멤버(`SAMPLE_MEMBERS`): `이서준, 최도현, 정우진, 강현우, 조성민, 윤태호, 장민재, 임재현, 한지우, 오세훈, 서준혁, 신동현, 권유준, 황시우, 안도윤, 송현준, 배지호, 남윤서` (총 20명)
  - 장소: `무학여고 운동장 (9:50 집결)`

## 저장 데이터

| 위치 | 내용 |
|---|---|
| 서버(Supabase `soccer_*`) | 공지 · 멤버/참석 · 운영진 · 따뜻한 한마디 — 모든 기기가 실시간으로 같은 값 |
| `localStorage` `soccer:albums:idx` / `soccer:album:<id>` | 경기 앨범 (제목·설명·좋아요·사진·영상·후기) — 기기 로컬 |
| `localStorage` `soccer:state:cache:v1` | 마지막으로 받은 서버 상태 캐시(오프라인일 때 보여 줄 화면) |
| `localStorage` `soccer:notice` · `soccer:members:*` · `soccer:staff:v1` · `soccer:cheers:*` | 서버에 연결되지 않을 때만 쓰는 예전 기기 저장값(초기 화면용) |

`sessionStorage`에는 현재 탭의 스태프 모드 여부(`soccer:staffMode`), 선택한 멤버(`soccer:myId`), 선택한 앨범(`soccer:albumId`), 관리자 PIN(`soccer:pin`)만 임시로 보관합니다.

> 2026-12-23에 넣었던 기기별 1회 0명 리셋 코드(`migrateResetOnceIfNeeded` / `soccer:reset:20261223`)는 위험한 자동 삭제 코드여서 완전히 제거했습니다.

## 로컬 실행·테스트

```bash
npm run dev      # 또는 npm start → http://localhost:4173
npm test         # node --test tests/soccer.test.js (가짜 PostgREST로 API 전체 검증)
```

Vercel API까지 로컬에서 확인하려면 `vercel dev`를 쓰고 `.env.local`에 `SUPABASE_URL` · `SUPABASE_SERVICE_ROLE_KEY`를 넣습니다. `index.html`만 브라우저로 열면 `/api/state`가 없어 `연결 대기` 상태로 로컬 저장값이 보입니다.

## 기술 스택

- 단일 `index.html` (HTML + CSS + Vanilla JS, 프론트엔드 의존성 없음) + Vercel Serverless Functions(`api/*.js`, Node.js 내장 모듈만 사용)
- Supabase PostgREST(`soccer_*` 테이블, RLS로 anon 차단 · service_role 전용)
- 인라인 SVG 파비콘 · `favicon.ico`
- 라이트/다크 모드 자동 대응 (`prefers-color-scheme`)
- 모바일 우선(412px) · 넓은 화면에서는 2열 카드 레이아웃
