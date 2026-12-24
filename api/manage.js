/**
 * POST /api/manage
 * 스태프 운영 도구 — 공지 수정, 현장 출석 확정(+1), 멤버 추가/삭제/전체 리셋, 운영진 추가/삭제.
 *
 * body: { action, pin?, ...fields }
 * actions:
 *   notice.save     { dateLabel, time, place, gear, warmMsg, balance }
 *   attendance.add  { memberId }
 *   member.add      { name, pos?, note? }
 *   member.delete   { id }  (memberId)
 *   members.reset   { mode: 'empty' | 'sample' }
 *   staff.add       { name, role? }
 *   staff.delete    { id }
 *
 * 관리자 PIN: 환경변수 SOCCER_ADMIN_PIN이 설정되어 있으면 body.pin(또는 x-soccer-pin 헤더)을 검증합니다.
 *             미설정이어도 동작하지만 응답의 pinSet:false로 "PIN 미설정" 상태를 명확히 알려 줍니다.
 */
const sb = require('./_supabase');
const {
  POSITIONS, DEFAULT_NOTICE, SAMPLE_MEMBERS, json, dbError, parseBodyOr400, cleanText, normalizeName,
  safeInt, makeId, getKstTodayISO, getNextSaturday, parseDateLabelToISO, validYMD, isoParts, shortLabel,
  normalizeNotice, getCurrentWeekISO, mapMember, mapStaff, buildState, pinStatus
} = require('./_soccer');

const ACTIONS = ['notice.save', 'attendance.add', 'member.add', 'member.delete', 'members.reset', 'staff.add', 'staff.delete'];

async function finish(res, extra, now) {
  const state = await buildState({ now: now || new Date() });
  if (!state.ok) return dbError(res, state);
  return json(res, 200, Object.assign({}, state, extra));
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return json(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'POST만 지원합니다.' }, { Allow: 'POST' });
  }
  const body = await parseBodyOr400(req, res);
  if (!body) return;

  const pin = pinStatus(req, body);
  if (pin.required && !pin.ok) {
    return json(res, 401, { ok: false, error: 'INVALID_PIN', message: '관리자 PIN이 올바르지 않아요.' });
  }

  const action = String(body.action || '').trim();
  if (!ACTIONS.includes(action)) {
    return json(res, 400, { ok: false, error: 'UNKNOWN_ACTION', message: '알 수 없는 작업이에요.' });
  }
  if (!sb.isConfigured()) {
    return json(res, 503, { ok: false, error: 'DB_NOT_CONFIGURED', message: '실시간 공유 DB가 아직 연결되지 않았어요.' });
  }

  const now = new Date();
  const next = getNextSaturday(now);
  const todayISO = getKstTodayISO(now);
  const extra = { action, pinSet: pin.required };

  // ── 공지 저장 ────────────────────────────────────────────────
  if (action === 'notice.save') {
    const nRes = await sb.getNoticeRow();
    if (!nRes.ok) return dbError(res, nRes);
    const existing = sb.firstRow(nRes);

    const rawDate = cleanText(body.dateLabel, 40);
    let iso = null;
    if (typeof body.dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dateISO)) {
      const p = isoParts(body.dateISO);
      iso = validYMD(p.y, p.m, p.d);
    }
    if (!iso) iso = parseDateLabelToISO(rawDate, todayISO);
    const autoAdjusted = !iso || iso < todayISO; // 해석할 수 없거나 이미 지난 날짜 → 다가오는 토요일
    const dateISO = autoAdjusted ? next.iso : iso;
    const dateLabel = autoAdjusted ? next.short : (rawDate || shortLabel(iso));

    const patch = {
      date_label: dateLabel,
      date_iso: dateISO,
      date_manual: !autoAdjusted,
      time: cleanText(body.time, 60) || DEFAULT_NOTICE.time,
      place: cleanText(body.place, 120) || DEFAULT_NOTICE.place,
      gear: cleanText(body.gear, 200),
      warm_msg: cleanText(body.warmMsg, 500, { multiline: true }),
      balance: safeInt(body.balance, 0),
      updated_at: now.toISOString()
    };

    let saved;
    if (existing) {
      saved = await sb.updateNoticeRow(patch);
    } else {
      saved = await sb.insertNoticeRow(Object.assign({ id: 'current' }, patch));
    }
    if (!saved.ok) return dbError(res, saved);
    return finish(res, Object.assign(extra, { autoAdjusted, notice: normalizeNotice(Object.assign({}, existing || {}, patch), now) }), now);
  }

  // ── 현장 출석 확정 (+1) ──────────────────────────────────────
  if (action === 'attendance.add') {
    const id = cleanText(body.memberId || body.id, 60);
    if (!id) return json(res, 400, { ok: false, error: 'MEMBER_ID_REQUIRED', message: '출석 처리할 멤버를 찾을 수 없어요.' });
    const r = await sb.getMember(id);
    if (!r.ok) return dbError(res, r);
    const cur = sb.firstRow(r);
    if (!cur) return json(res, 404, { ok: false, error: 'MEMBER_NOT_FOUND', message: '명단에서 그 멤버를 찾을 수 없어요.' });

    const week = await getCurrentWeekISO(now);
    if (!week.ok) return dbError(res, { ok: false, status: week.status, error: week.error });

    const patch = {
      total: (Number(cur.total) || 0) + 1,
      streak: (Number(cur.streak) || 0) + 1,
      status: 'going',
      status_week: week.weekISO || next.iso,
      updated_at: now.toISOString()
    };
    const upd = await sb.updateMember(id, patch);
    if (!upd.ok) return dbError(res, upd);
    const updated = sb.firstRow(upd) || Object.assign({}, cur, patch);
    return finish(res, Object.assign(extra, { member: mapMember(updated) }), now);
  }

  // ── 새 멤버 · 새가족 추가 ────────────────────────────────────
  if (action === 'member.add') {
    const name = cleanText(body.name, 40);
    if (!name) return json(res, 400, { ok: false, error: 'NAME_REQUIRED', message: '이름을 입력해 주세요.' });
    const pos = POSITIONS.includes(body.pos) ? body.pos : '올라운드';
    const listRes = await sb.listMembers();
    if (!listRes.ok) return dbError(res, listRes);
    const rows = Array.isArray(listRes.data) ? listRes.data : [];
    if (rows.some((m) => normalizeName(m.name) === normalizeName(name))) {
      return json(res, 409, { ok: false, error: 'DUPLICATE_NAME', message: '이미 같은 이름이 명단에 있어요.' });
    }
    const week = await getCurrentWeekISO(now);
    if (!week.ok) return dbError(res, { ok: false, status: week.status, error: week.error });

    const row = {
      id: makeId('m'),
      name,
      role: '새가족',
      pos,
      status: 'going',
      status_week: week.weekISO || next.iso,
      total: 1,
      streak: 1,
      welcome: true,
      note: cleanText(body.note, 200) || '반갑습니다! 함께 즐겁게 뛰어요'
    };
    const ins = await sb.insertMember(row);
    if (!ins.ok) return dbError(res, ins);
    const member = sb.firstRow(ins) || row;
    return finish(res, Object.assign(extra, { member: mapMember(member) }), now);
  }

  // ── 멤버 빼기 ────────────────────────────────────────────────
  if (action === 'member.delete') {
    const id = cleanText(body.id || body.memberId, 60);
    if (!id) return json(res, 400, { ok: false, error: 'MEMBER_ID_REQUIRED', message: '뺄 멤버를 찾을 수 없어요.' });
    const del = await sb.deleteMember(id);
    if (!del.ok) return dbError(res, del);
    if (!Array.isArray(del.data) || del.data.length === 0) {
      return json(res, 404, { ok: false, error: 'MEMBER_NOT_FOUND', message: '명단에서 그 멤버를 찾을 수 없어요.' });
    }
    return finish(res, extra, now);
  }

  // ── 멤버 명단 전체 리셋 ──────────────────────────────────────
  if (action === 'members.reset') {
    const mode = body.mode === 'sample' ? 'sample' : 'empty';
    const del = await sb.deleteAllMembers();
    if (!del.ok) return dbError(res, del);

    if (mode === 'sample') {
      const week = await getCurrentWeekISO(now);
      if (!week.ok) return dbError(res, { ok: false, status: week.status, error: week.error });
      const weekISO = week.weekISO || next.iso;
      const rows = SAMPLE_MEMBERS.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        pos: m.pos,
        status: m.status,
        status_week: weekISO,
        total: m.total,
        streak: m.streak,
        welcome: m.welcome,
        note: m.note
      }));
      const ins = await sb.insertMembers(rows);
      if (!ins.ok) return dbError(res, ins);
    }
    return finish(res, Object.assign(extra, { mode }), now);
  }

  // ── 운영진 추가 ──────────────────────────────────────────────
  if (action === 'staff.add') {
    const name = cleanText(body.name, 40);
    if (!name) return json(res, 400, { ok: false, error: 'NAME_REQUIRED', message: '운영진 이름을 입력해 주세요.' });
    const role = cleanText(body.role, 20) || '스태프';
    const listRes = await sb.listStaff();
    if (!listRes.ok) return dbError(res, listRes);
    const rows = Array.isArray(listRes.data) ? listRes.data : [];
    if (rows.some((s) => normalizeName(s.name) === normalizeName(name))) {
      return json(res, 409, { ok: false, error: 'DUPLICATE_STAFF', message: name + ' 님은 이미 운영진이에요.' });
    }
    const row = { id: makeId('s'), name, role, created_at: now.toISOString() };
    const ins = await sb.insertStaff(row);
    if (!ins.ok) return dbError(res, ins);
    return finish(res, Object.assign(extra, { addedStaff: mapStaff(sb.firstRow(ins) || row) }), now);
  }

  // ── 운영진 빼기 ──────────────────────────────────────────────
  if (action === 'staff.delete') {
    const id = cleanText(body.id, 60);
    if (!id) return json(res, 400, { ok: false, error: 'STAFF_ID_REQUIRED', message: '뺄 운영진을 찾을 수 없어요.' });
    const del = await sb.deleteStaff(id);
    if (!del.ok) return dbError(res, del);
    if (!Array.isArray(del.data) || del.data.length === 0) {
      return json(res, 404, { ok: false, error: 'STAFF_NOT_FOUND', message: '운영진에서 그 사람을 찾을 수 없어요.' });
    }
    return finish(res, extra, now);
  }

  return json(res, 400, { ok: false, error: 'UNKNOWN_ACTION', message: '알 수 없는 작업이에요.' });
};
