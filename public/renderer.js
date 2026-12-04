/**
 * Renders a validated UI document into the DOM.
 *
 * Every value placed in the document comes from the server-side whitelist
 * (src/ui-schema.js) and is inserted with textContent / safe attributes.  The
 * renderer never accepts HTML or inline event handlers from the document.
 */

const THEME_VARS = {
  background: '--bg',
  surface: '--surface',
  text: '--text',
  muted: '--muted',
  border: '--border',
  accent: '--accent',
};

const SHAPE_CLASS = { circle: '', rounded: 'shape-rounded' };
const TONE_CLASS = { surface: '', muted: 'tone-muted', accent: 'tone-accent' };

function make(tag, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

function applyTheme(container, ui) {
  const { theme } = ui;
  for (const [key, variable] of Object.entries(THEME_VARS)) {
    container.style.setProperty(variable, theme[key]);
  }
  container.style.setProperty('--radius', `${theme.radius}px`);
  container.style.setProperty('--font-scale', String(theme.fontScale));
  container.dataset.mode = theme.mode;
  container.style.color = theme.text;
  container.style.backgroundColor = ui.background.color;
}

function applyBackground(container, ui) {
  const image = ui.background.image;
  if (!image) return;
  const backdrop = make('div', 'ui-backdrop');
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.style.backgroundImage = `url("${image}")`;
  if (ui.background.blur > 0) {
    backdrop.style.filter = `blur(${ui.background.blur}px)`;
    backdrop.style.transform = 'scale(1.06)';
  }
  const overlay = make('div', 'ui-overlay');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.background = `rgba(3, 7, 18, ${ui.background.overlay})`;
  container.append(backdrop, overlay);
}

function fallbackAvatar(size) {
  const fallback = make('span', 'avatar-fallback');
  fallback.textContent = 'M';
  fallback.style.fontSize = `${Math.max(13, Math.round(size * 0.34))}px`;
  return fallback;
}

function avatarNode(node) {
  const wrap = make('div', `node node-avatar ${SHAPE_CLASS[node.shape] || ''}`);
  wrap.style.width = `${node.size}px`;
  wrap.style.height = `${node.size}px`;
  wrap.setAttribute('role', 'img');
  wrap.setAttribute('aria-label', node.alt || '头像');
  if (node.src) {
    const img = make('img');
    img.src = node.src;
    img.alt = node.alt || '';
    img.loading = 'eager';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.remove();
      wrap.append(fallbackAvatar(node.size));
    }, { once: true });
    wrap.append(img);
  } else {
    wrap.append(fallbackAvatar(node.size));
  }
  return wrap;
}

function imageNode(node) {
  const wrap = make('div', 'node node-image');
  wrap.style.width = `${node.width}px`;
  wrap.style.height = `${node.height}px`;
  wrap.style.maxWidth = '100%';
  wrap.style.borderRadius = `${node.radius}px`;
  wrap.style.overflow = 'hidden';
  const img = make('img');
  img.src = node.src;
  img.alt = node.alt || '';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.objectFit = node.fit;
  img.style.borderRadius = `${node.radius}px`;
  img.addEventListener('error', () => {
    img.classList.add('is-broken');
    wrap.classList.add('is-broken');
  }, { once: true });
  wrap.append(img);
  return wrap;
}

function textNode(node) {
  const element = make('p', `node node-text variant-${node.variant} align-${node.align}`);
  element.textContent = node.text;
  return element;
}

function buttonNode(node) {
  const wrap = make('div', 'node node-button');
  const button = make('button', `ui-button tone-${node.tone} size-${node.size}`);
  button.type = 'button';
  button.dataset.uiAction = node.action;
  button.textContent = node.label;
  wrap.append(button);
  return wrap;
}

function chatNode(preview, mountChat) {
  if (preview || !mountChat) {
    const placeholder = make('div', 'preview-chat-placeholder');
    const strong = make('strong');
    strong.textContent = '对话区';
    const span = make('span');
    span.textContent = '预览中不加载对话内容';
    placeholder.append(strong, span);
    return placeholder;
  }
  const mounted = mountChat();
  if (mounted) return mounted;
  const placeholder = make('div', 'preview-chat-placeholder');
  placeholder.textContent = '对话区';
  return placeholder;
}

function buildNode(node, options) {
  if (!node || typeof node !== 'object') return null;
  switch (node.type) {
    case 'center':
    case 'column':
    case 'row':
    case 'grid': {
      const element = make('div', `layout-${node.type}`);
      element.style.maxWidth = `${node.maxWidth}px`;
      element.style.padding = `${node.padding}px`;
      element.style.gap = `${node.gap}px`;
      if (node.type === 'grid') element.style.setProperty('--grid-columns', String(node.columns));
      for (const child of node.children || []) {
        const childElement = buildNode(child, options);
        if (childElement) element.append(childElement);
      }
      return element;
    }
    case 'card': {
      const element = make('div', `layout-card ${TONE_CLASS[node.tone] || ''}`);
      element.style.padding = `${node.padding}px`;
      for (const child of node.children || []) {
        const childElement = buildNode(child, options);
        if (childElement) element.append(childElement);
      }
      return element;
    }
    case 'avatar':
      return avatarNode(node);
    case 'image':
      return imageNode(node);
    case 'text':
      return textNode(node);
    case 'button':
      return buttonNode(node);
    case 'chat':
      return chatNode(options.preview, options.mountChat);
    default:
      return null;
  }
}

export function createRenderer({ mountChat = null, onAction = null } = {}) {
  function render(ui, container, { preview = false } = {}) {
    if (!ui || !container) throw new Error('render(ui, container) 需要完整参数');
    container.replaceChildren();
    applyTheme(container, ui);
    applyBackground(container, ui);
    const layout = buildNode(ui.layout, { preview, mountChat });
    if (layout) {
      layout.classList.add('root-layout');
      container.append(layout);
    }
  }

  function handleClick(event) {
    if (!onAction) return;
    const target = event.target instanceof Element ? event.target.closest('[data-ui-action]') : null;
    if (!target) return;
    onAction(target.dataset.uiAction, target);
  }

  return { render, handleClick };
}
