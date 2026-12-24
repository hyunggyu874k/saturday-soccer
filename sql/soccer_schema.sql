-- 토요 축구교제 — 실시간 참석 공유 DB 스키마 (soccer_* 전용 테이블)
-- 대상: 기존 openbuild Supabase 프로젝트 (irircpzwbysecxegjjbj)
-- 주의: pamus_* 테이블과 openbuild-gallery(apps/feedback/members) 테이블은 읽지도, 건드리지도 않습니다.
--       아래 soccer_ 로 시작하는 새 테이블 4개만 만듭니다.
--       이름·포지션·참석 상태만 저장하며 전화번호·주소 같은 개인정보 컬럼은 없습니다.
--
-- 실행 방법: Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run
-- 여러 번 실행해도 안전하도록 idempotent 하게 작성했습니다.

-- 1) 멤버(명단 · 참석 상태 · 출석 기록) -----------------------------------------
create table if not exists public.soccer_members (
  id          text primary key,
  name        text not null,
  role        text not null default '멤버',
  pos         text not null default '올라운드',
  status      text not null default 'none',
  status_week text,
  total       integer not null default 0,
  streak      integer not null default 0,
  welcome     boolean not null default true,
  note        text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint soccer_members_id_len check (char_length(id) between 1 and 60),
  constraint soccer_members_name_len check (char_length(name) between 1 and 40),
  constraint soccer_members_role_len check (char_length(role) between 1 and 20),
  constraint soccer_members_pos_chk check (pos in ('올라운드', 'FW', 'MF', 'DF', 'GK')),
  constraint soccer_members_status_chk check (status in ('going', 'maybe', 'no', 'none')),
  constraint soccer_members_total_range check (total between 0 and 100000),
  constraint soccer_members_streak_range check (streak between 0 and 100000),
  constraint soccer_members_note_len check (char_length(note) <= 200),
  constraint soccer_members_week_len check (status_week is null or char_length(status_week) <= 20)
);

create index if not exists soccer_members_created_idx
  on public.soccer_members (created_at asc);

-- 2) 이번 주 공지 (단일 행, id = 'current') --------------------------------------
create table if not exists public.soccer_notice (
  id          text primary key,
  date_label  text,
  date_iso    text,
  date_manual boolean not null default false,
  time        text,
  place       text,
  gear        text,
  warm_msg    text,
  balance     integer not null default 0,
  updated_at  timestamptz not null default now(),
  constraint soccer_notice_single check (id = 'current'),
  constraint soccer_notice_label_len check (date_label is null or char_length(date_label) <= 40),
  constraint soccer_notice_iso_len check (date_iso is null or char_length(date_iso) <= 20),
  constraint soccer_notice_time_len check (time is null or char_length(time) <= 60),
  constraint soccer_notice_place_len check (place is null or char_length(place) <= 120),
  constraint soccer_notice_gear_len check (gear is null or char_length(gear) <= 200),
  constraint soccer_notice_warm_len check (warm_msg is null or char_length(warm_msg) <= 500),
  constraint soccer_notice_balance_range check (balance between -100000000 and 100000000)
);

-- 3) 운영진(스태프) --------------------------------------------------------------
create table if not exists public.soccer_staff (
  id         text primary key,
  name       text not null,
  role       text not null default '스태프',
  created_at timestamptz not null default now(),
  constraint soccer_staff_id_len check (char_length(id) between 1 and 60),
  constraint soccer_staff_name_len check (char_length(name) between 1 and 40),
  constraint soccer_staff_role_len check (char_length(role) between 1 and 20)
);

create index if not exists soccer_staff_created_idx
  on public.soccer_staff (created_at asc);

-- 4) 따뜻한 한마디 · 기도제목 ----------------------------------------------------
create table if not exists public.soccer_cheers (
  id         text primary key,
  author     text not null,
  time_label text,
  text       text not null,
  created_at timestamptz not null default now(),
  constraint soccer_cheers_id_len check (char_length(id) between 1 and 60),
  constraint soccer_cheers_author_len check (char_length(author) between 1 and 40),
  constraint soccer_cheers_time_len check (time_label is null or char_length(time_label) <= 40),
  constraint soccer_cheers_text_len check (char_length(text) between 1 and 200)
);

create index if not exists soccer_cheers_created_idx
  on public.soccer_cheers (created_at asc);

-- 5) RLS: anon/authenticated 직접 접근 차단, 서버(service_role / secret key)만 접근 --
--    정책을 하나도 만들지 않으므로 anon·authenticated 키로는 SELECT/INSERT 모두 거부됩니다.
alter table public.soccer_members enable row level security;
alter table public.soccer_notice  enable row level security;
alter table public.soccer_staff   enable row level security;
alter table public.soccer_cheers  enable row level security;

revoke all on table public.soccer_members from anon, authenticated;
revoke all on table public.soccer_notice  from anon, authenticated;
revoke all on table public.soccer_staff   from anon, authenticated;
revoke all on table public.soccer_cheers  from anon, authenticated;

grant select, insert, update, delete on table public.soccer_members to service_role;
grant select, insert, update, delete on table public.soccer_notice  to service_role;
grant select, insert, update, delete on table public.soccer_staff   to service_role;
grant select, insert, update, delete on table public.soccer_cheers  to service_role;

-- 6) 초기 시드: 공지 기본값(날짜는 서버가 다가오는 토요일로 자동 계산) · 공개판 가명 스태프
insert into public.soccer_notice (id, date_label, date_iso, date_manual, time, place, gear, warm_msg, balance)
values (
  'current', null, null, false,
  '오전 10:00 ~ 13:00',
  '무학여고 운동장 (9:50 집결)',
  '풋살화/운동화, 물, 따뜻한 겉옷',
  '오늘 기온이 1도 안팎으로 쌀쌀합니다. 승부보다 서로의 안부를 묻고, 다치지 않게 웃으며 뛰는 교제 시간이 되길 소망해요 🙏',
  19101
)
on conflict (id) do nothing;

insert into public.soccer_staff (id, name, role)
values ('s1', '김민수', '총무'), ('s2', '박지훈', '진행')
on conflict (id) do nothing;

-- PostgREST 스키마 캐시 새로고침
notify pgrst, 'reload schema';
