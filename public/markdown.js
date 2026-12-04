/**
 * A deliberately small Markdown renderer for chat messages.
 *
 * Raw HTML is escaped before any formatting. Markdown links and images are
 * accepted only for https:// URLs (or our own upload paths); everything else
 * stays visible as plain text. Code spans are tokenised so emphasis never
 * reaches inside them.
 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

function unescapeAmp(value) {
  return String(value).replaceAll('&amp;', '&');
}

function safeUrl(raw) {
  const url = unescapeAmp(raw).trim();
  if (/^\/assets\/uploads\/[a-f0-9]{64}\.(?:png|jpg|webp|gif)$/i.test(url)) return url;
  if (url === '/assets/placeholder-avatar.svg') return url;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  return parsed.href;
}

function autolinkToken(url) {
  const safe = safeUrl(url);
  if (!safe) return null;
  return `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(url.replace(/[.,;:!?]+$/, ''))}</a>`;
}

function inline(text) {
  const saved = [];
  const hold = (html) => {
    const token = `\u0000T${saved.length}\u0000`;
    saved.push(html);
    return token;
  };

  let value = text;

  // Images first so their alt text is not processed as a link.
  value = value.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, rawUrl) => {
    const url = safeUrl(rawUrl);
    if (!url) return match;
    return hold(`<img src="${escapeHtml(url)}" alt="${escapeHtml(unescapeAmp(alt))}" loading="lazy" referrerpolicy="no-referrer">`);
  });

  // Links.
  value = value.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, rawUrl) => {
    const url = safeUrl(rawUrl);
    if (!url) return match;
    return hold(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`);
  });

  // Bare https URLs.
  value = value.replace(/(^|[\s(])(https:\/\/[^\s<>\u0000]+)/g, (match, prefix, url) => {
    const trailing = /[.,;:!?]+$/.exec(url)?.[0] || '';
    const clean = trailing ? url.slice(0, -trailing.length) : url;
    const html = autolinkToken(clean);
    if (!html) return match;
    return `${prefix}${hold(html)}${trailing}`;
  });

  value = value
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  // Inline code is stored from the escaped source, so it is inert.
  const codeSpans = [];
  value = value.replace(/`([^`\n]+)`/g, (match, code) => {
    const token = `\u0000C${codeSpans.length}\u0000`;
    codeSpans.push(code);
    return token;
  });

  value = value.replace(/\u0000C(\d+)\u0000/g, (match, index) => `<code>${codeSpans[Number(index)] ?? ''}</code>`);
  value = value.replace(/\u0000T(\d+)\u0000/g, (match, index) => saved[Number(index)] ?? '');
  return value;
}

function isSpecial(line) {
  const trimmed = line.trim();
  return (
    trimmed === '' ||
    /^#{1,4}\s+/.test(trimmed) ||
    /^(?:---|\*\*\*|___)$/.test(trimmed) ||
    /^>\s?/.test(trimmed) ||
    /^[-*+]\s+/.test(trimmed) ||
    /^\d+[.)]\s+/.test(trimmed) ||
    /^\u0000B\d+\u0000$/.test(trimmed)
  );
}

function renderTable(lines, start) {
  if (start + 1 >= lines.length) return null;
  const header = lines[start].trim();
  const divider = lines[start + 1].trim();
  if (!header.includes('|') || !/^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/.test(divider)) return null;
  const split = (line) => line.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
  const head = split(header);
  const rows = [];
  let index = start + 2;
  while (index < lines.length && lines[index].includes('|') && lines[index].trim() !== '') {
    rows.push(split(lines[index]));
    index += 1;
  }
  const headHtml = head.map((cell) => `<th>${inline(cell)}</th>`).join('');
  const bodyHtml = rows.map((cells) => `<tr>${cells.map((cell) => `<td>${inline(cell)}</td>`).join('')}</tr>`).join('');
  return {
    html: `<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`,
    next: index,
  };
}

export function renderMarkdown(source) {
  let text = String(source ?? '').replace(/\r\n?/g, '\n');

  const blocks = [];
  text = text.replace(/```([a-zA-Z0-9_+#.-]*)[ \t]*\n([\s\S]*?)```/g, (match, lang, code) => {
    const token = `\u0000B${blocks.length}\u0000`;
    blocks.push({ lang: lang.toLowerCase(), code });
    return `\n${token}\n`;
  });

  const escaped = escapeHtml(text);
  const lines = escaped.split('\n');
  const out = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (trimmed === '') {
      index += 1;
      continue;
    }

    const block = /^\u0000B(\d+)\u0000$/.exec(trimmed);
    if (block) {
      const data = blocks[Number(block[1])];
      const langClass = data && data.lang ? ` class="language-${escapeHtml(data.lang)}"` : '';
      out.push(`<pre><code${langClass}>${escapeHtml(data?.code ?? '')}</code></pre>`);
      index += 1;
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      out.push('<hr>');
      index += 1;
      continue;
    }

    const table = renderTable(lines, index);
    if (table) {
      out.push(table.html);
      index = table.next;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoted = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quoted.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      out.push(`<blockquote>${quoted.map((part) => inline(part)).join('<br>')}</blockquote>`);
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (index < lines.length && /^[-*+]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^[-*+]\s+/, ''));
        index += 1;
      }
      out.push(`<ul>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`);
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (index < lines.length && /^\d+[.)]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^\d+[.)]\s+/, ''));
        index += 1;
      }
      out.push(`<ol>${items.map((item) => `<li>${inline(item)}</li>`).join('')}</ol>`);
      continue;
    }

    const paragraph = [trimmed];
    index += 1;
    while (index < lines.length && !isSpecial(lines[index])) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    out.push(`<p>${paragraph.map((part) => inline(part)).join('<br>')}</p>`);
  }

  return out.join('\n');
}
