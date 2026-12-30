/**
 * api/_supabase.js
 * 가벼운 Supabase REST(PostgREST) 헬퍼 — 외부 패키지 0개, 내장 fetch만 사용합니다.
 * 서버(Vercel Serverless Function) 전용이며 SUPABASE_SERVICE_ROLE_KEY(secret key)로만 접근합니다.
 * 테이블: soccer_members, soccer_notice, soccer_staff, soccer_cheers,
 *        soccer_albums, soccer_album_photos, soccer_album_videos, soccer_album_reviews
 * 스토리지: soccer-album 버킷(공개 읽기)
 *        (pamus_* · openbuild-gallery 테이블/버킷과 무관하며 읽지도 쓰지도 않습니다)
 */

const DEFAULT_TIMEOUT_MS = 8000;

function getConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, key, configured: Boolean(url && key) };
}

function isConfigured(env = process.env) {
  return getConfig(env).configured;
}

function extractError(data, text) {
  if (data && typeof data === 'object') {
    const parts = [data.message, data.details, data.hint, data.code].filter(Boolean);
    if (parts.length) return String(parts.join(' / ')).slice(0, 300);
  }
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

async function rest(path, opts = {}) {
  const {
    env = process.env,
    method = 'GET',
    query = null,
    body = undefined,
    prefer = null,
    timeoutMs = DEFAULT_TIMEOUT_MS
  } = opts;
  const cfg = getConfig(env);
  if (!cfg.configured) {
    return { ok: false, status: 503, data: null, error: 'SUPABASE_NOT_CONFIGURED' };
  }

  let url = `${cfg.url}/rest/v1/${String(path).replace(/^\/+/, '')}`;
  if (query) {
    const qs = new URLSearchParams();
    Object.keys(query).forEach((k) => {
      const v = query[k];
      if (v !== undefined && v !== null) qs.append(k, String(v));
    });
    const s = qs.toString();
    if (s) url += `?${s}`;
  }

  const headers = {
    apikey: cfg.key,
    Authorization: `Bearer ${cfg.key}`,
    Accept: 'application/json'
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal
    });
    const text = await res.text().catch(() => '');
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (e) { data = text; }
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      error: res.ok ? null : extractError(data, text)
    };
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    return {
      ok: false,
      status: aborted ? 504 : 502,
      data: null,
      error: aborted ? 'SUPABASE_TIMEOUT' : 'SUPABASE_UNREACHABLE'
    };
  } finally {
    clearTimeout(timer);
  }
}

function firstRow(r) {
  return Array.isArray(r && r.data) && r.data.length ? r.data[0] : null;
}

// ---------- soccer_notice (단일 행 id='current') ----------
async function getNoticeRow(opts = {}) {
  return rest('soccer_notice', {
    ...opts,
    query: { select: '*', id: 'eq.current', limit: '1' }
  });
}
async function updateNoticeRow(patch, opts = {}) {
  return rest('soccer_notice', {
    ...opts,
    method: 'PATCH',
    query: { id: 'eq.current' },
    prefer: 'return=representation',
    body: patch
  });
}
async function insertNoticeRow(row, opts = {}) {
  return rest('soccer_notice', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}

// ---------- soccer_members ----------
async function listMembers(opts = {}) {
  return rest('soccer_members', {
    ...opts,
    query: { select: '*', order: 'created_at.asc' }
  });
}
async function getMember(id, opts = {}) {
  return rest('soccer_members', {
    ...opts,
    query: { select: '*', id: `eq.${id}`, limit: '1' }
  });
}
async function insertMember(row, opts = {}) {
  return rest('soccer_members', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}
async function insertMembers(rows, opts = {}) {
  return rest('soccer_members', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: rows
  });
}
async function updateMember(id, patch, opts = {}) {
  return rest('soccer_members', {
    ...opts,
    method: 'PATCH',
    query: { id: `eq.${id}` },
    prefer: 'return=representation',
    body: patch
  });
}
async function deleteMember(id, opts = {}) {
  return rest('soccer_members', {
    ...opts,
    method: 'DELETE',
    query: { id: `eq.${id}` },
    prefer: 'return=representation'
  });
}
// 명단 전체 비우기: id가 '__none__'이 아닌 모든 행 (= 사실상 전부)
async function deleteAllMembers(opts = {}) {
  return rest('soccer_members', {
    ...opts,
    method: 'DELETE',
    query: { id: 'neq.__none__' },
    prefer: 'return=representation'
  });
}

// ---------- soccer_staff ----------
async function listStaff(opts = {}) {
  return rest('soccer_staff', {
    ...opts,
    query: { select: '*', order: 'created_at.asc' }
  });
}
async function insertStaff(row, opts = {}) {
  return rest('soccer_staff', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}
async function deleteStaff(id, opts = {}) {
  return rest('soccer_staff', {
    ...opts,
    method: 'DELETE',
    query: { id: `eq.${id}` },
    prefer: 'return=representation'
  });
}

// ---------- soccer_cheers ----------
async function listCheers(opts = {}) {
  return rest('soccer_cheers', {
    ...opts,
    query: { select: '*', order: 'created_at.asc' }
  });
}
async function insertCheer(row, opts = {}) {
  return rest('soccer_cheers', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}

// ---------- soccer_albums ----------
async function listAlbums(opts = {}) {
  return rest('soccer_albums', {
    ...opts,
    query: { select: '*', order: 'sort_order.asc,created_at.desc' }
  });
}
async function getAlbum(id, opts = {}) {
  return rest('soccer_albums', {
    ...opts,
    query: { select: '*', id: `eq.${id}`, limit: '1' }
  });
}
async function insertAlbum(row, opts = {}) {
  return rest('soccer_albums', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}
// 다른 사람의 좋아요와 겹쳐도 빠지지 않도록 DB 함수(update ... set likes = likes + 1)로 원자적 증가
async function incrementAlbumLikes(id, opts = {}) {
  return rest('rpc/soccer_album_increment_likes', {
    ...opts,
    method: 'POST',
    body: { p_album_id: id }
  });
}
// 원자적 함수가 아직 없을 때만 쓰는 대체 경로(읽고 +1 후 저장)
async function updateAlbumLikes(id, likes, opts = {}) {
  return rest('soccer_albums', {
    ...opts,
    method: 'PATCH',
    query: { id: `eq.${id}` },
    prefer: 'return=representation',
    body: { likes }
  });
}

// ---------- soccer_album_photos ----------
async function listAlbumPhotos(opts = {}) {
  return rest('soccer_album_photos', {
    ...opts,
    query: { select: '*', order: 'created_at.asc' }
  });
}
async function getAlbumPhoto(id, opts = {}) {
  return rest('soccer_album_photos', {
    ...opts,
    query: { select: '*', id: `eq.${id}`, limit: '1' }
  });
}
async function insertAlbumPhoto(row, opts = {}) {
  return rest('soccer_album_photos', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}
async function deleteAlbumPhoto(id, opts = {}) {
  return rest('soccer_album_photos', {
    ...opts,
    method: 'DELETE',
    query: { id: `eq.${id}` },
    prefer: 'return=representation'
  });
}

// ---------- soccer_album_videos ----------
async function listAlbumVideos(opts = {}) {
  return rest('soccer_album_videos', {
    ...opts,
    query: { select: '*', order: 'created_at.asc' }
  });
}
async function getAlbumVideo(id, opts = {}) {
  return rest('soccer_album_videos', {
    ...opts,
    query: { select: '*', id: `eq.${id}`, limit: '1' }
  });
}
async function insertAlbumVideo(row, opts = {}) {
  return rest('soccer_album_videos', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}
async function deleteAlbumVideo(id, opts = {}) {
  return rest('soccer_album_videos', {
    ...opts,
    method: 'DELETE',
    query: { id: `eq.${id}` },
    prefer: 'return=representation'
  });
}

// ---------- soccer_album_reviews ----------
async function listAlbumReviews(opts = {}) {
  return rest('soccer_album_reviews', {
    ...opts,
    query: { select: '*', order: 'created_at.asc' }
  });
}
async function getAlbumReview(id, opts = {}) {
  return rest('soccer_album_reviews', {
    ...opts,
    query: { select: '*', id: `eq.${id}`, limit: '1' }
  });
}
async function insertAlbumReview(row, opts = {}) {
  return rest('soccer_album_reviews', {
    ...opts,
    method: 'POST',
    prefer: 'return=representation',
    body: row
  });
}
async function deleteAlbumReview(id, opts = {}) {
  return rest('soccer_album_reviews', {
    ...opts,
    method: 'DELETE',
    query: { id: `eq.${id}` },
    prefer: 'return=representation'
  });
}

// ---------- Storage (bucket: soccer-album) ----------
function encodeStoragePath(objectPath) {
  return String(objectPath).split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

async function uploadObject(bucket, objectPath, buffer, contentType, opts = {}) {
  const { env = process.env, timeoutMs = 20000 } = opts;
  const cfg = getConfig(env);
  if (!cfg.configured) {
    return { ok: false, status: 503, data: null, error: 'SUPABASE_NOT_CONFIGURED' };
  }
  const url = `${cfg.url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeStoragePath(objectPath)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        'Content-Type': contentType,
        'x-upsert': 'false',
        'cache-control': '31536000',
        Accept: 'application/json'
      },
      body: buffer,
      signal: controller.signal
    });
    const text = await res.text().catch(() => '');
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (e) { data = text; }
    }
    return { ok: res.ok, status: res.status, data, error: res.ok ? null : extractError(data, text) };
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    return {
      ok: false,
      status: aborted ? 504 : 502,
      data: null,
      error: aborted ? 'SUPABASE_TIMEOUT' : 'SUPABASE_UNREACHABLE'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function deleteObject(bucket, objectPath, opts = {}) {
  const { env = process.env, timeoutMs = 10000 } = opts;
  const cfg = getConfig(env);
  if (!cfg.configured) {
    return { ok: false, status: 503, data: null, error: 'SUPABASE_NOT_CONFIGURED' };
  }
  const url = `${cfg.url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeStoragePath(objectPath)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    const res = await fetch(url, {
      method: 'DELETE',
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, Accept: 'application/json' },
      signal: controller.signal
    });
    const text = await res.text().catch(() => '');
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (e) { data = text; }
    }
    return { ok: res.ok, status: res.status, data, error: res.ok ? null : extractError(data, text) };
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    return { ok: false, status: aborted ? 504 : 502, data: null, error: aborted ? 'SUPABASE_TIMEOUT' : 'SUPABASE_UNREACHABLE' };
  } finally {
    clearTimeout(timer);
  }
}

function publicObjectUrl(bucket, objectPath, env = process.env) {
  const cfg = getConfig(env);
  if (!cfg.url) return '';
  return `${cfg.url}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodeStoragePath(objectPath)}`;
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  getConfig,
  isConfigured,
  rest,
  firstRow,
  getNoticeRow,
  updateNoticeRow,
  insertNoticeRow,
  listMembers,
  getMember,
  insertMember,
  insertMembers,
  updateMember,
  deleteMember,
  deleteAllMembers,
  listStaff,
  insertStaff,
  deleteStaff,
  listCheers,
  insertCheer,
  listAlbums,
  getAlbum,
  insertAlbum,
  incrementAlbumLikes,
  updateAlbumLikes,
  listAlbumPhotos,
  getAlbumPhoto,
  insertAlbumPhoto,
  deleteAlbumPhoto,
  listAlbumVideos,
  getAlbumVideo,
  insertAlbumVideo,
  deleteAlbumVideo,
  listAlbumReviews,
  getAlbumReview,
  insertAlbumReview,
  deleteAlbumReview,
  encodeStoragePath,
  uploadObject,
  deleteObject,
  publicObjectUrl
};
