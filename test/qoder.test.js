import test from 'node:test';
import assert from 'node:assert/strict';
import { collectQoderStream } from '../src/model/qoder.js';

test('qoder stream collects assistant text and session id', () => {
  const lines = [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's-1' }),
    JSON.stringify({
      type: 'assistant',
      session_id: 's-1',
      message: { role: 'assistant', content: [{ type: 'text', text: '{"action":"chat","reply":"你好"}' }] },
    }),
  ];
  const state = collectQoderStream(lines);
  assert.equal(state.assistantText, '{"action":"chat","reply":"你好"}');
  assert.equal(state.sessionId, 's-1');
});

test('qoder stream accepts content_block_delta and result', () => {
  const lines = [
    JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '{"action":' } },
    }),
    JSON.stringify({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '"chat","reply":"流式"}' } },
    }),
    JSON.stringify({ type: 'result', subtype: 'success', result: '{"action":"chat","reply":"最终"}' }),
  ];
  const state = collectQoderStream(lines);
  assert.equal(state.streamText, '{"action":"chat","reply":"流式"}');
  assert.equal(state.resultText, '{"action":"chat","reply":"最终"}');
});

test('qoder stream captures error result', () => {
  const state = collectQoderStream([
    JSON.stringify({ type: 'result', is_error: true, result: 'not logged in' }),
  ]);
  assert.equal(state.error, 'not logged in');
});
