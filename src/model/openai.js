import { buildModelMessages } from './prompt.js';
import { ModelError, extractJson, normalizePlan } from './shared.js';

function endpoint(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new ModelError('OPENAI_BASE_URL 不是合法 URL', { code: 'MODEL_CONFIG' });
  }
  const local = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    throw new ModelError('模型接口必须是 https，或本机 http://localhost', { code: 'MODEL_CONFIG' });
  }
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

function readContent(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content.map((part) => part?.text || '').join('');
  }
  return '';
}

export function createOpenAiModel(config) {
  const url = endpoint(config.openaiBaseUrl);
  const model = config.openaiModel;

  async function call(body) {
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.openaiApiKey ? { Authorization: `Bearer ${config.openaiApiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      throw new ModelError(
        error.name === 'TimeoutError'
          ? '模型请求超时'
          : `无法连接模型接口：${error.message}`,
        { code: 'MODEL_UNAVAILABLE', detail: String(error.message || '') },
      );
    }
    const text = await response.text();
    if (!response.ok) {
      throw new ModelError(`模型接口返回 HTTP ${response.status}`, {
        code: 'MODEL_HTTP_ERROR',
        status: response.status,
        detail: text.slice(0, 1200),
      });
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new ModelError('模型接口返回的不是 JSON', { code: 'BAD_MODEL_RESPONSE', detail: text.slice(0, 500) });
    }
    return data;
  }

  return {
    provider: 'openai',
    model,
    async plan({ messages, ui, attachments = [], validationErrors = [], persona = null, runtime = null }) {
      const chatMessages = buildModelMessages({ messages, ui, attachments, validationErrors, persona, runtime });
      const body = {
        model,
        messages: chatMessages,
        temperature: 0.2,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
      };
      let data;
      try {
        data = await call(body);
      } catch (error) {
        if (error.status === 400 || error.status === 422) {
          const { response_format: _ignored, ...plain } = body;
          data = await call(plain);
        } else {
          throw error;
        }
      }
      const message = data?.choices?.[0]?.message;
      if (!message) throw new ModelError('模型响应缺少 choices[0].message', { code: 'BAD_MODEL_RESPONSE' });
      const parsed = extractJson(readContent(message));
      const plan = normalizePlan(parsed);
      if (!plan.reasoning && typeof message.reasoning_content === 'string') {
        plan.reasoning = message.reasoning_content.trim().slice(0, 4000);
      }
      return plan;
    },
  };
}
