/**
 * api/_soccer.js
 * 토요 축구교제 API 공통 도구 — 한국 시간(Asia/Seoul) 날짜 계산, 입력 정리(XSS-safe),
 * DB 행 ↔ 프론트엔드 상태 변환, 전체 상태 조회(buildState), 관리자 PIN 검증.
 * 외부 패키지 0개 (node:crypto만 사용).
 */

const crypto = require('node:crypto');
const sb = require('./_supabase');

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];
const POSITIONS = ['올라운드', 'FW', 'MF', 'DF', 'GK'];
const STATUSES = ['going', 'maybe', 'no'];

const DEFAULT_NOTICE = {
  time: '오전 10:00 ~ 13:00',
  place: '무학여고 운동장 (9:50 집결)',
  gear: '풋살화/운동화, 물, 따뜻한 겉옷',
  warmMsg: '오늘 기온이 1도 안팎으로 쌀쌀합니다. 승부보다 서로의 안부를 묻고, 다치지 않게 웃으며 뛰는 교제 시간이 되길 소망해요 🙏',
  balance: 19101
};

// 공개판 기본 샘플 명단(가명 · 개인정보 없음). 스태프 모드 [기본 샘플 복원]에서만 사용합니다.
const SAMPLE_MEMBERS = [
  { id: 'm1', name: '김민수', role: '스태프', pos: '올라운드', status: 'going', total: 12, streak: 4, welcome: false, note: '스태프 · 총무' },
  { id: 'm2', name: '박지훈', role: '스태프', pos: 'MF', status: 'going', total: 9, streak: 3, welcome: false, note: '스태프 · 진행' },
  { id: 'm3', name: '이서준', role: '멤버', pos: 'FW', status: 'going', total: 11, streak: 5, welcome: false, note: '' },
  { id: 'm4', name: '최도현', role: '멤버', pos: 'DF', status: 'going', total: 8, streak: 3, welcome: false, note: '' },
  { id: 'm5', name: '정우진', role: '멤버', pos: 'MF', status: 'going', total: 6, streak: 2, welcome: false, note: '' },
  { id: 'm6', name: '강현우', role: '멤버', pos: 'DF', status: 'going', total: 4, streak: 1, welcome: false, note: '' },
  { id: 'm7', name: '조성민', role: '멤버', pos: 'FW', status: 'going', total: 3, streak: 1, welcome: false, note: '' },
  { id: 'm8', name: '윤태호', role: '멤버', pos: 'GK', status: 'going', total: 2, streak: 1, welcome: false, note: '' },
  { id: 'm9', name: '장민재', role: '멤버', pos: 'DF', status: 'going', total: 5, streak: 2, welcome: false, note: '' },
  { id: 'm10', name: '임재현', role: '멤버', pos: '올라운드', status: 'going', total: 1, streak: 1, welcome: true, note: '새가족 · 이번 주 처음 와요' },
  { id: 'm11', name: '한지우', role: '멤버', pos: 'MF', status: 'maybe', total: 7, streak: 0, welcome: false, note: '' },
  { id: 'm12', name: '오세훈', role: '멤버', pos: 'DF', status: 'maybe', total: 2, streak: 0, welcome: false, note: '' },
  { id: 'm13', name: '서준혁', role: '멤버', pos: '올라운드', status: 'maybe', total: 1, streak: 0, welcome: false, note: '' },
  { id: 'm14', name: '신동현', role: '멤버', pos: 'FW', status: 'going', total: 10, streak: 3, welcome: false, note: '' },
  { id: 'm15', name: '권유준', role: '멤버', pos: 'MF', status: 'going', total: 3, streak: 1, welcome: false, note: '' },
  { id: 'm16', name: '황시우', role: '멤버', pos: 'DF', status: 'no', total: 5, streak: 0, welcome: false, note: '' },
  { id: 'm17', name: '안도윤', role: '멤버', pos: 'DF', status: 'going', total: 2, streak: 1, welcome: false, note: '' },
  { id: 'm18', name: '송현준', role: '멤버', pos: 'GK', status: 'no', total: 3, streak: 0, welcome: false, note: '' },
  { id: 'm19', name: '배지호', role: '멤버', pos: '올라운드', status: 'going', total: 1, streak: 1, welcome: false, note: '' },
  { id: 'm20', name: '남윤서', role: '멤버', pos: '올라운드', status: 'going', total: 1, streak: 1, welcome: true, note: '새가족 · 다음 주도 함께해요' }
];

// ---------- 한국 시간(Asia/Seoul) 날짜 ----------
function pad2(n) { return String(n).padStart(2, '0'); }
function isoOf(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }
function validYMD(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return isoOf(y, m, d);
}
function kstYMD(now = new Date()) {
  const k = new Date(now.getTime() + KST_OFFSET_MS);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate(), dow: k.getUTCDay() };
}
function isoParts(iso) {
  const p = String(iso || '').split('-').map(Number);
  return { y: p[0], m: p[1], d: p[2] };
}
function addDaysISO(iso, days) {
  const p = isoParts(iso);
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
function weekdayOfISO(iso) {
  const p = isoParts(iso);
  return WEEKDAYS_KO[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
}
function shortLabel(iso) {
  const p = isoParts(iso);
  return `${p.m}/${p.d}(${weekdayOfISO(iso)})`;
}
function fullLabel(iso) {
  const p = isoParts(iso);
  return `${p.y}년 ${p.m}월 ${p.d}일 (${weekdayOfISO(iso)})`;
}
function getKstTodayISO(now = new Date()) {
  const t = kstYMD(now);
  return isoOf(t.y, t.m, t.d);
}
// 일~금요일이면 다가오는 토요일, 토요일 당일이면 오늘(토요일)
function getNextSaturday(now = new Date()) {
  const t = kstYMD(now);
  const add = (6 - t.dow + 7) % 7;
  const iso = addDaysISO(isoOf(t.y, t.m, t.d), add);
  return { iso, short: shortLabel(iso), full: fullLabel(iso) };
}
function kstTimeLabel(now = new Date()) {
  const k = new Date(now.getTime() + KST_OFFSET_MS);
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${pad2(k.getUTCHours())}:${pad2(k.getUTCMinutes())}`;
}

// 저장된 날짜 라벨("12/26(토)", "12월 26일 (토)", "2026-12-26")을 ISO로 해석
function parseDateLabelToISO(label, todayISO) {
  const s = String(label || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})[-.\/]\s*(\d{1,2})[-.\/]\s*(\d{1,2})/);
  if (m) return validYMD(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (m) return validYMD(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\s*[\/.]\s*(\d{1,2})/) || s.match(/^(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (!m) return null;
  const mm = +m[1], dd = +m[2];
  const tp = isoParts(todayISO);
  let yy = tp.y;
  if (mm - tp.m > 6) yy = tp.y - 1;
  else if (tp.m - mm > 6) yy = tp.y + 1;
  return validYMD(yy, mm, dd);
}

// ---------- 입력 정리 (XSS-safe) ----------
function cleanText(value, max = 100, opts = {}) {
  let s = String(value === null || value === undefined ? '' : value);
  // HTML 태그 형태(<b>, </script> 등)는 통째로 제거하고, 제어문자도 정리합니다.
  s = s.replace(/<\s*\/?\s*[a-zA-Z][^>]*>/g, ' ');
  if (opts.multiline) {
    s = s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ');
    s = s.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n');
  } else {
    s = s.replace(/[\s\u0000-\u001F\u007F]+/g, ' ');
  }
  s = s.trim();
  if (s.length > max) s = s.slice(0, max).trim();
  return s;
}

function normalizeName(s) {
  return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function safeInt(value, fallback = 0, min = -100000000, max = 100000000) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const r = Math.round(n);
  if (r < min) return min;
  if (r > max) return max;
  return r;
}

function makeId(prefix) {
  const stamp = Date.now().toString(36);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}${stamp}${rand}`;
}

// ---------- DB 행 → API/프론트엔드 형태 ----------
function normalizeNotice(row, now = new Date()) {
  const todayISO = getKstTodayISO(now);
  const next = getNextSaturday(now);
  const src = row && typeof row === 'object' ? row : {};

  let iso = null;
  if (typeof src.date_iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.date_iso)) {
    const p = isoParts(src.date_iso);
    iso = validYMD(p.y, p.m, p.d);
  }
  if (!iso) iso = parseDateLabelToISO(src.date_label, todayISO);

  let dateISO, dateLabel, dateManual;
  if (!iso || iso < todayISO) {
    dateISO = next.iso;
    dateLabel = next.short;
    dateManual = false;
  } else {
    dateISO = iso;
    dateLabel = (typeof src.date_label === 'string' && src.date_label.trim()) ? cleanText(src.date_label, 40) : shortLabel(iso);
    dateManual = Boolean(src.date_manual);
  }

  const time = src.time === null || src.time === undefined ? DEFAULT_NOTICE.time : cleanText(src.time, 60);
  const place = src.place === null || src.place === undefined ? DEFAULT_NOTICE.place : cleanText(src.place, 120);

  return {
    id: 'current',
    dateLabel,
    dateISO,
    dateManual,
    time: time || DEFAULT_NOTICE.time,
    place: place || DEFAULT_NOTICE.place,
    gear: src.gear === null || src.gear === undefined ? DEFAULT_NOTICE.gear : cleanText(src.gear, 200),
    warmMsg: src.warm_msg === null || src.warm_msg === undefined ? DEFAULT_NOTICE.warmMsg : cleanText(src.warm_msg, 500, { multiline: true }),
    balance: safeInt(src.balance, DEFAULT_NOTICE.balance),
    updatedAt: src.updated_at || null
  };
}

function mapMember(row) {
  const r = row || {};
  return {
    id: String(r.id || ''),
    name: String(r.name || ''),
    role: r.role || '멤버',
    pos: POSITIONS.includes(r.pos) ? r.pos : '올라운드',
    status: STATUSES.includes(r.status) ? r.status : 'none',
    statusWeek: r.status_week || '',
    total: Number(r.total) || 0,
    streak: Number(r.streak) || 0,
    welcome: r.welcome !== false,
    note: r.note || '',
    createdAt: r.created_at || null,
    updatedAt: r.updated_at || null
  };
}

function mapStaff(row) {
  const r = row || {};
  return {
    id: String(r.id || ''),
    name: String(r.name || ''),
    role: r.role || '스태프',
    createdAt: r.created_at || null
  };
}

function mapCheer(row) {
  const r = row || {};
  return {
    id: String(r.id || ''),
    author: String(r.author || '멤버'),
    time: r.time_label || '',
    text: String(r.text || ''),
    createdAt: r.created_at || null
  };
}

// ---------- HTTP 도우미 ----------
function json(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  Object.keys(headers).forEach((k) => res.setHeader(k, headers[k]));
  res.end(text);
}

function dbError(res, r) {
  const notConfigured = !r || r.error === 'SUPABASE_NOT_CONFIGURED';
  return json(res, notConfigured ? 503 : 502, {
    ok: false,
    error: notConfigured ? 'DB_NOT_CONFIGURED' : 'DB_ERROR',
    message: notConfigured
      ? '실시간 공유 DB가 아직 연결되지 않았어요.'
      : '실시간 저장소에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'
  });
}

function readBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      resolve(req.body);
      return;
    }
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      const raw = String(req.body);
      if (!raw) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); } catch (e) { reject(Object.assign(new Error('INVALID_JSON'), { code: 'INVALID_JSON' })); }
      return;
    }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('BODY_TOO_LARGE'), { code: 'BODY_TOO_LARGE' }));
        try { req.destroy(); } catch (e) {}
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) { resolve({}); return; }
      try { resolve(JSON.parse(raw)); } catch (e) { reject(Object.assign(new Error('INVALID_JSON'), { code: 'INVALID_JSON' })); }
    });
    req.on('error', (e) => reject(e));
  });
}

async function parseBodyOr400(req, res, opts = {}) {
  try {
    const body = await readBody(req, opts.limit || 8192);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      json(res, 400, { ok: false, error: 'INVALID_BODY', message: '요청 형식이 올바르지 않아요.' });
      return null;
    }
    return body;
  } catch (e) {
    const tooLarge = e && e.code === 'BODY_TOO_LARGE';
    json(res, tooLarge ? 413 : 400, {
      ok: false,
      error: tooLarge ? 'BODY_TOO_LARGE' : 'INVALID_JSON',
      message: tooLarge ? (opts.tooLargeMessage || '요청 내용이 너무 길어요.') : '요청 형식을 읽을 수 없어요.'
    });
    return null;
  }
}

// ---------- 관리자 PIN ----------
function pinStatus(req, body, env = process.env) {
  const expected = String(env.SOCCER_ADMIN_PIN || '').trim();
  if (!expected) return { required: false, ok: true };
  const given = String((body && body.pin) || (req && req.headers && req.headers['x-soccer-pin']) || '').trim();
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return { required: true, ok: crypto.timingSafeEqual(a, b) };
}

// ---------- 전체 상태 ----------
async function getCurrentWeekISO(now = new Date(), opts = {}) {
  const r = await sb.getNoticeRow(opts);
  if (!r.ok) return { ok: false, status: r.status, error: r.error };
  const row = sb.firstRow(r);
  const weekISO = row ? normalizeNotice(row, now).dateISO : getNextSaturday(now).iso;
  return { ok: true, weekISO };
}

async function buildState(opts = {}) {
  const env = opts.env || process.env;
  const now = opts.now || new Date();
  const [noticeRes, membersRes, staffRes, cheersRes] = await Promise.all([
    sb.getNoticeRow({ env }),
    sb.listMembers({ env }),
    sb.listStaff({ env }),
    sb.listCheers({ env })
  ]);
  const failed = [noticeRes, membersRes, staffRes, cheersRes].find((r) => !r.ok);
  if (failed) return { ok: false, status: failed.status, error: failed.error };

  const noticeRow = sb.firstRow(noticeRes);
  return {
    ok: true,
    serverTime: now.toISOString(),
    todayISO: getKstTodayISO(now),
    autoDate: getNextSaturday(now),
    notice: normalizeNotice(noticeRow, now),
    members: (Array.isArray(membersRes.data) ? membersRes.data : []).map(mapMember),
    staff: (Array.isArray(staffRes.data) ? staffRes.data : []).map(mapStaff),
    cheers: (Array.isArray(cheersRes.data) ? cheersRes.data : []).map(mapCheer),
    adminPinRequired: Boolean(String(env.SOCCER_ADMIN_PIN || '').trim()),
    dbConfigured: true
  };
}

module.exports = {
  KST_OFFSET_MS,
  POSITIONS,
  STATUSES,
  DEFAULT_NOTICE,
  SAMPLE_MEMBERS,
  pad2,
  isoOf,
  validYMD,
  kstYMD,
  isoParts,
  addDaysISO,
  weekdayOfISO,
  shortLabel,
  fullLabel,
  getKstTodayISO,
  getNextSaturday,
  kstTimeLabel,
  parseDateLabelToISO,
  cleanText,
  normalizeName,
  safeInt,
  makeId,
  normalizeNotice,
  mapMember,
  mapStaff,
  mapCheer,
  json,
  dbError,
  readBody,
  parseBodyOr400,
  pinStatus,
  getCurrentWeekISO,
  buildState
};
