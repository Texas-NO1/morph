import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { buildModelMessages } from './prompt.js';
import { ModelError, extractJson, normalizePlan } from './shared.js';

const MAX_PROMPT = 24_000;

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part?.type === 'text' && typeof part.text === 'string') return part.text;
      return '';
    })
    .join('');
}

/**
 * Qoder CLI emits line-delimited JSON with -o stream-json.  Different
 * versions use Claude-Code-style envelopes; accept both the final assistant
 * message and content_block_delta events so a streaming upgrade does not
 * break the app.
 */
export function collectQoderStream(lines, onToken = null) {
  const state = { streamText: '', assistantText: '', resultText: '', sessionId: '', error: '', sawJson: false };
  const handle = (event) => {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'stream_event' && event.event) {
      const inner = event.event;
      if (inner.type === 'content_block_delta' && inner.delta?.type === 'text_delta' && typeof inner.delta.text === 'string') {
        state.streamText += inner.delta.text;
        onToken?.(inner.delta.text);
      }
      return;
    }
    if (event.type === 'assistant') {
      const message = event.message || event;
      const text = contentText(message.content);
      if (text) state.assistantText = text;
      state.sessionId ||= event.session_id || message.session_id || '';
      return;
    }
    if (event.type === 'result') {
      state.resultText = typeof event.result === 'string' ? event.result : contentText(event.result);
      state.sessionId ||= event.session_id || '';
      if (event.is_error) state.error = state.resultText || 'qodercli 返回错误结果';
      return;
    }
    if (event.type === 'error') {
      state.error = String(event.error?.message || event.message || event.error || 'qodercli 返回错误');
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    state.sawJson = true;
    handle(event);
  }
  return state;
}

function resolveBin(configured) {
  if (configured) return configured;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const candidates = [
      path.join(process.env.LOCALAPPDATA, 'Programs', 'QoderWork', 'resources', 'bin', 'qodercli.exe'),
      path.join(process.env.LOCALAPPDATA, 'Programs', 'Qoder', 'resources', 'bin', 'qodercli.exe'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return 'qodercli';
}

function runQoder({ bin, args, prompt, timeoutMs, cwd, onToken }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, {
        cwd,
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      reject(new ModelError(`无法启动 qodercli：${error.message}`, { code: 'QODER_UNAVAILABLE' }));
      return;
    }

    let stdout = '';
    let stderr = '';
    let lineBuffer = '';
    const lines = [];
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish(reject, new ModelError('qodercli 超时', { code: 'MODEL_TIMEOUT' }));
    }, timeoutMs);
    timer.unref?.();

    child.on('error', (error) => {
      finish(reject, new ModelError(`qodercli 启动失败：${error.message}`, {
        code: error.code === 'ENOENT' ? 'QODER_NOT_FOUND' : 'QODER_UNAVAILABLE',
      }));
    });
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 8 * 1024 * 1024) {
        try { child.kill(); } catch { /* ignore */ }
        finish(reject, new ModelError('qodercli 输出过大', { code: 'MODEL_OUTPUT_TOO_LARGE' }));
        return;
      }
      lineBuffer += chunk;
      let index;
      while ((index = lineBuffer.indexOf('\n')) >= 0) {
        const line = lineBuffer.slice(0, index).replace(/\r$/, '');
        lineBuffer = lineBuffer.slice(index + 1);
        lines.push(line);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 256 * 1024) stderr = stderr.slice(-256 * 1024);
    });
    child.on('close', (code) => {
      if (lineBuffer.trim()) lines.push(lineBuffer);
      const state = collectQoderStream(lines, onToken);
      if (code !== 0) {
        finish(reject, new ModelError(`qodercli 退出码 ${code}`, {
          code: 'QODER_FAILED',
          detail: (stderr || state.error || '').slice(0, 1200),
        }));
        return;
      }
      if (state.error) {
        finish(reject, new ModelError(state.error, { code: 'QODER_FAILED', detail: stderr.slice(0, 1200) }));
        return;
      }
      const output = state.resultText || state.assistantText || state.streamText;
      if (!output.trim()) {
        finish(reject, new ModelError('qodercli 没有输出内容', {
          code: 'BAD_MODEL_OUTPUT',
          detail: stderr.slice(0, 1200),
        }));
        return;
      }
      finish(resolve, { output, sessionId: state.sessionId });
    });
    child.stdin.on('error', () => { /* qodercli may not read stdin */ });
    child.stdin.end(prompt);
  });
}

export function createQoderModel(config) {
  const bin = resolveBin(config.qoderBin);
  const workDir = config.qoderWorkDir || path.join(os.tmpdir(), 'morph-qoder');
  fs.mkdirSync(workDir, { recursive: true });

  return {
    provider: 'qoder',
    model: config.qoderModel || 'qodercli',
    async plan({ messages, ui, attachments = [], validationErrors = [], persona = null, runtime = null, onToken = null }) {
      const modelMessages = buildModelMessages({ messages, ui, attachments, validationErrors, persona, runtime });
      let prompt = modelMessages
        .map((message) => `### ${message.role}\n${message.content}`)
        .join('\n\n');

      const args = ['-p', '-o', 'stream-json', '--tools', '', '--session-id', randomUUID(), '-w', workDir];
      if (config.qoderModel) args.push('--model', config.qoderModel);
      if (prompt.length > MAX_PROMPT) {
        const file = path.join(workDir, `prompt-${randomUUID()}.txt`);
        await fsp.writeFile(file, prompt, 'utf8');
        args.push('--attachment', file);
        prompt = '请阅读附件中的完整任务、当前界面和对话，然后严格按要求只输出 JSON。';
      }
      args.push('--', prompt);

      try {
        const { output } = await runQoder({
          bin,
          args,
          prompt,
          timeoutMs: config.qoderTimeoutMs || config.timeoutMs,
          cwd: workDir,
          onToken,
        });
        return normalizePlan(extractJson(output));
      } catch (error) {
        if (error instanceof ModelError) throw error;
        throw new ModelError(`qodercli 调用失败：${error.message}`, { code: 'QODER_FAILED' });
      }
    },
  };
}
