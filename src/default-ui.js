import { LIGHT_THEME, UI_VERSION, serializeUi, validateUi } from './ui-schema.js';

/**
 * The factory interface.  It intentionally has no avatar: one of the
 * acceptance scenarios is asking for a centred avatar and seeing it appear.
 */
export const DEFAULT_UI = {
  version: UI_VERSION,
  theme: { ...LIGHT_THEME },
  background: {
    color: '#f5f6fb',
    image: null,
    overlay: 0.32,
    blur: 0,
  },
  layout: {
    type: 'center',
    id: 'root',
    gap: 0,
    padding: 32,
    maxWidth: 1100,
    children: [
      {
        type: 'column',
        id: 'stage',
        gap: 18,
        padding: 0,
        maxWidth: 900,
        children: [
          {
            type: 'text',
            id: 'brand',
            text: 'MORPH',
            variant: 'brand',
            align: 'center',
          },
          {
            type: 'text',
            id: 'headline',
            text: '说一句话，界面自己长出来。',
            variant: 'h1',
            align: 'center',
          },
          {
            type: 'text',
            id: 'subline',
            text: '直接描述你想要的界面；改动会先预览，确认后写入 git。',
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
