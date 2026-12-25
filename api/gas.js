/**
 * 방학 중 자기주도학습 계획표 — Vercel Serverless Proxy (/api/gas)
 *
 * Vercel 환경변수에 GAS_WEBAPP_URL을 설정하면 학생 브라우저에
 * Apps Script 원본 URL을 노출하지 않고 CORS/리다이렉트 없이 안전하게 중계합니다.
 */

export default async function handler(req, res) {
  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const sameOrigin = host ? `${proto}://${host}` : '';
  const allowedOrigins = String(process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

  const originAllowed = !origin || (sameOrigin && origin === sameOrigin) || allowedOrigins.includes(origin);
  if (origin && originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (!originAllowed) {
    return res.status(403).json({ ok: false, error: '허용되지 않은 출처(Origin) 요청입니다.' });
  }

  const gasUrl = String(process.env.GAS_WEBAPP_URL || '').trim();

  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      mode: 'vercel-proxy',
      gasConfigured: Boolean(gasUrl),
      timestamp: new Date().toISOString()
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!gasUrl) {
    return res.status(503).json({
      ok: false,
      error: 'Vercel 환경변수 GAS_WEBAPP_URL이 설정되지 않았습니다.'
    });
  }

  try {
    let bodyObj = req.body;
    if (typeof bodyObj === 'string') {
      if (bodyObj.length > 250_000) {
        return res.status(413).json({ ok: false, error: '요청 크기가 허용 한도를 초과했습니다.' });
      }
      bodyObj = JSON.parse(bodyObj);
    }

    const upstream = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(bodyObj || {}),
      redirect: 'follow'
    });

    const rawText = await upstream.text();
    if (!upstream.ok) {
      return res.status(upstream.status).json({
        ok: false,
        error: `Apps Script 응답 오류 (HTTP ${upstream.status})`
      });
    }

    try {
      return res.status(200).json(JSON.parse(rawText));
    } catch {
      return res.status(502).json({
        ok: false,
        error: 'Apps Script 응답이 올바른 JSON이 아닙니다. 웹 앱 배포 권한을 확인해 주세요.'
      });
    }
  } catch {
    return res.status(504).json({
      ok: false,
      error: 'Google Apps Script 연결 시간이 초과되었습니다.'
    });
  }
}
