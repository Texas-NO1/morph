import { LIGHT_THEME, UI_VERSION, serializeUi, validateUi } from './ui-schema.js';

/**
 * The factory interface.  It intentionally has no avatar: one of the
 * acceptance scenarios is asking for a centred avatar and seeing it appear.
 */
export const DEFAULT_UI = {
  version: UI_VERSION,
  theme: { ...LIGHT_THEME },
  background: {
    color: '#f7fbf9',
    image: null,
    overlay: 0.2,
    blur: 0,
  },
  layout: {
    type: 'center',
    id: 'root',
    gap: 0,
    padding: 32,
    maxWidth: 1040,
    children: [
      {
        type: 'column',
        id: 'stage',
        gap: 16,
        padding: 0,
        maxWidth: 920,
        children: [
          {
            type: 'text',
            id: 'brand',
            text: 'MORPH · 翔小弟',
            variant: 'brand',
            align: 'center',
          },
          {
            type: 'text',
            id: 'headline',
            text: '我不是大肥鱼。',
            variant: 'h1',
            align: 'center',
          },
          {
            type: 'text',
            id: 'subline',
            text: '一个会聊天、能办事的 Agent；这个页面，也能按你的话重新长出来。',
            variant: 'caption',
            align: 'center',
          },
          {
            type: 'chat',
            id: 'chat',
          },
        ],
      },
    ],
  },
};

export function defaultUi() {
  const result = validateUi(structuredClone(DEFAULT_UI));
  if (!result.ok) throw new Error(`默认界面配置无效：${JSON.stringify(result.errors)}`);
  return result.ui;
}

export function defaultUiText() {
  return serializeUi(defaultUi());
}
