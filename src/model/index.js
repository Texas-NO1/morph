import { createCliModel } from './cli.js';
import { createMockModel } from './mock.js';
import { createOpenAiModel } from './openai.js';
import { createQoderModel } from './qoder.js';

export function createModel(config) {
  switch (config.provider) {
    case 'openai':
      return createOpenAiModel(config);
    case 'qoder':
      return createQoderModel(config);
    case 'cli':
      return createCliModel(config);
    case 'mock':
    default:
      return createMockModel();
  }
}
