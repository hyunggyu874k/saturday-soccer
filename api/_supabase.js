/**
 * api/_supabase.js
 * 가벼운 Supabase REST(PostgREST) 헬퍼 — 외부 패키지 0개, 내장 fetch만 사용합니다.
 * 서버(Vercel Serverless Function) 전용이며 SUPABASE_SERVICE_ROLE_KEY(secret key)로만 접근합니다.
 * 테이블: soccer_members, soccer_notice, soccer_staff, soccer_cheers
 *        (pamus_* · openbuild-gallery 테이블과 무관하며 읽지도 쓰지도 않습니다)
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
  insertCheer
};
