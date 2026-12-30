/**
 * GET  /api/album — 모든 경기 앨범(사진·영상·후기 포함) 최신 목록
 * POST /api/album — { action, ... }
 *   create_album   { title, desc? }
 *   like_album     { albumId }
 *   add_review     { albumId, author, text }
 *   add_video_link { albumId, author, url }
 *   add_photo      { albumId, author, dataUrl }  (압축된 JPEG/PNG/WebP base64, 원본 2MB 이하)
 *   add_video      { albumId, author, dataUrl }  (짧은 mp4/webm/mov base64, 원본 1.6MB 이하)
 *   delete_photo   { id, pin? }   ← 관리자 PIN(SOCCER_ADMIN_PIN)이 설정되어 있으면 PIN 검증
 *   delete_video   { id, pin? }
 *   delete_review  { id, pin? }
 *
 * 작성자 이름(author)은 필수입니다. 비어 있으면 400 AUTHOR_REQUIRED를 돌려주며
 * 어떤 기본 이름으로도 대신 저장하지 않습니다.
 * 사진·짧은 영상 파일은 서버(service_role)가 Storage 버킷 `soccer-album`에 올리고,
 * 공개 URL은 DB(soccer_album_photos.public_url / soccer_album_videos.url)에 저장합니다.
 * 응답: { ok:true, albums:[…], photo | video | review | album? }
 */
const sb = require('./_supabase');
const {
  json, dbError, parseBodyOr400, cleanText, makeId, kstTimeLabel, pinStatus
} = require('./_soccer');

const BUCKET = 'soccer-album';
const MAX_BODY_BYTES = 3200000;                     // Vercel 4.5MB 한도 안쪽(사진 base64 약 2.8MB까지)
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;            // 사진 원본(디코딩 후) 최대 2MB
const MAX_PHOTO_DATAURL = 2800000;                  // dataUrl 문자열 최대 길이
const MAX_VIDEO_BYTES = Math.floor(1.6 * 1024 * 1024); // 짧은 영상 원본 최대 1.6MB
const MAX_VIDEO_DATAURL = 2400000;                  // 영상 dataUrl 문자열 최대 길이
const MAX_TITLE = 80;
const MAX_DESC = 300;
const MAX_AUTHOR = 30;
const MAX_REVIEW = 300;
const MAX_URL = 500;

const ACTIONS = [
  'create_album', 'like_album', 'add_review', 'add_video_link',
  'add_photo', 'add_video', 'delete_photo', 'delete_video', 'delete_review'
];

// ---------- DB 행 → API 형태 ----------
function mapAlbumBase(r) {
  const x = r || {};
  return {
    id: String(x.id || ''),
    title: String(x.title || ''),
    desc: String(x.description || ''),
    likes: Number(x.likes) || 0,
    createdAt: x.created_at || null
  };
}
function mapAlbumPhoto(r) {
  const x = r || {};
  return {
    id: String(x.id || ''),
    albumId: String(x.album_id || ''),
    author: String(x.author || ''),
    url: String(x.public_url || x.url || ''),
    time: x.time_label || '',
    createdAt: x.created_at || null
  };
}
function mapAlbumVideo(r) {
  const x = r || {};
  return {
    id: String(x.id || ''),
    albumId: String(x.album_id || ''),
    author: String(x.author || ''),
    kind: x.kind === 'file' ? 'file' : 'link',
    url: String(x.url || ''),
    time: x.time_label || '',
    createdAt: x.created_at || null
  };
}
function mapAlbumReview(r) {
  const x = r || {};
  return {
    id: String(x.id || ''),
    albumId: String(x.album_id || ''),
    author: String(x.author || ''),
    text: String(x.text || ''),
    time: x.time_label || '',
    createdAt: x.created_at || null
  };
}

function arr(x) { return Array.isArray(x) ? x : []; }

function buildAlbumList(albumRows, photoRows, videoRows, reviewRows) {
  const group = (rows) => {
    const m = new Map();
    rows.forEach((r) => {
      const k = String(r.album_id || '');
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    });
    return m;
  };
  const pm = group(photoRows), vm = group(videoRows), rm = group(reviewRows);
  return albumRows.map((a) => Object.assign(mapAlbumBase(a), {
    photos: (pm.get(String(a.id)) || []).map(mapAlbumPhoto),
    videos: (vm.get(String(a.id)) || []).map(mapAlbumVideo),
    reviews: (rm.get(String(a.id)) || []).map(mapAlbumReview)
  }));
}

async function buildAlbums(opts = {}) {
  const [a, p, v, r] = await Promise.all([
    sb.listAlbums(opts), sb.listAlbumPhotos(opts), sb.listAlbumVideos(opts), sb.listAlbumReviews(opts)
  ]);
  const failed = [a, p, v, r].find((x) => !x.ok);
  if (failed) return { ok: false, status: failed.status, error: failed.error };
  return { ok: true, albums: buildAlbumList(arr(a.data), arr(p.data), arr(v.data), arr(r.data)) };
}

async function finish(res, extra) {
  const built = await buildAlbums();
  if (!built.ok) return dbError(res, built);
  return json(res, 200, Object.assign({ ok: true, albums: built.albums }, extra || {}));
}

// ---------- 입력 검증 도구 ----------
function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:([a-z0-9.+\/-]+);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  const declared = m[1].toLowerCase();
  const b64 = m[2].replace(/[\r\n]/g, '');
  if (!b64) return null;
  let buf;
  try { buf = Buffer.from(b64, 'base64'); } catch (e) { return null; }
  if (!buf || !buf.length) return null;
  return { declared, buf };
}

// 파일 앞부분(매직 바이트)으로 진짜 이미지/영상인지 확인
function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}
function sniffVideo(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const major = buf.toString('ascii', 8, 12);
    if (major === 'qt  ') return { mime: 'video/quicktime', ext: 'mov' };
    return { mime: 'video/mp4', ext: 'mp4' };
  }
  if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) return { mime: 'video/webm', ext: 'webm' };
  return null;
}

function isHttpUrl(s) {
  if (!s || s.length > MAX_URL) return false;
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch (e) { return false; }
}

function bad(res, status, error, message) {
  return json(res, status, { ok: false, error, message });
}

async function requireAlbum(res, albumId) {
  if (!albumId) {
    bad(res, 400, 'ALBUM_ID_REQUIRED', '어느 경기 앨범에 올릴지 선택해 주세요.');
    return null;
  }
  const r = await sb.getAlbum(albumId);
  if (!r.ok) { dbError(res, r); return null; }
  const row = sb.firstRow(r);
  if (!row) {
    bad(res, 404, 'ALBUM_NOT_FOUND', '앨범을 찾을 수 없어요. 새로고침 후 다시 시도해 주세요.');
    return null;
  }
  return row;
}

module.exports = async (req, res) => {
  // ── GET: 전체 앨범 목록 ────────────────────────────────────────
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (!sb.isConfigured()) {
      return bad(res, 503, 'DB_NOT_CONFIGURED', '실시간 공유 DB가 아직 연결되지 않았어요.');
    }
    const built = await buildAlbums();
    if (!built.ok) return dbError(res, built);
    if (req.method === 'HEAD') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end();
      return;
    }
    return json(res, 200, built);
  }

  if (req.method !== 'POST') {
    return json(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'GET·POST만 지원합니다.' }, { Allow: 'GET, POST' });
  }

  const body = await parseBodyOr400(req, res, {
    limit: MAX_BODY_BYTES,
    tooLargeMessage: '올리려는 파일이 너무 커요. 사진은 장수를 나눠 올리고, 영상은 링크로 올려 주세요.'
  });
  if (!body) return;

  const action = String(body.action || '').trim();
  if (!ACTIONS.includes(action)) {
    return bad(res, 400, 'UNKNOWN_ACTION', '알 수 없는 작업이에요.');
  }
  if (!sb.isConfigured()) {
    return bad(res, 503, 'DB_NOT_CONFIGURED', '실시간 공유 DB가 아직 연결되지 않았어요.');
  }

  // 삭제는 관리자 PIN이 설정되어 있으면 PIN이 맞아야 합니다(api/manage.js와 동일).
  if (action.indexOf('delete_') === 0) {
    const pin = pinStatus(req, body);
    if (pin.required && !pin.ok) {
      return bad(res, 401, 'INVALID_PIN', '관리자 PIN이 올바르지 않아요.');
    }
  }

  const now = new Date();
  const timeLabel = kstTimeLabel(now);

  // ── 새 경기 앨범 만들기 ────────────────────────────────────────
  if (action === 'create_album') {
    const title = cleanText(body.title, MAX_TITLE);
    if (!title) return bad(res, 400, 'TITLE_REQUIRED', '새 경기 앨범 제목을 입력해 주세요.');
    const desc = cleanText(body.desc !== undefined ? body.desc : body.description, MAX_DESC);
    const row = {
      id: makeId('a'),
      title,
      description: desc,
      likes: 0,
      sort_order: 0,
      created_at: now.toISOString()
    };
    const ins = await sb.insertAlbum(row);
    if (!ins.ok) return dbError(res, ins);
    return finish(res, { album: mapAlbumBase(sb.firstRow(ins) || row) });
  }

  // ── 좋아요 +1 ────────────────────────────────────────────────
  if (action === 'like_album') {
    const albumId = cleanText(body.albumId || body.album_id, 60);
    const album = await requireAlbum(res, albumId);
    if (!album) return;
    let updated = null;
    const rpc = await sb.incrementAlbumLikes(albumId);
    if (rpc.ok) updated = sb.firstRow(rpc);
    if (!updated) {
      // 원자적 DB 함수가 없을 때의 대체 경로(읽고 +1 저장)
      const patch = await sb.updateAlbumLikes(albumId, (Number(album.likes) || 0) + 1);
      if (!patch.ok) return dbError(res, patch);
      updated = sb.firstRow(patch) || album;
    }
    return finish(res, { album: mapAlbumBase(updated) });
  }

  // ── 경기 후기 등록 ────────────────────────────────────────────
  if (action === 'add_review') {
    const albumId = cleanText(body.albumId || body.album_id, 60);
    const author = cleanText(body.author, MAX_AUTHOR);
    const text = cleanText(body.text, MAX_REVIEW);
    if (!author) return bad(res, 400, 'AUTHOR_REQUIRED', '작성자 이름을 입력해 주세요.');
    if (!text) return bad(res, 400, 'TEXT_REQUIRED', '후기 내용을 입력해 주세요.');
    const album = await requireAlbum(res, albumId);
    if (!album) return;
    const row = {
      id: makeId('r'),
      album_id: albumId,
      author,
      text,
      time_label: timeLabel,
      created_at: now.toISOString()
    };
    const ins = await sb.insertAlbumReview(row);
    if (!ins.ok) return dbError(res, ins);
    return finish(res, { review: mapAlbumReview(sb.firstRow(ins) || row) });
  }

  // ── 긴 영상 링크 등록 ─────────────────────────────────────────
  if (action === 'add_video_link') {
    const albumId = cleanText(body.albumId || body.album_id, 60);
    const author = cleanText(body.author, MAX_AUTHOR);
    const url = cleanText(body.url, MAX_URL);
    if (!author) return bad(res, 400, 'AUTHOR_REQUIRED', '작성자 이름을 입력해 주세요.');
    if (!isHttpUrl(url)) return bad(res, 400, 'INVALID_URL', 'https:// 로 시작하는 영상 링크를 넣어 주세요.');
    const album = await requireAlbum(res, albumId);
    if (!album) return;
    const row = {
      id: makeId('v'),
      album_id: albumId,
      author,
      kind: 'link',
      url,
      storage_path: null,
      time_label: timeLabel,
      created_at: now.toISOString()
    };
    const ins = await sb.insertAlbumVideo(row);
    if (!ins.ok) return dbError(res, ins);
    return finish(res, { video: mapAlbumVideo(sb.firstRow(ins) || row) });
  }

  // ── 사진 업로드 (압축된 base64 이미지 → Storage soccer-album) ──
  if (action === 'add_photo') {
    const albumId = cleanText(body.albumId || body.album_id, 60);
    const author = cleanText(body.author, MAX_AUTHOR);
    if (!author) return bad(res, 400, 'AUTHOR_REQUIRED', '작성자 이름을 입력해 주세요.');
    if (typeof body.dataUrl !== 'string' || !body.dataUrl) {
      return bad(res, 400, 'PHOTO_REQUIRED', '올릴 사진이 없어요.');
    }
    if (body.dataUrl.length > MAX_PHOTO_DATAURL) {
      return bad(res, 413, 'PHOTO_TOO_LARGE', '사진 한 장이 너무 커요. 사진을 조금 더 줄여서 다시 올려 주세요.');
    }
    const parsed = parseDataUrl(body.dataUrl);
    if (!parsed) return bad(res, 400, 'INVALID_IMAGE', '사진 형식을 읽을 수 없어요.');
    if (parsed.declared.indexOf('image/') !== 0) {
      return bad(res, 415, 'UNSUPPORTED_MEDIA_TYPE', '사진 파일만 올릴 수 있어요.');
    }
    if (parsed.buf.length > MAX_PHOTO_BYTES) {
      return bad(res, 413, 'PHOTO_TOO_LARGE', '사진 한 장은 2MB 이하만 올릴 수 있어요.');
    }
    const kind = sniffImage(parsed.buf);
    if (!kind) return bad(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'JPG·PNG·WebP 사진만 올릴 수 있어요.');

    const album = await requireAlbum(res, albumId);
    if (!album) return;

    const id = makeId('p');
    const objectPath = `${albumId}/${id}.${kind.ext}`;
    const up = await sb.uploadObject(BUCKET, objectPath, parsed.buf, kind.mime);
    if (!up.ok) return dbError(res, up);

    const row = {
      id,
      album_id: albumId,
      author,
      storage_path: objectPath,
      public_url: sb.publicObjectUrl(BUCKET, objectPath),
      time_label: timeLabel,
      created_at: now.toISOString()
    };
    const ins = await sb.insertAlbumPhoto(row);
    if (!ins.ok) {
      // DB 기록에 실패하면 방금 올린 Storage 객체를 정리합니다.
      await sb.deleteObject(BUCKET, objectPath);
      return dbError(res, ins);
    }
    return finish(res, { photo: mapAlbumPhoto(sb.firstRow(ins) || row) });
  }

  // ── 짧은 영상 업로드 (1.5MB 이하 mp4/webm/mov → Storage) ──────
  if (action === 'add_video') {
    const albumId = cleanText(body.albumId || body.album_id, 60);
    const author = cleanText(body.author, MAX_AUTHOR);
    if (!author) return bad(res, 400, 'AUTHOR_REQUIRED', '작성자 이름을 입력해 주세요.');
    if (typeof body.dataUrl !== 'string' || !body.dataUrl) {
      return bad(res, 400, 'VIDEO_REQUIRED', '올릴 영상이 없어요.');
    }
    const tooBigMsg = '짧은 영상은 1.5MB 이하만 올릴 수 있어요. 긴 영상은 유튜브/구글포토 링크로 올려 주세요.';
    if (body.dataUrl.length > MAX_VIDEO_DATAURL) return bad(res, 413, 'VIDEO_TOO_LARGE', tooBigMsg);
    const parsed = parseDataUrl(body.dataUrl);
    if (!parsed) return bad(res, 400, 'INVALID_VIDEO', '영상 형식을 읽을 수 없어요.');
    if (parsed.declared.indexOf('video/') !== 0) {
      return bad(res, 415, 'UNSUPPORTED_MEDIA_TYPE', '영상 파일만 올릴 수 있어요.');
    }
    if (parsed.buf.length > MAX_VIDEO_BYTES) return bad(res, 413, 'VIDEO_TOO_LARGE', tooBigMsg);
    const kind = sniffVideo(parsed.buf);
    if (!kind) return bad(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'mp4·webm·mov 영상만 올릴 수 있어요.');

    const album = await requireAlbum(res, albumId);
    if (!album) return;

    const id = makeId('v');
    const objectPath = `${albumId}/${id}.${kind.ext}`;
    const up = await sb.uploadObject(BUCKET, objectPath, parsed.buf, kind.mime);
    if (!up.ok) return dbError(res, up);

    const row = {
      id,
      album_id: albumId,
      author,
      kind: 'file',
      url: sb.publicObjectUrl(BUCKET, objectPath),
      storage_path: objectPath,
      time_label: timeLabel,
      created_at: now.toISOString()
    };
    const ins = await sb.insertAlbumVideo(row);
    if (!ins.ok) {
      await sb.deleteObject(BUCKET, objectPath);
      return dbError(res, ins);
    }
    return finish(res, { video: mapAlbumVideo(sb.firstRow(ins) || row) });
  }

  // ── 관리자: 사진 삭제 (Storage 객체도 함께) ───────────────────
  if (action === 'delete_photo') {
    const id = cleanText(body.id, 60);
    if (!id) return bad(res, 400, 'ID_REQUIRED', '삭제할 사진을 찾을 수 없어요.');
    const cur = await sb.getAlbumPhoto(id);
    if (!cur.ok) return dbError(res, cur);
    const row = sb.firstRow(cur);
    if (!row) return bad(res, 404, 'PHOTO_NOT_FOUND', '이미 삭제된 사진이에요.');
    const del = await sb.deleteAlbumPhoto(id);
    if (!del.ok) return dbError(res, del);
    if (row.storage_path) await sb.deleteObject(BUCKET, row.storage_path);
    return finish(res, { deleted: id, kind: 'photo' });
  }

  // ── 관리자: 영상 삭제 (파일 영상이면 Storage 객체도 함께) ──────
  if (action === 'delete_video') {
    const id = cleanText(body.id, 60);
    if (!id) return bad(res, 400, 'ID_REQUIRED', '삭제할 영상을 찾을 수 없어요.');
    const cur = await sb.getAlbumVideo(id);
    if (!cur.ok) return dbError(res, cur);
    const row = sb.firstRow(cur);
    if (!row) return bad(res, 404, 'VIDEO_NOT_FOUND', '이미 삭제된 영상이에요.');
    const del = await sb.deleteAlbumVideo(id);
    if (!del.ok) return dbError(res, del);
    if (row.storage_path) await sb.deleteObject(BUCKET, row.storage_path);
    return finish(res, { deleted: id, kind: 'video' });
  }

  // ── 관리자: 후기 삭제 ────────────────────────────────────────
  if (action === 'delete_review') {
    const id = cleanText(body.id, 60);
    if (!id) return bad(res, 400, 'ID_REQUIRED', '삭제할 후기를 찾을 수 없어요.');
    const cur = await sb.getAlbumReview(id);
    if (!cur.ok) return dbError(res, cur);
    const row = sb.firstRow(cur);
    if (!row) return bad(res, 404, 'REVIEW_NOT_FOUND', '이미 삭제된 후기예요.');
    const del = await sb.deleteAlbumReview(id);
    if (!del.ok) return dbError(res, del);
    return finish(res, { deleted: id, kind: 'review' });
  }

  return bad(res, 400, 'UNKNOWN_ACTION', '알 수 없는 작업이에요.');
};

module.exports._test = { parseDataUrl, sniffImage, sniffVideo, isHttpUrl, buildAlbumList };
