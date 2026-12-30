/**
 * POST /api/cheer
 * body: { text: string, author: string }
 * 응원 한마디(기도제목)를 추가하고 최신 상태를 돌려줍니다.
 * 작성자 이름(author)은 필수이며, 비어 있으면 400을 돌려줍니다(기본 이름으로 대신하지 않음).
 * 응답: { ok:true, cheer, state: {…전체 상태} }
 */
const sb = require('./_supabase');
const { json, dbError, parseBodyOr400, cleanText, makeId, kstTimeLabel, mapCheer, buildState } = require('./_soccer');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return json(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'POST만 지원합니다.' }, { Allow: 'POST' });
  }
  const body = await parseBodyOr400(req, res);
  if (!body) return;

  const text = cleanText(body.text, 200);
  if (!text) {
    return json(res, 400, { ok: false, error: 'TEXT_REQUIRED', message: '따뜻한 한마디 내용을 입력해 주세요.' });
  }
  const author = cleanText(body.author, 30);
  if (!author) {
    return json(res, 400, { ok: false, error: 'AUTHOR_REQUIRED', message: '작성자 이름을 입력해 주세요.' });
  }
  if (!sb.isConfigured()) {
    return json(res, 503, { ok: false, error: 'DB_NOT_CONFIGURED', message: '실시간 공유 DB가 아직 연결되지 않았어요.' });
  }

  const now = new Date();
  const row = {
    id: makeId('c'),
    author,
    time_label: kstTimeLabel(now),
    text,
    created_at: now.toISOString()
  };
  const ins = await sb.insertCheer(row);
  if (!ins.ok) return dbError(res, ins);
  const cheer = sb.firstRow(ins) || row;

  const state = await buildState({ now });
  if (!state.ok) return dbError(res, state);

  return json(res, 200, Object.assign({}, state, { cheer: mapCheer(cheer) }));
};
