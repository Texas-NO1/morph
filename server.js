import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createAuth } from './src/auth.js';
import { clientIp, createAuditLog, requestId } from './src/audit.js';
import { ChatError, createChatService } from './src/chat.js';
import { buildConfig } from './src/config.js';
import { GitError, createGit } from './src/git.js';
import { mimeForFile, imageNameFor, detectImage } from './src/images.js';
import { createModel } from './src/model/index.js';
import { createPendingStore } from './src/pending.js';
import { createPersonaStore, publicPersona } from './src/persona.js';
import { createEventHub } from './src/sse.js';
import { createUiStore, UiError } from './src/ui-store.js';

const __filename = fileURLToPath(import.meta.url);
const MAX_JSON_BYTES = 1024 * 1024;

class HttpError extends Error {
  constructor(status, message, { code = 'HTTP_ERROR', details = [] } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function securityHeaders(res, { html = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' https:",
      "font-src 'self'",
      "connect-src 'self'",
      "media-src 'none'",
    ].join('; '),
  );
  if (html) res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, status, value) {
  if (res.writableEnded) return;
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text, type = 'text/plain; charset=utf-8') {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

async function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (size > maxBytes) {
        done = true;
        reject(new HttpError(413, '请求体过大', { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (done) return;
      done = true;
      reject(error);
    });
  });
}

async function readJson(req, maxBytes = MAX_JSON_BYTES) {
  const type = String(req.headers['content-type'] || '');
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'Content-Type 必须是 application/json', { code: 'BAD_CONTENT_TYPE' });
  }
  const body = await readBody(req, maxBytes);
  if (body.length === 0) return {};
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON 解析失败', { code: 'BAD_JSON' });
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host;
  return origin === `http://${host}` || origin === `https://${host}`;
}

function createLoginLimiter() {
  const attempts = new Map();
  const windowMs = 10 * 60 * 1000;
  const max = 8;
  function key(req) {
    return clientIp(req);
  }
  function check(req) {
    const now = Date.now();
    const entry = attempts.get(key(req));
    if (!entry || entry.resetAt <= now) return { ok: true, remaining: max };
    if (entry.count >= max) return { ok: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
    return { ok: true, remaining: max - entry.count };
  }
  function fail(req) {
    const now = Date.now();
    const current = attempts.get(key(req));
    if (!current || current.resetAt <= now) {
      attempts.set(key(req), { count: 1, resetAt: now + windowMs });
    } else {
      current.count += 1;
    }
  }
  function reset(req) {
    attempts.delete(key(req));
  }
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [keyName, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(keyName);
    }
  }, 60_000);
  timer.unref?.();
  return { check, fail, reset };
}

function contentTypeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
  }[ext] || 'application/octet-stream';
}

async function serveFile(res, file, { cache = 'no-cache', status = 200, head = false } = {}) {
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    sendText(res, 404, 'Not found');
    return false;
  }
  if (!stat.isFile()) {
    sendText(res, 404, 'Not found');
    return false;
  }
  securityHeaders(res);
  res.writeHead(status, {
    'Content-Type': contentTypeFor(file),
    'Content-Length': stat.size,
    'Cache-Control': cache,
  });
  if (head) {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    if (!res.writableEnded) res.destroy();
  });
  stream.pipe(res);
  return true;
}

export async function createApp(config) {
  const auth = createAuth({
    accounts: config.accounts,
    secret: config.sessionSecret,
    ttlMs: config.sessionTtlMs,
    secure: config.cookieSecure,
  });
  const store = createUiStore({ uiFile: config.uiFile, uploadsDir: config.uploadsDir });
  await store.ensure();
  const personaStore = createPersonaStore({ root: config.root });
  await personaStore.read();
  const git = createGit({ root: config.root, gitBin: config.gitBin });
  await git.assertRepository();
  const model = createModel({ ...config.model, provider: config.model.provider, timeoutMs: config.model.timeoutMs });
  const pending = createPendingStore();
  const hub = createEventHub();
  const chat = createChatService({ store, model, pending, git, hub, config, personaStore });
  const loginLimiter = createLoginLimiter();
  const audit = createAuditLog({ file: path.join(config.dataDir, 'audit.log') });
  const publicDir = config.publicDir;
  const uploadsDir = config.uploadsDir;

  const app = http.createServer(async (req, res) => {
    securityHeaders(res, { html: true });
    const startedAt = Date.now();
    const ip = clientIp(req);
    const rid = requestId();
    let auditPath = '';
    let auditMethod = 'GET';
    res.setHeader('X-Request-Id', rid);
    res.on('finish', () => {
      const staticGet = (req.method || 'GET') === 'GET' && /\.(?:css|js|mjs|svg|png|jpe?g|webp|gif|ico|woff2?)$/i.test(auditPath);
      if (!auditPath || auditPath.startsWith('/assets/') || ['/healthz', '/favicon.ico', '/api/audit'].includes(auditPath) || staticGet) return;
      audit.record('http', {
        requestId: rid,
        method: req.method || 'GET',
        path: auditPath.slice(0, 300),
        status: res.statusCode,
        ms: Date.now() - startedAt,
        ip,
        user: res.morphUser || null,
        ua: String(req.headers['user-agent'] || '').slice(0, 220),
        referer: String(req.headers.referer || '').slice(0, 300),
      });
    });
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method || 'GET';
      auditPath = pathname;
      auditMethod = method;

      if (pathname === '/healthz') {
        sendJson(res, 200, { ok: true, name: 'morph' });
        return;
      }

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        if (!auth.isAuthenticated(req)) {
          await serveFile(res, path.join(publicDir, 'login.html'));
          return;
        }
        await serveFile(res, path.join(publicDir, 'index.html'));
        return;
      }

      if (method === 'GET' && pathname === '/login') {
        res.writeHead(302, { Location: '/' });
        res.end();
        return;
      }

      if (method === 'POST' && pathname === '/api/login') {
        if (!sameOrigin(req)) throw new HttpError(403, '跨站请求被拒绝', { code: 'BAD_ORIGIN' });
        const limit = loginLimiter.check(req);
        if (!limit.ok) {
          res.setHeader('Retry-After', String(limit.retryAfter));
          audit.record('auth.rate_limited', { requestId: rid, ip, retryAfter: limit.retryAfter });
          sendJson(res, 429, { error: '尝试次数过多，请稍后再试', code: 'RATE_LIMITED' });
          return;
        }
        const body = await readJson(req, 16 * 1024);
        const attempted = String(body.username ?? body.account ?? '').slice(0, 60);
        const user = auth.verifyCredentials(body.username ?? body.account ?? '', body.password);
        if (!user) {
          loginLimiter.fail(req);
          audit.record('auth.login_failed', {
            requestId: rid,
            ip,
            username: attempted,
            ua: String(req.headers['user-agent'] || '').slice(0, 220),
          });
          await new Promise((resolve) => setTimeout(resolve, 250));
          sendJson(res, 401, { error: '账号或密码不正确', code: 'BAD_CREDENTIALS' });
          return;
        }
        loginLimiter.reset(req);
        res.morphUser = user.id;
        audit.record('auth.login', {
          requestId: rid,
          ip,
          user: user.id,
          name: user.name,
          admin: user.admin,
          ua: String(req.headers['user-agent'] || '').slice(0, 220),
        });
        res.setHeader('Set-Cookie', auth.setCookieHeader(auth.issueToken(user)));
        sendJson(res, 200, { ok: true, user });
        return;
      }

      if (method === 'POST' && pathname === '/api/logout') {
        const leaving = auth.userFromRequest(req);
        audit.record('auth.logout', { requestId: rid, ip, user: leaving?.id || null });
        res.setHeader('Set-Cookie', auth.clearCookieHeader());
        sendJson(res, 200, { ok: true });
        return;
      }

      if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/assets/avatars/')) {
        const name = pathname.slice('/assets/avatars/'.length);
        if (!/^[a-z0-9-]+\.(?:png|jpg|jpeg|webp)$/i.test(name)) {
          sendText(res, 404, 'Not found');
          return;
        }
        await serveFile(res, path.join(config.root, 'assets', 'avatars', name), {
          cache: 'public, max-age=86400',
          head: method === 'HEAD',
        });
        return;
      }

      if (pathname === '/assets/placeholder-avatar.svg' && method === 'GET') {
        await serveFile(res, path.join(publicDir, 'assets', 'placeholder-avatar.svg'), { cache: 'public, max-age=86400' });
        return;
      }

      if (pathname.startsWith('/assets/') && !pathname.startsWith('/assets/uploads/') && method === 'GET') {
        const rel = pathname.slice('/assets/'.length);
        const file = path.join(publicDir, 'assets', rel);
        const root = path.join(publicDir, 'assets');
        if (!path.resolve(file).startsWith(`${path.resolve(root)}${path.sep}`)) {
          sendText(res, 404, 'Not found');
          return;
        }
        await serveFile(res, file, { cache: 'public, max-age=3600' });
        return;
      }

      if (method === 'GET' && ['/favicon.ico'].includes(pathname)) {
        res.writeHead(204);
        res.end();
        return;
      }

      // Public static assets (CSS/JS/images) must be served before the auth
      // gate: the login page itself needs /styles.css and /login.js.
      if ((method === 'GET' || method === 'HEAD') && !pathname.startsWith('/api/') && !pathname.startsWith('/assets/uploads/')) {
        const rel = pathname.replace(/^\/+/, '');
        if (rel && !rel.includes('..') && /\.(?:css|js|mjs|svg|png|jpe?g|webp|gif|ico|woff2?)$/i.test(rel)) {
          const root = path.resolve(publicDir);
          const file = path.resolve(root, rel);
          if (file.startsWith(`${root}${path.sep}`)) {
            const served = await serveFile(res, file, { head: method === 'HEAD' });
            if (served) return;
          }
        }
      }

      // All API routes below require authentication.
      const api = pathname.startsWith('/api/');
      if (!auth.isAuthenticated(req)) {
        if (api) {
          audit.record('auth.unauthorized', {
            requestId: rid,
            ip,
            method,
            path: pathname.slice(0, 300),
          });
          sendJson(res, 401, { error: '未登录', code: 'UNAUTHORIZED' });
        } else {
          await serveFile(res, path.join(publicDir, 'login.html'));
        }
        return;
      }

      if (api && method !== 'GET' && !sameOrigin(req)) {
        audit.record('security.bad_origin', {
          requestId: rid,
          ip,
          method,
          path: pathname.slice(0, 300),
          origin: String(req.headers.origin || '').slice(0, 300),
        });
        sendJson(res, 403, { error: '跨站请求被拒绝', code: 'BAD_ORIGIN' });
        return;
      }
      const currentUser = auth.userFromRequest(req);
      res.morphUser = currentUser?.id || null;

      // Uploaded images are private to the signed-in user.  Public static
      // files (CSS/JS/icons) were already served above, before the login page
      // needed them.
      if (pathname.startsWith('/assets/uploads/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }
        const name = pathname.slice('/assets/uploads/'.length);
        if (!/^[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/.test(name)) {
          sendText(res, 404, 'Not found');
          return;
        }
        await serveFile(res, path.join(uploadsDir, name), {
          cache: 'private, max-age=31536000, immutable',
          head: method === 'HEAD',
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        const snapshot = await chat.state();
        const persona = await personaStore.read();
        sendJson(res, 200, {
          ...snapshot,
          user: currentUser,
          persona: publicPersona(persona),
          deployPath: config.deployPath,
          publicUrl: config.publicUrl,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/audit') {
        if (!currentUser?.admin) throw new HttpError(403, '只有管理员可以查看审计日志', { code: 'FORBIDDEN' });
        const limit = Number.parseInt(url.searchParams.get('limit') || '100', 10);
        sendJson(res, 200, { ok: true, entries: await audit.list(limit) });
        return;
      }

      if (method === 'GET' && pathname === '/api/persona') {
        sendJson(res, 200, { ok: true, persona: publicPersona(await personaStore.read()) });
        return;
      }

      if (method === 'PUT' && pathname === '/api/persona') {
        const body = await readJson(req, 256 * 1024);
        const before = await personaStore.read();
        let saved;
        try {
          saved = await personaStore.save(body);
        } catch (error) {
          throw new HttpError(400, error.message, { code: error.code || 'BAD_PERSONA', details: error.details || [] });
        }
        let commit = null;
        try {
          commit = await git.commitPersona({
            userMessage: body.userMessage || `更新 ${saved.name} 的人设`,
            summary: body.summary || '修改翔小弟人设/头像',
            avatar: saved.avatar,
          });
        } catch (error) {
          if (error.code === 'NO_CHANGES') {
            sendJson(res, 200, { ok: true, changed: false, persona: publicPersona(saved), commit: null });
            return;
          }
          await fsp.writeFile(personaStore.path, before.md, 'utf8').catch(() => {});
          if (error instanceof GitError) throw error;
          throw new HttpError(500, '人设提交失败，修改已撤销', { code: 'PERSONA_COMMIT_FAILED' });
        }
        const persona = publicPersona(saved);
        hub.broadcast('persona', { persona, commit: commit.short });
        audit.record('persona.update', {
          requestId: rid,
          ip,
          user: currentUser.id,
          name: persona.name,
          avatar: persona.avatar,
          commit: commit.short,
        });
        sendJson(res, 200, { ok: true, changed: true, persona, commit: commit.short });
        return;
      }

      if (method === 'GET' && pathname === '/api/events') {
        securityHeaders(res);
        hub.add(req, res);
        return;
      }

      if (method === 'GET' && pathname === '/api/history') {
        const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get('limit') || '30', 10) || 30));
        sendJson(res, 200, await chat.history(limit));
        return;
      }

      if (method === 'POST' && pathname === '/api/chat') {
        const body = await readJson(req);
        audit.record('chat.request', {
          requestId: rid,
          ip,
          user: currentUser.id,
          messages: Array.isArray(body.messages) ? body.messages.length : 0,
          attachments: Array.isArray(body.attachments) ? body.attachments.length : 0,
          chars: Array.isArray(body.messages)
            ? body.messages.reduce((sum, item) => sum + String(item?.content || '').length, 0)
            : 0,
        });
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders?.();
        await chat.streamChat({
          messages: body.messages,
          attachments: body.attachments,
          res,
          user: currentUser,
          audit,
          auditContext: { requestId: rid, ip },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/ui/apply') {
        const body = await readJson(req);
        const result = await chat.applyPreview({ id: body.previewId, baseHash: body.baseHash });
        audit.record('ui.apply', {
          requestId: rid,
          ip,
          user: currentUser.id,
          commit: result.commit?.short || null,
          summary: String(result.summary || '').slice(0, 300),
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && pathname === '/api/ui/discard') {
        const body = await readJson(req);
        const result = await chat.discardPreview({ id: body.previewId });
        audit.record('ui.discard', { requestId: rid, ip, user: currentUser.id });
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/ui/rollback') {
        const body = await readJson(req);
        const result = await chat.rollbackTo({ commit: body.commit || '' });
        audit.record('ui.rollback', {
          requestId: rid,
          ip,
          user: currentUser.id,
          commit: result.commit?.short || null,
          target: String(body.commit || '').slice(0, 40),
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (method === 'POST' && pathname === '/api/upload') {
        if (!sameOrigin(req)) throw new HttpError(403, '跨站请求被拒绝', { code: 'BAD_ORIGIN' });
        const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type)) {
          throw new HttpError(415, '只允许 PNG/JPEG/WebP/GIF 图片', { code: 'BAD_UPLOAD_TYPE' });
        }
        const buffer = await readBody(req, config.maxUploadBytes);
        if (buffer.length < 12) throw new HttpError(400, '图片内容为空', { code: 'EMPTY_UPLOAD' });
        if (!detectImage(buffer)) throw new HttpError(415, '文件内容不是受支持的图片格式', { code: 'BAD_IMAGE' });
        const named = imageNameFor(buffer);
        const target = path.join(uploadsDir, named.filename);
        try {
          await fsp.writeFile(target, buffer, { flag: 'wx', mode: 0o644 });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
        audit.record('upload.image', {
          requestId: rid,
          ip,
          user: currentUser.id,
          type,
          bytes: buffer.length,
          sha256: named.hash,
        });
        sendJson(res, 200, { ok: true, url: named.url, bytes: buffer.length, sha256: named.hash });
        return;
      }

      if (pathname === '/' || pathname === '/index.html') {
        await serveFile(res, path.join(publicDir, 'index.html'));
        return;
      }

      if (method === 'GET' && !pathname.startsWith('/api/') && !pathname.includes('..')) {
        const file = path.join(publicDir, pathname.replace(/^\/+/, ''));
        if (path.resolve(file).startsWith(`${path.resolve(publicDir)}${path.sep}`)) {
          const served = await serveFile(res, file);
          if (served) return;
        }
      }

      if (api) sendJson(res, 404, { error: '接口不存在', code: 'NOT_FOUND' });
      else sendText(res, 404, 'Not found');
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      const status = error instanceof HttpError
        ? error.status
        : error instanceof ChatError
          ? error.status
          : error instanceof GitError
            ? 500
            : error instanceof UiError
              ? 500
              : 500;
      const payload = {
        error: error.message || '服务器内部错误',
        code: error.code || 'INTERNAL',
        ...(error.details?.length ? { details: error.details.slice(0, 20) } : {}),
      };
      if (status >= 500) console.error('[morph]', error);
      audit.record('request.error', {
        requestId: rid,
        ip,
        method: auditMethod,
        path: auditPath.slice(0, 300),
        status,
        code: error.code || 'INTERNAL',
        message: String(error.message || '').slice(0, 300),
        user: res.morphUser || null,
      });
      sendJson(res, status, payload);
    }
  });

  async function listen(port = config.port, host = config.host) {
    await new Promise((resolve, reject) => {
      const onError = (error) => {
        app.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        app.off('error', onError);
        resolve();
      };
      app.once('error', onError);
      app.once('listening', onListening);
      app.listen(port, host);
    });
    const address = app.address();
    return typeof address === 'object' && address ? { ...address, url: `http://${address.address}:${address.port}` } : address;
  }

  async function close() {
    hub.close();
    await new Promise((resolve) => {
      app.close(() => resolve());
      app.closeAllConnections?.();
    });
    await audit.flush();
  }

  return { app, chat, store, git, hub, model, auth, personaStore, audit, listen, close, config };
}

async function main() {
  const config = await buildConfig();
  const app = await createApp(config);
  const address = await app.listen();
  const gitVersion = await app.git.version().catch(() => 'unavailable');
  console.log('');
  console.log('  MORPH · 可自改界面的 AI 对话应用');
  console.log(`  URL:      ${address.url}`);
  console.log('  Users:    翔哥 (xiang) / you (you) / 人机 (123456)');
  console.log(`  Audit:    ${path.join(config.dataDir, 'audit.log')}`);
  console.log(`  Model:    ${app.model.provider} / ${app.model.model}`);
  console.log(`  Deploy:   ${config.deployPath}${config.publicUrl ? ` · ${config.publicUrl}` : ''}`);
  console.log(`  Git:      ${gitVersion} @ ${config.root}`);
  console.log('');
  const shutdown = async () => {
    console.log('\n[morph] shutting down…');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((error) => {
    console.error('[morph] 启动失败:', error.message);
    if (error.hint) console.error('[morph]', error.hint);
    process.exit(1);
  });
}
