/**
 * GET /api/state
 * 전체 상태(공지·멤버·스태프·응원)와 서버 기준(한국 시간) 다가오는 토요일 autoDate를 한 번에 반환합니다.
 * 응답 헤더 Cache-Control: no-store (카톡 인앱 브라우저 캐시 방지)
 */
const { json, buildState, dbError } = require('./_soccer');

module.exports = async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return json(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED', message: 'GET만 지원합니다.' }, { Allow: 'GET' });
  }
  const state = await buildState();
  if (!state.ok) return dbError(res, state);
  if (req.method === 'HEAD') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end();
    return;
  }
  return json(res, 200, state);
};
