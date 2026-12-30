-- 토요 축구교제 — 경기 앨범 실시간 공유 DB 스키마 + Storage 버킷 (soccer_album* 전용)
-- 대상: 기존 openbuild Supabase 프로젝트 (irircpzwbysecxegjjbj)
-- 주의: 기존 soccer_members · soccer_notice · soccer_staff · soccer_cheers,
--       pamus_* · openbuild-gallery 테이블, app-images 버킷은 읽지도 건드리지도 않습니다.
--       아래 soccer_album* 테이블 4개 + soccer-album 버킷만 새로 만듭니다.
--
-- 실행 방법: Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run
-- 여러 번 실행해도 안전하도록 idempotent 하게 작성했습니다.

-- 1) 경기 앨범 ---------------------------------------------------------------
create table if not exists public.soccer_albums (
  id          text primary key,
  title       text not null,
  description text not null default '',
  likes       integer not null default 0,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  constraint soccer_albums_id_len check (char_length(id) between 1 and 60),
  constraint soccer_albums_title_len check (char_length(title) between 1 and 80),
  constraint soccer_albums_description_len check (char_length(description) <= 300),
  constraint soccer_albums_likes_range check (likes between 0 and 1000000)
);

-- 2) 앨범 사진 (Storage soccer-album 버킷의 객체를 가리킴) ---------------------
create table if not exists public.soccer_album_photos (
  id           text primary key,
  album_id     text not null references public.soccer_albums(id) on delete cascade,
  author       text not null,
  storage_path text not null,
  public_url   text not null,
  time_label   text not null default '',
  created_at   timestamptz not null default now(),
  constraint soccer_album_photos_id_len check (char_length(id) between 1 and 60),
  constraint soccer_album_photos_author_len check (char_length(author) between 1 and 40),
  constraint soccer_album_photos_path_len check (char_length(storage_path) between 1 and 300),
  constraint soccer_album_photos_url_len check (char_length(public_url) between 1 and 500),
  constraint soccer_album_photos_time_len check (char_length(time_label) <= 40)
);
create index if not exists soccer_album_photos_album_idx
  on public.soccer_album_photos (album_id, created_at asc);

-- 3) 앨범 영상 (외부 링크 kind='link' / 짧은 영상 파일 kind='file') ------------
create table if not exists public.soccer_album_videos (
  id           text primary key,
  album_id     text not null references public.soccer_albums(id) on delete cascade,
  author       text not null,
  kind         text not null check (kind in ('link', 'file')),
  url          text not null,
  storage_path text,
  time_label   text not null default '',
  created_at   timestamptz not null default now(),
  constraint soccer_album_videos_id_len check (char_length(id) between 1 and 60),
  constraint soccer_album_videos_author_len check (char_length(author) between 1 and 40),
  constraint soccer_album_videos_url_len check (char_length(url) between 1 and 500),
  constraint soccer_album_videos_path_len check (storage_path is null or char_length(storage_path) <= 300),
  constraint soccer_album_videos_time_len check (char_length(time_label) <= 40)
);
create index if not exists soccer_album_videos_album_idx
  on public.soccer_album_videos (album_id, created_at asc);

-- 4) 앨범 후기 · 감사 나눔 ----------------------------------------------------
create table if not exists public.soccer_album_reviews (
  id         text primary key,
  album_id   text not null references public.soccer_albums(id) on delete cascade,
  author     text not null,
  text       text not null,
  time_label text not null default '',
  created_at timestamptz not null default now(),
  constraint soccer_album_reviews_id_len check (char_length(id) between 1 and 60),
  constraint soccer_album_reviews_author_len check (char_length(author) between 1 and 40),
  constraint soccer_album_reviews_text_len check (char_length(text) between 1 and 300),
  constraint soccer_album_reviews_time_len check (char_length(time_label) <= 40)
);
create index if not exists soccer_album_reviews_album_idx
  on public.soccer_album_reviews (album_id, created_at asc);

-- 5) RLS: anon/authenticated 직접 접근 차단, 서버(service_role / secret key)만 접근
alter table public.soccer_albums        enable row level security;
alter table public.soccer_album_photos  enable row level security;
alter table public.soccer_album_videos  enable row level security;
alter table public.soccer_album_reviews enable row level security;

revoke all on table public.soccer_albums        from anon, authenticated;
revoke all on table public.soccer_album_photos  from anon, authenticated;
revoke all on table public.soccer_album_videos  from anon, authenticated;
revoke all on table public.soccer_album_reviews from anon, authenticated;

grant select, insert, update, delete on table public.soccer_albums        to service_role;
grant select, insert, update, delete on table public.soccer_album_photos  to service_role;
grant select, insert, update, delete on table public.soccer_album_videos  to service_role;
grant select, insert, update, delete on table public.soccer_album_reviews to service_role;

-- 6) 좋아요 원자적 증가 함수 (service_role 전용)
create or replace function public.soccer_album_increment_likes(p_album_id text)
returns setof public.soccer_albums
language sql
security definer
set search_path = public
as $$
  update public.soccer_albums
     set likes = likes + 1
   where id = p_album_id
  returning *;
$$;
revoke all on function public.soccer_album_increment_likes(text) from public, anon, authenticated;
grant execute on function public.soccer_album_increment_likes(text) to service_role;

-- 7) Storage 버킷: 공개 읽기(사진·영상 표시용), 3MB 제한, 이미지·짧은 영상만
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'soccer-album', 'soccer-album', true, 3145728,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime']
)
on conflict (id) do update
  set public = true,
      file_size_limit = 3145728,
      allowed_mime_types = excluded.allowed_mime_types;

-- 8) 초기 시드: 앨범이 하나도 없을 때만 최근 두 경기 앨범을 만든다.
--    사진·영상·후기는 비워 둔다(가짜 사진·가짜 후기 없음).
insert into public.soccer_albums (id, title, description, likes, sort_order, created_at)
select v.id, v.title, v.description, 0, v.sort_order, now()
from (values
  ('a1', '1/2(토) 오늘의 경기', '무학여고 운동장 · 경기 사진과 영상을 올리고 함께 나눠 보세요', 0),
  ('a2', '12/26(토) 지난주 교제', '지난 경기 사진·영상과 따뜻한 후기를 남겨 보세요', 1)
) as v(id, title, description, sort_order)
where not exists (select 1 from public.soccer_albums);

-- PostgREST 스키마 캐시 새로고침
notify pgrst, 'reload schema';
