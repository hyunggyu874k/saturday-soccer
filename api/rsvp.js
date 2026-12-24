/**
 * POST /api/rsvp
 * body: { status: 'going' | 'maybe' | 'no', name?: string, pos?: string, memberId?: string }
 * - 이름 직접 입력: 앞뒤 공백을 정리해 같은 이름(trim 기준)이 이미 있으면 그 멤버의 이번 주 상태만 갱신,
 *   없으면 새 멤버로 등록합니다.
 * - memberId: 기존 멤버의 이번 주 참석 상태를 갱신합니다.
 * - status_week는 서버 기준 이번 주 공지 날짜(지났으면 다가오는 토요일)로 기록합니다.
 * 응답: { ok:true, created, member, state: {…전체 상태} }
 */
const sb = require('./_supabase');
const {
  STATUSES, POSITIONS, json, dbError, parseBodyOr400, cleanText, normalizeName, makeId,
  getNextSaturday, getCurrentWeekISO, mapMember, buildState
} = require('./_soccer');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return json(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'POST만 지원합니다.' }, { Allow: 'POST' });
  }
  const body = await parseBodyOr400(req, res);
  if (!body) return;

  const status = String(body.status || '').trim();
  if (!STATUSES.includes(status)) {
    return json(res, 400, { ok: false, error: 'INVALID_STATUS', message: '참석 상태 값이 올바르지 않아요.' });
  }

  if (!sb.isConfigured()) {
    return json(res, 503, { ok: false, error: 'DB_NOT_CONFIGURED', message: '실시간 공유 DB가 아직 연결되지 않았어요.' });
  }

  const now = new Date();
  const next = getNextSaturday(now);
  const week = await getCurrentWeekISO(now);
  if (!week.ok) return dbError(res, { ok: false, status: week.status, error: week.error });
  const weekISO = week.weekISO || next.iso;

  const memberId = cleanText(body.memberId, 60);
  const rawName = cleanText(body.name, 40);

  let member = null;
  let created = false;

  if (memberId) {
    const r = await sb.getMember(memberId);
    if (!r.ok) return dbError(res, r);
    member = sb.firstRow(r);
    if (!member) {
      return json(res, 404, { ok: false, error: 'MEMBER_NOT_FOUND', message: '명단에서 그 멤버를 찾을 수 없어요.' });
    }
  } else if (rawName) {
    const listRes = await sb.listMembers();
    if (!listRes.ok) return dbError(res, listRes);
    const rows = Array.isArray(listRes.data) ? listRes.data : [];
    const existing = rows.find((m) => normalizeName(m.name) === normalizeName(rawName));
    if (existing) {
      member = existing;
    } else {
      const pos = POSITIONS.includes(body.pos) ? body.pos : '올라운드';
      const row = {
        id: makeId('m'),
        name: rawName,
        role: '멤버',
        pos,
        status,
        status_week: weekISO,
        total: 0,
        streak: 0,
        welcome: true,
        note: ''
      };
      const ins = await sb.insertMember(row);
      if (!ins.ok) return dbError(res, ins);
      member = sb.firstRow(ins) || Object.assign({}, row, { created_at: now.toISOString(), updated_at: now.toISOString() });
      created = true;
    }
  } else {
    return json(res, 400, { ok: false, error: 'NAME_REQUIRED', message: '이름을 입력하거나 멤버를 선택해 주세요.' });
  }

  if (!created) {
    const upd = await sb.updateMember(member.id, {
      status,
      status_week: weekISO,
      updated_at: now.toISOString()
    });
    if (!upd.ok) return dbError(res, upd);
    member = sb.firstRow(upd) || Object.assign({}, member, { status, status_week: weekISO });
  }

  const state = await buildState({ now });
  if (!state.ok) return dbError(res, state);

  return json(res, 200, Object.assign({}, state, { created, member: mapMember(member) }));
};
