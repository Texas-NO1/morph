import { spawn } from 'node:child_process';
import { buildModelMessages } from './prompt.js';
import { ModelError, extractJson, normalizePlan } from './shared.js';

function parseCommand(raw) {
  if (!raw) {
    throw new ModelError('MODEL_PROVIDER=cli 时必须设置 MODEL_CLI_COMMAND（JSON 数组）', { code: 'MODEL_CONFIG' });
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ModelError('MODEL_CLI_COMMAND 必须是 JSON 数组，例如 ["ollama","run","qwen2.5:7b"]', { code: 'MODEL_CONFIG' });
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((part) => typeof part !== 'string' || !part)) {
    throw new ModelError('MODEL_CLI_COMMAND 必须是非空字符串数组', { code: 'MODEL_CONFIG' });
  }
  return parsed;
}

function runCommand(command, prompt, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command[0], command.slice(1), {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      });
    } catch (error) {
      reject(new ModelError(`无法启动本地模型命令：${error.message}`, { code: 'MODEL_UNAVAILABLE' }));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(reject, new ModelError('本地模型命令超时', { code: 'MODEL_TIMEOUT' }));
    }, timeoutMs);
    timer.unref?.();

    child.on('error', (error) => {
      finish(reject, new ModelError(`本地模型命令启动失败：${error.message}`, { code: 'MODEL_UNAVAILABLE' }));
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 4 * 1024 * 1024) {
        try { child.kill(); } catch { /* ignore */ }
        finish(reject, new ModelError('本地模型输出过大', { code: 'MODEL_OUTPUT_TOO_LARGE' }));
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 128 * 1024) stderr = stderr.slice(-128 * 1024);
    });
    child.on('close', (code) => {
      if (code !== 0) {
        finish(reject, new ModelError(`本地模型命令退出码 ${code}`, { code: 'MODEL_CLI_FAILED', detail: stderr.slice(0, 1000) }));
        return;
      }
      finish(resolve, stdout);
    });
    child.stdin.on('error', () => { /* command may not read stdin */ });
    child.stdin.end(prompt);
  });
}

export function createCliModel(config) {
  const command = parseCommand(config.cliCommand);
  return {
    provider: 'cli',
    model: command.join(' '),
    async plan({ messages, ui, attachments = [], validationErrors = [], persona = null, runtime = null }) {
      const modelMessages = buildModelMessages({ messages, ui, attachments, validationErrors, persona, runtime });
      const prompt = modelMessages.map((message) => `### ${message.role}\n${message.content}`).join('\n\n');
      const output = await runCommand(command, prompt, config.timeoutMs);
      return normalizePlan(extractJson(output));
    },
  };
}
