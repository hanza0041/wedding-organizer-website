import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

const privateIpPattern = /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|::ffff:(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.))/;

export function isTrustedProxy(remoteAddress) {
  return typeof remoteAddress === 'string' && privateIpPattern.test(remoteAddress);
}

export function normalizeBasePath(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw || raw === '/') return '';
  const prefixed = raw.startsWith('/') ? raw : `/${raw}`;
  if (!/^\/[A-Za-z0-9/_-]+$/.test(prefixed) || prefixed.includes('..') || prefixed.includes('//')) {
    throw new Error(`Invalid APP_BASE_PATH: ${value}`);
  }
  return prefixed;
}

export function clientIp(req) {
  const remote = req?.socket?.remoteAddress || 'unknown';
  if (isTrustedProxy(remote)) {
    const cf = typeof req.headers['cf-connecting-ip'] === 'string' ? req.headers['cf-connecting-ip'].trim() : '';
    if (cf && cf.length <= 64 && isIP(cf)) return cf;
    const xff = typeof req.headers['x-forwarded-for'] === 'string' ? req.headers['x-forwarded-for'].split(',')[0].trim() : '';
    if (xff && xff.length <= 64 && isIP(xff)) return xff;
  }
  return remote;
}

export function sendJsonWithEtag(req, res, status, data) {
  const payload = JSON.stringify(data);
  const etag = `W/"${createHash('sha256').update(payload).digest('base64url').slice(0, 22)}"`;
  const ifNoneMatch = typeof req.headers['if-none-match'] === 'string'
    ? req.headers['if-none-match'].split(',').map(v => v.trim())
    : [];
  if (status === 200 && ifNoneMatch.includes(etag)) {
    res.writeHead(304, { 'Cache-Control': 'no-store', Vary: 'Cookie', ETag: etag });
    res.end();
    return true;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Cookie',
    ETag: etag,
  });
  res.end(payload);
  return true;
}
