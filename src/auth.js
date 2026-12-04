import crypto from 'node:crypto';

const COOKIE_NAME = 'morph_session';

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function digest(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

export function parseCookies(header = '') {
  const out = Object.create(null);
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function createAuth({ password, secret, ttlMs, secure = false, cookieName = COOKIE_NAME }) {
  const passwordDigest = digest(password);
  const key = digest(secret);
  const passwordFingerprint = passwordDigest.subarray(0, 10).toString('hex');

  function verifyPassword(input) {
    if (typeof input !== 'string' || input.length === 0 || input.length > 256) return false;
    const candidate = digest(input);
    return crypto.timingSafeEqual(candidate, passwordDigest);
  }

  function sign(payload) {
    const body = base64url(JSON.stringify(payload));
    const mac = crypto.createHmac('sha256', key).update(body).digest('base64url');
    return `${body}.${mac}`;
  }

  function issueToken(now = Date.now()) {
    return sign({
      v: 1,
      exp: now + ttlMs,
      pfp: passwordFingerprint,
      nonce: crypto.randomBytes(9).toString('base64url'),
    });
  }

  function verifyToken(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 1024) return false;
    const dot = token.indexOf('.');
    if (dot < 1) return false;
    const body = token.slice(0, dot);
    const mac = token.slice(dot + 1);
    const expected = crypto.createHmac('sha256', key).update(body).digest('base64url');
    const a = Buffer.from(mac);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    let payload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return false;
    }
    if (!payload || payload.v !== 1 || payload.pfp !== passwordFingerprint) return false;
    if (!Number.isFinite(payload.exp) || payload.exp < now) return false;
    return true;
  }

  function cookieOptions() {
    return {
      httpOnly: true,
      sameSite: 'Strict',
      secure,
      path: '/',
      maxAge: Math.floor(ttlMs / 1000),
    };
  }

  function setCookieHeader(token) {
    const opts = cookieOptions();
    const parts = [`${cookieName}=${token}`, `Path=${opts.path}`, `Max-Age=${opts.maxAge}`, 'HttpOnly', 'SameSite=Strict'];
    if (opts.secure) parts.push('Secure');
    return parts.join('; ');
  }

  function clearCookieHeader() {
    const parts = [`${cookieName}=`, 'Path=/', 'Max-Age=0', 'HttpOnly', 'SameSite=Strict'];
    if (secure) parts.push('Secure');
    return parts.join('; ');
  }

  function isAuthenticated(req) {
    const token = parseCookies(req.headers.cookie || '')[cookieName];
    return verifyToken(token);
  }

  return {
    cookieName,
    verifyPassword,
    issueToken,
    verifyToken,
    setCookieHeader,
    clearCookieHeader,
    isAuthenticated,
    ttlMs,
  };
}
