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
  manage: require('../api/manage')
};

// ---------- 가짜 PostgREST ----------
const db = { soccer_members: [], soccer_notice: [], soccer_staff: [], soccer_cheers: [] };
let pgServer;
let apiServer;
let PG_URL;
let API_URL;

function resetDb() {
  Object.keys(db).forEach((k) => { db[k] = []; });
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
        const m = /^\/rest\/v1\/([a-z_]+)$/.exec(u.pathname);
        if (!m || !db[m[1]]) return sendJson(res, 404, { message: 'unknown table' });
        const table = db[m[1]];
        const p = u.searchParams;
        const idEq = p.get('id') && p.get('id').startsWith('eq.') ? p.get('id').slice(3) : null;
        const idNeq = p.get('id') && p.get('id').startsWith('neq.') ? p.get('id').slice(4) : null;
        const match = (row) => {
          if (idEq !== null && String(row.id) !== idEq) return false;
          if (idNeq !== null && String(row.id) === idNeq) return false;
          return true;
        };
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = raw ? JSON.parse(raw) : undefined;

        if (req.method === 'GET') {
          let rows = table.filter(match).slice();
          const order = p.get('order');
          if (order && order.startsWith('created_at.asc')) {
            rows.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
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
