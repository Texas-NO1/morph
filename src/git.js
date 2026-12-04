import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const UI_PATH = 'ui.json';
const ASSET_RE = /^\/assets\/uploads\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/;
const AVATAR_RE = /^\/assets\/(?:avatars\/[a-z0-9-]+\.(?:png|jpg|jpeg|webp)|uploads\/[a-f0-9]{64}\.(?:png|jpg|webp|gif))$/;
const HASH_RE = /^[0-9a-f]{7,40}$/;

export class GitError extends Error {
  constructor(message, { code = 'GIT_ERROR', stderr = '', hint = '' } = {}) {
    super(message);
    this.name = 'GitError';
    this.code = code;
    this.stderr = stderr;
    this.hint = hint;
  }
}

function cleanMessage(value, max = 2000) {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, max);
}

function subjectFrom(message) {
  const first = cleanMessage(message, 300).split('\n')[0].replace(/\s+/g, ' ').trim();
  return first.length > 60 ? `${first.slice(0, 59)}…` : first || '界面调整';
}

export function buildCommitMessage({ userMessage, summary, rollbackTo }) {
  const original = cleanMessage(userMessage, 2000) || '（未记录）';
  const summaryText = cleanMessage(summary, 300) || '界面更新';
  const lines = [
    `ui: ${subjectFrom(userMessage)}`,
    '',
    '用户原话:',
    original,
    '',
    `变更摘要: ${summaryText}`,
  ];
  if (rollbackTo) lines.push(`回滚到: ${rollbackTo}`);
  lines.push('提交者: MORPH 自动提交');
  return lines.join('\n');
}

export function createGit({ root, gitBin = 'git' }) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'echo',
  };

  /**
   * Git is captured through temporary files rather than pipes.  Pipes work
   * fine on a normal desktop, but some Windows sandboxes block creating the
   * named pipes Node uses for `stdio: 'pipe'`; file handles are universally
   * available and avoid large-output pipe deadlocks as a bonus.
   */
  async function run(args, { timeout = 20_000, allowFailure = false } = {}) {
    const tmpRoot = path.join(root, 'data', '.git-run');
    let dir = null;
    let outHandle = null;
    let errHandle = null;
    let child = null;
    try {
      await fs.mkdir(tmpRoot, { recursive: true });
      dir = await fs.mkdtemp(path.join(tmpRoot, 'run-'));
      const outFile = path.join(dir, 'stdout');
      const errFile = path.join(dir, 'stderr');
      outHandle = await fs.open(outFile, 'w');
      errHandle = await fs.open(errFile, 'w');

      child = spawn(gitBin, args, {
        cwd: root,
        env,
        windowsHide: true,
        stdio: ['ignore', outHandle.fd, errHandle.fd],
      });

      let timedOut = false;
      const result = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill();
        }, timeout);
        child.once('error', (error) => {
          clearTimeout(timer);
          resolve({ code: null, error });
        });
        child.once('close', (code) => {
          clearTimeout(timer);
          resolve({ code, error: null });
        });
      });

      await outHandle.close();
      outHandle = null;
      await errHandle.close();
      errHandle = null;
      const stdout = await fs.readFile(outFile, 'utf8');
      const stderr = await fs.readFile(errFile, 'utf8');

      if (result.error?.code === 'ENOENT') {
        throw new GitError('找不到 git 命令，请安装 Git 或设置 GIT_BIN', {
          code: 'GIT_NOT_FOUND',
          hint: 'Windows 可在 .env 中设置 GIT_BIN=C:\\Program Files\\Git\\cmd\\git.exe',
        });
      }
      if (result.error) {
        throw new GitError('git 命令启动失败', {
          code: 'GIT_COMMAND_FAILED',
          stderr: result.error.message,
        });
      }
      if (timedOut) {
        throw new GitError('git 命令执行超时', { code: 'GIT_TIMEOUT' });
      }
      if (result.code === 0) return { stdout, stderr, code: 0 };
      if (allowFailure) return { stdout, stderr, code: result.code ?? 1 };
      throw new GitError('git 命令执行失败', {
        code: 'GIT_COMMAND_FAILED',
        stderr: String(stderr || stdout || '').slice(0, 2000),
      });
    } finally {
      if (outHandle) await outHandle.close().catch(() => {});
      if (errHandle) await errHandle.close().catch(() => {});
      if (dir) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function version() {
    const { stdout } = await run(['--version'], { timeout: 10_000 });
    return stdout.trim();
  }

  async function assertRepository() {
    const check = await run(['rev-parse', '--is-inside-work-tree'], { allowFailure: true });
    if (check.code !== 0 || check.stdout.trim() !== 'true') {
      throw new GitError(`项目目录不是 git 仓库：${root}`, {
        code: 'NOT_A_REPO',
        hint: '在项目根目录运行 git init 并创建初始提交后再启动。',
      });
    }
    const top = await run(['rev-parse', '--show-toplevel']);
    const actual = path.resolve(top.stdout.trim());
    if (actual.toLowerCase() !== path.resolve(root).toLowerCase()) {
      throw new GitError(`git 仓库根目录与项目目录不一致：${actual}`, { code: 'REPO_ROOT_MISMATCH' });
    }
    return true;
  }

  async function head() {
    const { stdout } = await run(['rev-parse', 'HEAD']);
    return stdout.trim();
  }

  async function showUi(commit) {
    if (!HASH_RE.test(commit)) throw new GitError('非法的提交哈希', { code: 'BAD_HASH' });
    const result = await run(['show', `${commit}:${UI_PATH}`], { allowFailure: true });
    if (result.code !== 0) {
      throw new GitError(`提交 ${commit} 中没有 ui.json`, { code: 'UI_NOT_IN_COMMIT', stderr: result.stderr });
    }
    return result.stdout;
  }

  async function logUi(limit = 60) {
    const format = '%H%x1f%h%x1f%aI%x1f%an%x1f%s%x1f%b%x1e';
    const { stdout } = await run([
      '-c', 'i18n.logOutputEncoding=UTF-8',
      'log',
      '--no-color',
      '--no-decorate',
      `--max-count=${Math.max(1, Math.min(200, limit))}`,
      `--format=${format}`,
      '--',
      UI_PATH,
    ]);
    return stdout
      .split('\x1e')
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record) => {
        const [hash, short, date, author, subject, ...body] = record.split('\x1f');
        return { hash, short, date, author, subject, body: body.join('\x1f').trim() };
      });
  }

  async function previousUiCommit() {
    const commits = await logUi(2);
    if (commits.length < 2) return null;
    return commits[1];
  }

  function assetRels(ui) {
    const urls = new Set();
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (typeof node.src === 'string' && node.src.startsWith('/assets/uploads/')) urls.add(node.src);
      for (const child of node.children || []) visit(child);
    };
    visit(ui.layout);
    if (ui.background && typeof ui.background.image === 'string' && ui.background.image.startsWith('/assets/uploads/')) {
      urls.add(ui.background.image);
    }
    return [...urls].map((url) => {
      if (!ASSET_RE.test(url)) throw new GitError(`非法的素材路径：${url}`, { code: 'BAD_ASSET_PATH' });
      return path.posix.join('assets', 'uploads', path.posix.basename(url));
    });
  }

  async function commitUi({ userMessage, summary, assets = [], rollbackTo = '' }) {
    const relAssets = [];
    for (const asset of assets) {
      const normalized = asset.replaceAll('\\', '/');
      const basename = path.posix.basename(normalized);
      if (!ASSET_RE.test(`/assets/uploads/${basename}`)) {
        throw new GitError(`拒绝提交非法素材路径：${asset}`, { code: 'BAD_ASSET_PATH' });
      }
      relAssets.push(`assets/uploads/${basename}`);
    }
    const paths = [UI_PATH, ...new Set(relAssets)];

    await run(['add', '--', ...paths]);
    const diff = await run(['diff', '--cached', '--quiet', '--', ...paths], { allowFailure: true });
    if (diff.code === 0) {
      await run(['reset', '--quiet', '--', ...paths], { allowFailure: true });
      throw new GitError('界面没有变化，未创建提交', { code: 'NO_CHANGES' });
    }

    const message = buildCommitMessage({ userMessage, summary, rollbackTo });
    const commit = await run([
      '-c', 'commit.gpgsign=false',
      '-c', 'user.name=MORPH',
      '-c', 'user.email=morph@local',
      '-c', 'i18n.commitEncoding=UTF-8',
      'commit',
      '--no-verify',
      '--cleanup=verbatim',
      '-m', message,
      '--',
      ...paths,
    ], { allowFailure: true, timeout: 30_000 });

    if (commit.code !== 0) {
      await run(['reset', '--quiet', '--', ...paths], { allowFailure: true });
      throw new GitError('自动提交失败，界面未应用', {
        code: 'COMMIT_FAILED',
        stderr: String(commit.stderr || commit.stdout || '').slice(0, 2000),
      });
    }
    const hash = await head();
    return { hash, short: hash.slice(0, 7), message, paths };
  }

  async function commitPersona({ userMessage = '更新翔小弟人设', summary = '修改人设', avatar = '' } = {}) {
    const paths = ['persona/xiangxiaodi.md'];
    if (typeof avatar === 'string' && AVATAR_RE.test(avatar)) {
      const match = /^\/assets\/(.+)$/.exec(avatar);
      if (match) paths.push(path.posix.join('assets', match[1]));
    }
    const unique = [...new Set(paths)];
    await run(['add', '--', ...unique]);
    const diff = await run(['diff', '--cached', '--quiet', '--', ...unique], { allowFailure: true });
    if (diff.code === 0) {
      await run(['reset', '--quiet', '--', ...unique], { allowFailure: true });
      throw new GitError('人设没有变化，未创建提交', { code: 'NO_CHANGES' });
    }
    const message = [
      `persona: ${subjectFrom(userMessage)}`,
      '',
      '用户操作:',
      cleanMessage(userMessage, 2000) || '（未记录）',
      '',
      `变更摘要: ${cleanMessage(summary, 300) || '修改人设'}`,
      '提交者: MORPH 自动提交',
    ].join('\n');
    const commit = await run([
      '-c', 'commit.gpgsign=false',
      '-c', 'user.name=MORPH',
      '-c', 'user.email=morph@local',
      '-c', 'i18n.commitEncoding=UTF-8',
      'commit',
      '--no-verify',
      '--cleanup=verbatim',
      '-m', message,
      '--',
      ...unique,
    ], { allowFailure: true, timeout: 30_000 });
    if (commit.code !== 0) {
      await run(['reset', '--quiet', '--', ...unique], { allowFailure: true });
      throw new GitError('人设自动提交失败，修改未保存', {
        code: 'COMMIT_FAILED',
        stderr: String(commit.stderr || commit.stdout || '').slice(0, 2000),
      });
    }
    const hash = await head();
    return { hash, short: hash.slice(0, 7), message, paths: unique };
  }

  async function statusPorcelain() {
    const { stdout } = await run(['status', '--porcelain=v1']);
    return stdout.trim();
  }

  return {
    root,
    gitBin,
    version,
    assertRepository,
    head,
    showUi,
    logUi,
    previousUiCommit,
    assetRels,
    commitUi,
    commitPersona,
    statusPorcelain,
  };
}
