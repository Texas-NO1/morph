import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIR = path.resolve(SRC_DIR, '..');

export function loadEnvFile(file = path.join(APP_DIR, '.env')) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

async function readOrCreate(file, factory) {
  try {
    return (await fsp.readFile(file, 'utf8')).trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const value = factory();
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, `${value}\n`, { mode: 0o600, flag: 'wx' }).catch(async (writeError) => {
      if (writeError.code !== 'EEXIST') throw writeError;
    });
    return value;
  }
}

function generatePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(16);
  let out = '';
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return out;
}

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export async function buildConfig(overrides = {}) {
  loadEnvFile(overrides.envFile || path.join(APP_DIR, '.env'));

  const root = path.resolve(overrides.root || process.env.MORPH_ROOT || APP_DIR);
  const dataDir = path.resolve(overrides.dataDir || process.env.MORPH_DATA_DIR || path.join(root, 'data'));
  const uploadsDir = path.resolve(overrides.uploadsDir || process.env.MORPH_UPLOADS_DIR || path.join(root, 'assets', 'uploads'));
  const uiFile = path.resolve(overrides.uiFile || process.env.MORPH_UI_FILE || path.join(root, 'ui.json'));
  const publicDir = path.resolve(overrides.publicDir || path.join(APP_DIR, 'public'));

  await fsp.mkdir(dataDir, { recursive: true });
  await fsp.mkdir(uploadsDir, { recursive: true });

  let password = overrides.password ?? process.env.APP_PASSWORD;
  let generatedPassword = false;
  if (!password) {
    const passwordFile = path.join(dataDir, 'password.txt');
    const existed = fs.existsSync(passwordFile);
    password = await readOrCreate(passwordFile, generatePassword);
    generatedPassword = !existed;
  }
  password = String(password);
  if (password.length < 6 || password.length > 200) {
    throw new Error('APP_PASSWORD 长度必须在 6–200 个字符之间');
  }

  const secretFile = path.join(dataDir, 'session-secret');
  let sessionSecret = overrides.sessionSecret ?? process.env.SESSION_SECRET;
  if (!sessionSecret) {
    sessionSecret = await readOrCreate(secretFile, () => crypto.randomBytes(32).toString('hex'));
  }
  if (String(sessionSecret).length < 32) {
    throw new Error('SESSION_SECRET 至少需要 32 个字符');
  }

  const provider = String(overrides.modelProvider || process.env.MODEL_PROVIDER || 'qoder').toLowerCase();
  if (!['mock', 'qoder', 'openai', 'cli'].includes(provider)) {
    throw new Error(`未知的 MODEL_PROVIDER: ${provider}（可选 qoder / mock / openai / cli）`);
  }

  return {
    appDir: APP_DIR,
    root,
    dataDir,
    uploadsDir,
    uiFile,
    publicDir,
    host: overrides.host ?? process.env.HOST ?? '127.0.0.1',
    port: overrides.port ?? positiveInt(process.env.PORT, 3000),
    password,
    generatedPassword,
    sessionSecret: String(sessionSecret),
    sessionTtlMs: positiveInt(process.env.SESSION_TTL_HOURS, 12) * 60 * 60 * 1000,
    cookieSecure: overrides.cookieSecure ?? process.env.COOKIE_SECURE === '1',
    gitBin: overrides.gitBin ?? process.env.GIT_BIN ?? 'git',
    maxUploadBytes: 2 * 1024 * 1024,
    model: {
      provider,
      openaiBaseUrl: (overrides.openaiBaseUrl ?? process.env.OPENAI_BASE_URL ?? 'http://127.0.0.1:11434/v1').replace(/\/+$/, ''),
      openaiApiKey: overrides.openaiApiKey ?? process.env.OPENAI_API_KEY ?? '',
      openaiModel: overrides.openaiModel ?? process.env.OPENAI_MODEL ?? 'qwen2.5:7b',
      cliCommand: overrides.cliCommand ?? process.env.MODEL_CLI_COMMAND ?? '',
      qoderBin: overrides.qoderBin ?? process.env.QODER_BIN ?? '',
      qoderModel: overrides.qoderModel ?? process.env.QODER_MODEL ?? '',
      qoderWorkDir: path.resolve(
        overrides.qoderWorkDir
          ?? process.env.QODER_WORK_DIR
          ?? path.join(dataDir, 'qoder'),
      ),
      qoderTimeoutMs: positiveInt(process.env.QODER_TIMEOUT_MS, 180_000),
      timeoutMs: positiveInt(process.env.MODEL_TIMEOUT_MS, 90_000),
    },
  };
}
