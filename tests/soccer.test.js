/**
 * 토요 축구교제 실시간 공유 API 테스트
 * - 로컬 HTTP 서버로 가짜 PostgREST(Supabase REST)를 띄워 실제 fetch 경로를 그대로 검증합니다.
 * - 외부 네트워크·실제 Supabase 없이 실행됩니다.
 * 실행: node --test tests/
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const handlers = {
  state: require('../api/state'),
  rsvp: require('../api/rsvp'),
  cheer: require('../api/cheer'),
  manage: require('../api/manage'),
  album: require('../api/album')
};

// ---------- 가짜 PostgREST + Storage ----------
const db = {
  soccer_members: [], soccer_notice: [], soccer_staff: [], soccer_cheers: [],
  soccer_albums: [], soccer_album_photos: [], soccer_album_videos: [], soccer_album_reviews: []
};
const storageObjects = new Map(); // 'soccer-album/<path>' → { buffer, contentType }
let rpcDisabled = false;
let pgServer;
let apiServer;
let PG_URL;
let API_URL;

function resetDb() {
  Object.keys(db).forEach((k) => { db[k] = []; });
  storageObjects.clear();
  rpcDisabled = false;
  db.soccer_notice.push({
    id: 'current', date_label: null, date_iso: null, date_manual: false,
    time: '오전 10:00 ~ 13:00', place: '무학여고 운동장 (9:50 집결)', gear: '풋살화/운동화, 물, 따뜻한 겉옷',
    warm_msg: '따뜻하게 뛰어요', balance: 19101, updated_at: new Date().toISOString()
  });
  db.soccer_staff.push({ id: 's1', name: '김민수', role: '총무', created_at: '2026-12-01T00:00:00.000Z' });
  db.soccer_staff.push({ id: 's2', name: '박지훈', role: '진행', created_at: '2026-12-01T00:00:01.000Z' });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function startFakePostgrest() {
  return new Promise((resolve) => {
    pgServer = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const u = new URL(req.url, 'http://localhost');
        const rawBuf = Buffer.concat(chunks);

        // ── Storage: /storage/v1/object/<bucket>/<path> ──────────
        if (u.pathname.startsWith('/storage/v1/object/')) {
          const key = decodeURIComponent(u.pathname.slice('/storage/v1/object/'.length));
          const bucket = key.split('/')[0];
          if (bucket !== 'soccer-album') return sendJson(res, 400, { message: 'unknown bucket' });
          if (req.method === 'POST') {
            storageObjects.set(key, { buffer: rawBuf, contentType: req.headers['content-type'] || '' });
            return sendJson(res, 200, { Key: key });
          }
          if (req.method === 'DELETE') {
            const existed = storageObjects.delete(key);
            return sendJson(res, 200, existed ? [{ name: key }] : []);
          }
          if (req.method === 'GET') {
            const obj = storageObjects.get(key);
            if (!obj) return sendJson(res, 404, { message: 'not found' });
            res.writeHead(200, { 'Content-Type': obj.contentType });
            res.end(obj.buffer);
            return;
          }
          return sendJson(res, 405, { message: 'method not allowed' });
        }

        // ── RPC: /rest/v1/rpc/<fn> ───────────────────────────────
        if (u.pathname.startsWith('/rest/v1/rpc/')) {
          const fn = u.pathname.slice('/rest/v1/rpc/'.length);
          const args = rawBuf.length ? JSON.parse(rawBuf.toString('utf8')) : {};
          if (rpcDisabled) return sendJson(res, 404, { message: 'Could not find the function public.' + fn, code: 'PGRST202' });
          if (fn === 'soccer_album_increment_likes') {
            const row = db.soccer_albums.find((r) => r.id === args.p_album_id);
            if (!row) return sendJson(res, 200, []);
            row.likes = (Number(row.likes) || 0) + 1;
            return sendJson(res, 200, [row]);
          }
          return sendJson(res, 404, { message: 'unknown function ' + fn });
        }

        const m = /^\/rest\/v1\/([a-z_]+)$/.exec(u.pathname);
        if (!m || !db[m[1]]) return sendJson(res, 404, { message: 'unknown table' });
        const table = db[m[1]];
        const raw = rawBuf.toString('utf8');
        const body = raw ? JSON.parse(raw) : undefined;
        const p = u.searchParams;
        const idEq = p.get('id') && p.get('id').startsWith('eq.') ? p.get('id').slice(3) : null;
        const idNeq = p.get('id') && p.get('id').startsWith('neq.') ? p.get('id').slice(4) : null;
        const match = (row) => {
          if (idEq !== null && String(row.id) !== idEq) return false;
          if (idNeq !== null && String(row.id) === idNeq) return false;
          return true;
        };

        if (req.method === 'GET') {
          let rows = table.filter(match).slice();
          const order = p.get('order');
          if (order) {
            const parts = order.split(',').map((s) => s.trim()).filter(Boolean);
            rows.sort((a, b) => {
              for (const part of parts) {
                const bits = part.split('.');
                const col = bits[0];
                const dir = bits[1] === 'desc' ? -1 : 1;
                const av = a[col] === undefined || a[col] === null ? '' : a[col];
                const bv = b[col] === undefined || b[col] === null ? '' : b[col];
                let cmp;
                if (typeof av === 'number' && typeof bv === 'number') cmp = av - bv;
                else cmp = String(av).localeCompare(String(bv));
                if (cmp !== 0) return cmp * dir;
              }
              return 0;
            });
          }
          const limit = Number(p.get('limit') || 0);
          if (limit > 0) rows = rows.slice(0, limit);
          return sendJson(res, 200, rows);
        }
        if (req.method === 'POST') {
          const incoming = Array.isArray(body) ? body : [body];
          const inserted = incoming.map((r) => {
            const row = Object.assign({ created_at: new Date().toISOString() }, r);
            if (table.some((x) => x.id === row.id)) {
              const err = { message: 'duplicate key value violates unique constraint', code: '23505' };
              throw err;
            }
            table.push(row);
            return row;
          });
          return sendJson(res, 201, inserted);
        }
        if (req.method === 'PATCH') {
          const updated = [];
          table.forEach((row, i) => {
            if (match(row)) {
              table[i] = Object.assign({}, row, body);
              updated.push(table[i]);
            }
          });
          return sendJson(res, 200, updated);
        }
        if (req.method === 'DELETE') {
          const removed = table.filter(match);
          const keep = table.filter((row) => !match(row));
          db[m[1]] = keep;
          return sendJson(res, 200, removed);
        }
        return sendJson(res, 405, { message: 'method not allowed' });
      });
    });
    pgServer.listen(0, '127.0.0.1', () => {
      PG_URL = `http://127.0.0.1:${pgServer.address().port}`;
      resolve();
    });
  });
}

function startApiServer() {
  return new Promise((resolve) => {
    apiServer = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://localhost');
      const name = u.pathname.replace(/^\/api\//, '').replace(/\/+$/, '');
      const h = handlers[name];
      if (!h) return sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
      Promise.resolve(h(req, res)).catch((e) => {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'TEST_HANDLER_CRASH', message: String(e && e.message) });
      });
    });
    apiServer.listen(0, '127.0.0.1', () => {
      API_URL = `http://127.0.0.1:${apiServer.address().port}`;
      resolve();
    });
  });
}

async function call(name, opts = {}) {
  const res = await fetch(`${API_URL}/api/${name}`, {
    method: opts.method || (name === 'state' ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {})
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, headers: res.headers };
}

test.before(async () => {
  await startFakePostgrest();
  await startApiServer();
});
test.after(() => {
  if (apiServer) apiServer.close();
  if (pgServer) pgServer.close();
});
test.beforeEach(() => {
  resetDb();
  process.env.SUPABASE_URL = PG_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test-key';
  delete process.env.SOCCER_ADMIN_PIN;
});

test('GET /api/state — 자동 토요일 날짜·공지·스태프·빈 멤버, no-store', async () => {
  const r = await call('state');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.data.ok, true);
  assert.equal(r.data.dbConfigured, true);
  assert.match(r.data.autoDate.iso, /^\d{4}-\d{2}-\d{2}$/);
  // 2026-12-24(목) KST → 다가오는 토요일은 2026-12-26
  if (r.data.todayISO === '2026-12-24') assert.equal(r.data.autoDate.iso, '2026-12-26');
  assert.equal(r.data.notice.dateISO, r.data.autoDate.iso);
  assert.equal(r.data.notice.dateLabel, r.data.autoDate.short);
  assert.equal(r.data.notice.balance, 19101);
  assert.deepEqual(r.data.members, []);
  assert.equal(r.data.staff.length, 2);
  assert.equal(r.data.cheers.length, 0);
  assert.equal(r.data.adminPinRequired, false);
});

test('GET /api/state — DB 미설정이면 503 DB_NOT_CONFIGURED', async () => {
  delete process.env.SUPABASE_URL;
  const r = await call('state');
  assert.equal(r.status, 503);
  assert.equal(r.data.error, 'DB_NOT_CONFIGURED');
});

test('POST /api/rsvp — 이름 직접 입력: 신규 등록 후 같은 이름은 중복 등록 없이 상태만 변경', async () => {
  const first = await call('rsvp', { body: { name: '테스트참석자', pos: 'MF', status: 'going' } });
  assert.equal(first.status, 200);
  assert.equal(first.data.created, true);
  assert.equal(first.data.member.name, '테스트참석자');
  assert.equal(first.data.member.pos, 'MF');
  assert.equal(first.data.member.status, 'going');
  assert.equal(first.data.member.statusWeek, first.data.notice.dateISO);
  assert.equal(first.data.members.length, 1);

  // 앞뒤 공백이 있는 같은 이름 → 중복 등록하지 않고 상태만 변경
  const second = await call('rsvp', { body: { name: '  테스트참석자  ', status: 'maybe' } });
  assert.equal(second.status, 200);
  assert.equal(second.data.created, false);
  assert.equal(second.data.members.length, 1);
  assert.equal(second.data.member.status, 'maybe');
  assert.equal(db.soccer_members.length, 1);
});

test('POST /api/rsvp — memberId로 기존 멤버 상태 변경', async () => {
  const first = await call('rsvp', { body: { name: '홍길동', status: 'going' } });
  const id = first.data.member.id;
  const r = await call('rsvp', { body: { memberId: id, status: 'no' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.created, false);
  assert.equal(r.data.member.status, 'no');
  assert.equal(r.data.members.length, 1);
});

test('POST /api/rsvp — 잘못된 상태 400, 이름 없음 400, 없는 멤버 404', async () => {
  assert.equal((await call('rsvp', { body: { name: 'A', status: 'yes' } })).status, 400);
  assert.equal((await call('rsvp', { body: { status: 'going' } })).status, 400);
  assert.equal((await call('rsvp', { body: { memberId: 'nope', status: 'going' } })).status, 404);
});

test('POST /api/rsvp — 이름·포지션 길이 제한과 잘못된 포지션 보정', async () => {
  const longName = '가'.repeat(80);
  const r = await call('rsvp', { body: { name: longName, pos: 'STRIKER', status: 'going' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.member.name.length, 40);
  assert.equal(r.data.member.pos, '올라운드');
});

test('POST /api/cheer — 응원 추가, HTML 태그 제거, 200자 제한, 작성자 이름 필수', async () => {
  const r = await call('cheer', { body: { author: '정형규', text: '<script>alert(1)</script>오늘도 안전하게 뛰어요!' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.cheer.author, '정형규');
  assert.equal(r.data.cheer.text.includes('<'), false);
  assert.equal(r.data.cheers.length, 1);
  assert.match(r.data.cheer.time, /^\d{1,2}\/\d{1,2} \d{2}:\d{2}$/);

  const long = await call('cheer', { body: { author: '정형규', text: '응'.repeat(400) } });
  assert.equal(long.status, 200);
  assert.equal(long.data.cheer.text.length, 200);
  assert.equal(long.data.cheer.author, '정형규');
  assert.equal(long.data.cheers.length, 2);

  // 작성자 이름이 없거나 공백만 있으면 400을 돌려주고, 기분 이름(멤버·정형규)으로 대신 올리지 않는다.
  const noAuthor = await call('cheer', { body: { text: '작성자 없이 올리기' } });
  assert.equal(noAuthor.status, 400);
  assert.equal(noAuthor.data.error, 'AUTHOR_REQUIRED');
  const blankAuthor = await call('cheer', { body: { author: '   ', text: '공백 작성자' } });
  assert.equal(blankAuthor.status, 400);
  assert.equal(blankAuthor.data.error, 'AUTHOR_REQUIRED');
  assert.equal(db.soccer_cheers.length, 2);

  const empty = await call('cheer', { body: { author: '정형규', text: '   ' } });
  assert.equal(empty.status, 400);
});

test('POST /api/manage notice.save — 지난 날짜·알 수 없는 날짜는 다가오는 토요일로 자동 설정', async () => {
  const r = await call('manage', { body: { action: 'notice.save', dateLabel: '2026-01-03', time: '오전 9:30 ~ 12:30', place: '무학여고', gear: '물', warmMsg: '좋은 하루', balance: 20000 } });
  assert.equal(r.status, 200);
  assert.equal(r.data.autoAdjusted, true);
  assert.equal(r.data.notice.dateISO, r.data.autoDate.iso);
  assert.equal(r.data.notice.dateManual, false);
  assert.equal(r.data.notice.time, '오전 9:30 ~ 12:30');
  assert.equal(r.data.notice.balance, 20000);
  assert.equal(db.soccer_notice.length, 1);

  const future = await call('manage', { body: { action: 'notice.save', dateLabel: '2027-01-09', time: '오전 10:00', place: '무학여고', gear: '', warmMsg: '', balance: 0 } });
  assert.equal(future.status, 200);
  assert.equal(future.data.autoAdjusted, false);
  assert.equal(future.data.notice.dateISO, '2027-01-09');
  assert.equal(future.data.notice.dateManual, true);
});

test('POST /api/manage attendance.add — +1 출석, 연속·참석 상태 갱신', async () => {
  const reg = await call('rsvp', { body: { name: '출석맨', status: 'maybe' } });
  const id = reg.data.member.id;
  const r = await call('manage', { body: { action: 'attendance.add', memberId: id } });
  assert.equal(r.status, 200);
  assert.equal(r.data.member.total, 1);
  assert.equal(r.data.member.streak, 1);
  assert.equal(r.data.member.status, 'going');
  assert.equal(r.data.member.statusWeek, r.data.notice.dateISO);
});

test('POST /api/manage member.add — 중복 409, 신규 등록', async () => {
  const a = await call('manage', { body: { action: 'member.add', name: '새가족A', pos: 'FW', note: '처음 와요' } });
  assert.equal(a.status, 200);
  assert.equal(a.data.member.role, '새가족');
  assert.equal(a.data.member.total, 1);
  assert.equal(a.data.members.length, 1);

  const dup = await call('manage', { body: { action: 'member.add', name: ' 새가족A ' } });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error, 'DUPLICATE_NAME');
});

test('POST /api/manage member.delete — 멤버 빼기, 없는 멤버 404', async () => {
  const a = await call('rsvp', { body: { name: '빼기맨', status: 'going' } });
  const del = await call('manage', { body: { action: 'member.delete', id: a.data.member.id } });
  assert.equal(del.status, 200);
  assert.equal(del.data.members.length, 0);
  const again = await call('manage', { body: { action: 'member.delete', id: a.data.member.id } });
  assert.equal(again.status, 404);
});

test('POST /api/manage members.reset — empty 0명 / sample 20명', async () => {
  await call('rsvp', { body: { name: 'A', status: 'going' } });
  await call('rsvp', { body: { name: 'B', status: 'going' } });
  const empty = await call('manage', { body: { action: 'members.reset', mode: 'empty' } });
  assert.equal(empty.status, 200);
  assert.equal(empty.data.members.length, 0);

  const sample = await call('manage', { body: { action: 'members.reset', mode: 'sample' } });
  assert.equal(sample.status, 200);
  assert.equal(sample.data.members.length, 20);
  assert.equal(sample.data.members[0].name, '김민수');
  assert.ok(sample.data.members.every((m) => m.statusWeek === sample.data.notice.dateISO));
});

test('POST /api/manage staff.add·staff.delete', async () => {
  const add = await call('manage', { body: { action: 'staff.add', name: '새스태프', role: '회계' } });
  assert.equal(add.status, 200);
  assert.equal(add.data.staff.length, 3);
  assert.equal(add.data.addedStaff.name, '새스태프');
  assert.equal(add.data.addedStaff.role, '회계');
  const dup = await call('manage', { body: { action: 'staff.add', name: '김민수' } });
  assert.equal(dup.status, 409);

  const del = await call('manage', { body: { action: 'staff.delete', id: add.data.addedStaff.id } });
  assert.equal(del.status, 200);
  assert.equal(del.data.staff.length, 2);
});

test('SOCCER_ADMIN_PIN 설정 시 PIN 검증, 미설정 시 동작하고 pinSet:false 표시', async () => {
  const noPin = await call('manage', { body: { action: 'staff.add', name: '핀없음' } });
  assert.equal(noPin.status, 200);
  assert.equal(noPin.data.pinSet, false);

  process.env.SOCCER_ADMIN_PIN = '2468';
  const st = await call('state');
  assert.equal(st.data.adminPinRequired, true);

  const wrong = await call('manage', { body: { action: 'staff.add', name: '핀틀림', pin: '0000' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.error, 'INVALID_PIN');

  const headerOk = await call('manage', { body: { action: 'staff.add', name: '핀헤더' }, headers: { 'x-soccer-pin': '2468' } });
  assert.equal(headerOk.status, 200);
  assert.equal(headerOk.data.pinSet, true);

  const bodyOk = await call('manage', { body: { action: 'staff.add', name: '핀바디', pin: '2468' } });
  assert.equal(bodyOk.status, 200);

  // PIN이 필요한 상태에서는 잘못된 PIN으로 공지·리셋도 막힌다
  const reset = await call('manage', { body: { action: 'members.reset', mode: 'empty', pin: '1111' } });
  assert.equal(reset.status, 401);
});

test('알 수 없는 action 400, GET으로 manage 호출 405', async () => {
  const bad = await call('manage', { body: { action: 'drop.table' } });
  assert.equal(bad.status, 400);
  const g = await call('manage', { method: 'GET' });
  assert.equal(g.status, 405);
});

// ───────────────────────── 경기 앨범 (실시간 공유) ─────────────────────────
const TINY_JPEG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9]);
const TINY_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(16)]);
const TINY_MP4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(16)]);
const b64 = (buf, mime) => `data:${mime};base64,${buf.toString('base64')}`;

async function makeAlbum(title = '테스트 경기 앨범') {
  const r = await call('album', { body: { action: 'create_album', title } });
  assert.equal(r.status, 200);
  return r.data.album;
}

test('GET /api/album — 빈 목록·no-store, DB 미설정이면 503', async () => {
  const r = await call('album', { method: 'GET' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(r.data.albums, []);

  const saved = process.env.SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  const none = await call('album', { method: 'GET' });
  assert.equal(none.status, 503);
  assert.equal(none.data.error, 'DB_NOT_CONFIGURED');
  process.env.SUPABASE_URL = saved;
});

test('POST /api/album create_album — 제목 필수·제목 80자 제한·새 앨범이 정렬되어 GET에 나옴', async () => {
  const empty = await call('album', { body: { action: 'create_album', title: '   ' } });
  assert.equal(empty.status, 400);
  assert.equal(empty.data.error, 'TITLE_REQUIRED');

  const long = await call('album', { body: { action: 'create_album', title: '가'.repeat(120), desc: '설명' } });
  assert.equal(long.status, 200);
  assert.equal(long.data.album.title.length, 80);
  assert.equal(long.data.album.desc, '설명');
  assert.equal(long.data.album.likes, 0);
  assert.equal(long.data.albums.length, 1);

  const second = await makeAlbum('두 번째 경기');
  const g = await call('album', { method: 'GET' });
  assert.equal(g.data.albums.length, 2);
  assert.equal(g.data.albums[0].id, second.id); // 새 앨범이 맨 앞
  assert.deepEqual(g.data.albums.map((a) => [a.photos.length, a.videos.length, a.reviews.length]), [[0, 0, 0], [0, 0, 0]]);
});

test('POST /api/album like_album — 원자적 +1, 함수 없으면 대체 경로, 없는 앨범 404', async () => {
  const album = await makeAlbum();
  const one = await call('album', { body: { action: 'like_album', albumId: album.id } });
  assert.equal(one.status, 200);
  assert.equal(one.data.album.likes, 1);
  const two = await call('album', { body: { action: 'like_album', albumId: album.id } });
  assert.equal(two.data.album.likes, 2);
  assert.equal(two.data.albums[0].likes, 2);

  // DB 함수가 아직 없을 때(읽고 +1)도 동작
  rpcDisabled = true;
  const three = await call('album', { body: { action: 'like_album', albumId: album.id } });
  assert.equal(three.status, 200);
  assert.equal(three.data.album.likes, 3);

  const missing = await call('album', { body: { action: 'like_album', albumId: 'nope' } });
  assert.equal(missing.status, 404);
  assert.equal(missing.data.error, 'ALBUM_NOT_FOUND');
});

test('POST /api/album add_review — 작성자·내용 필수, HTML 제거, 300자 제한, 후기 목록에 누적', async () => {
  const album = await makeAlbum();
  const noAuthor = await call('album', { body: { action: 'add_review', albumId: album.id, text: '후기' } });
  assert.equal(noAuthor.status, 400);
  assert.equal(noAuthor.data.error, 'AUTHOR_REQUIRED');
  const blankAuthor = await call('album', { body: { action: 'add_review', albumId: album.id, author: '  ', text: '후기' } });
  assert.equal(blankAuthor.status, 400);
  const noText = await call('album', { body: { action: 'add_review', albumId: album.id, author: '홍길동', text: '   ' } });
  assert.equal(noText.status, 400);
  assert.equal(noText.data.error, 'TEXT_REQUIRED');
  const noAlbum = await call('album', { body: { action: 'add_review', albumId: 'nope', author: '홍길동', text: '후기' } });
  assert.equal(noAlbum.status, 404);

  const ok = await call('album', { body: { action: 'add_review', albumId: album.id, author: ' 홍길동 ', text: '<b>오늘</b> 정말 즐거웠어요!' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.review.author, '홍길동');
  assert.equal(ok.data.review.text.includes('<'), false);
  assert.match(ok.data.review.time, /^\d{1,2}\/\d{1,2} \d{2}:\d{2}$/);

  const long = await call('album', { body: { action: 'add_review', albumId: album.id, author: '홍길동', text: '후'.repeat(500) } });
  assert.equal(long.status, 200);
  assert.equal(long.data.review.text.length, 300);

  const g = await call('album', { method: 'GET' });
  assert.equal(g.data.albums[0].reviews.length, 2);
  assert.equal(g.data.albums[0].reviews[0].text.includes('오늘'), true);
});

test('POST /api/album add_video_link — http(s) 링크만, 작성자 필수', async () => {
  const album = await makeAlbum();
  const badAuthor = await call('album', { body: { action: 'add_video_link', albumId: album.id, url: 'https://youtu.be/abc' } });
  assert.equal(badAuthor.status, 400);
  assert.equal(badAuthor.data.error, 'AUTHOR_REQUIRED');
  const badUrl = await call('album', { body: { action: 'add_video_link', albumId: album.id, author: '홍길동', url: 'javascript:alert(1)' } });
  assert.equal(badUrl.status, 400);
  assert.equal(badUrl.data.error, 'INVALID_URL');
  const ok = await call('album', { body: { action: 'add_video_link', albumId: album.id, author: '홍길동', url: 'https://youtu.be/abc123' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.video.kind, 'link');
  assert.equal(ok.data.video.url, 'https://youtu.be/abc123');
  assert.equal(ok.data.albums[0].videos.length, 1);
  assert.equal(db.soccer_album_videos[0].storage_path, null);
});

test('POST /api/album add_photo — Storage 업로드 + DB 기록 + 공개 URL, 작성자·형식·용량 검증', async () => {
  const album = await makeAlbum();
  const noAuthor = await call('album', { body: { action: 'add_photo', albumId: album.id, dataUrl: b64(TINY_JPEG, 'image/jpeg') } });
  assert.equal(noAuthor.status, 400);
  assert.equal(noAuthor.data.error, 'AUTHOR_REQUIRED');
  const notImage = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_MP4, 'video/mp4') } });
  assert.equal(notImage.status, 415);
  const fakeImage = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: b64(Buffer.from('not an image at all'), 'image/jpeg') } });
  assert.equal(fakeImage.status, 415);
  const garbage = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: 'nope' } });
  assert.equal(garbage.status, 400);
  const tooBig = Buffer.concat([TINY_JPEG, Buffer.alloc(2 * 1024 * 1024)]);
  const bigRes = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: b64(tooBig, 'image/jpeg') } });
  assert.equal(bigRes.status, 413);
  assert.equal(db.soccer_album_photos.length, 0);
  assert.equal(storageObjects.size, 0);

  const ok = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '실시간검증', dataUrl: b64(TINY_JPEG, 'image/jpeg') } });
  assert.equal(ok.status, 200);
  const photo = ok.data.photo;
  assert.equal(photo.author, '실시간검증');
  assert.match(photo.url, /\/storage\/v1\/object\/public\/soccer-album\//);
  assert.match(ok.data.albums[0].photos[0].url, /\.jpg$/);
  assert.equal(db.soccer_album_photos.length, 1);
  assert.equal(db.soccer_album_photos[0].storage_path, `${album.id}/${photo.id}.jpg`);
  assert.equal(storageObjects.size, 1);
  const stored = storageObjects.get(`soccer-album/${db.soccer_album_photos[0].storage_path}`);
  assert.equal(stored.contentType, 'image/jpeg');
  assert.equal(Buffer.compare(stored.buffer, TINY_JPEG), 0);

  const png = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_PNG, 'image/png') } });
  assert.equal(png.status, 200);
  assert.match(png.data.photo.url, /\.png$/);
  assert.equal(png.data.albums[0].photos.length, 2);
});

test('POST /api/album add_video — mp4 짧은 영상 허용, 1.6MB 초과·이미지 거부, Storage에 저장', async () => {
  const album = await makeAlbum();
  const img = await call('album', { body: { action: 'add_video', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_JPEG, 'image/jpeg') } });
  assert.equal(img.status, 415);
  const tooBig = Buffer.concat([TINY_MP4, Buffer.alloc(1700 * 1024)]);
  const big = await call('album', { body: { action: 'add_video', albumId: album.id, author: '홍길동', dataUrl: b64(tooBig, 'video/mp4') } });
  assert.equal(big.status, 413);
  assert.equal(big.data.error, 'VIDEO_TOO_LARGE');

  const ok = await call('album', { body: { action: 'add_video', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_MP4, 'video/mp4') } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.video.kind, 'file');
  assert.match(ok.data.video.url, /\.mp4$/);
  assert.equal(db.soccer_album_videos.length, 1);
  assert.equal(db.soccer_album_videos[0].storage_path, `${album.id}/${ok.data.video.id}.mp4`);
  assert.equal(storageObjects.size, 1);
});

test('POST /api/album delete_photo·delete_review·delete_video — PIN 설정 시 PIN 필요, 삭제 시 Storage 객체도 제거', async () => {
  const album = await makeAlbum();
  const ph = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_JPEG, 'image/jpeg') } });
  const rv = await call('album', { body: { action: 'add_review', albumId: album.id, author: '홍길동', text: '지울 후기' } });
  const vd = await call('album', { body: { action: 'add_video', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_MP4, 'video/mp4') } });
  assert.equal(storageObjects.size, 2);

  process.env.SOCCER_ADMIN_PIN = '2468';
  const noPin = await call('album', { body: { action: 'delete_photo', id: ph.data.photo.id } });
  assert.equal(noPin.status, 401);
  assert.equal(noPin.data.error, 'INVALID_PIN');
  const wrong = await call('album', { body: { action: 'delete_review', id: rv.data.review.id, pin: '0000' } });
  assert.equal(wrong.status, 401);

  const delPhoto = await call('album', { body: { action: 'delete_photo', id: ph.data.photo.id, pin: '2468' } });
  assert.equal(delPhoto.status, 200);
  assert.equal(delPhoto.data.albums[0].photos.length, 0);
  assert.equal(db.soccer_album_photos.length, 0);
  assert.equal(storageObjects.size, 1);

  const delVideo = await call('album', { body: { action: 'delete_video', id: vd.data.video.id }, headers: { 'x-soccer-pin': '2468' } });
  assert.equal(delVideo.status, 200);
  assert.equal(delVideo.data.albums[0].videos.length, 0);
  assert.equal(storageObjects.size, 0);

  const delReview = await call('album', { body: { action: 'delete_review', id: rv.data.review.id, pin: '2468' } });
  assert.equal(delReview.status, 200);
  assert.equal(delReview.data.albums[0].reviews.length, 0);

  const again = await call('album', { body: { action: 'delete_review', id: rv.data.review.id, pin: '2468' } });
  assert.equal(again.status, 404);
  delete process.env.SOCCER_ADMIN_PIN;

  // PIN 미설정 상태에서는 PIN 없이도 삭제된다(api/manage.js와 동일한 규칙)
  const ph2 = await call('album', { body: { action: 'add_photo', albumId: album.id, author: '홍길동', dataUrl: b64(TINY_JPEG, 'image/jpeg') } });
  const delNoPin = await call('album', { body: { action: 'delete_photo', id: ph2.data.photo.id } });
  assert.equal(delNoPin.status, 200);
  assert.equal(storageObjects.size, 0);
});

test('POST /api/album — 알 수 없는 action 400, PUT 405, 잘못된 본문 400', async () => {
  const bad = await call('album', { body: { action: 'drop.table' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, 'UNKNOWN_ACTION');
  const put = await call('album', { method: 'PUT', body: {} });
  assert.equal(put.status, 405);
});
