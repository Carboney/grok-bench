/**
 * XSS-safe DOM-based Markdown renderer with lightweight syntax highlighting
 * and Modern Web Guidance Invoker Command copy buttons.
 */

let codeBlockCounter = 0;

const KEYWORD_RE = /\b(const|let|var|function|async|await|return|if|else|for|while|try|catch|throw|new|import|from|export|default|class|interface|type|def|with|as|in|not|and|or|None|True|False|true|false|null|undefined|local|end|then)\b/g;

function highlightCodeLine(line, container) {
  // Handle single-line comments first
  const commentIdx = findCommentStart(line);
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : '';

  // Tokenize strings, numbers, and keywords cleanly via text nodes
  const tokenRe = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b(?:const|let|var|function|async|await|return|if|else|for|while|try|catch|throw|new|import|from|export|default|class|interface|type|def|with|as|in|not|and|or|None|True|False|true|false|null|undefined|local|end|then)\b)/g;

  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(codePart)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(codePart.slice(lastIndex, match.index)));
    }
    const token = match[0];
    const span = document.createElement('span');
    if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      span.className = 'tok-str';
    } else if (/^\d/.test(token)) {
      span.className = 'tok-num';
    } else if (KEYWORD_RE.test(token)) {
      span.className = 'tok-kw';
    }
    KEYWORD_RE.lastIndex = 0;
    span.textContent = token;
    container.appendChild(span);
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < codePart.length) {
    container.appendChild(document.createTextNode(codePart.slice(lastIndex)));
  }

  if (commentPart) {
    const cSpan = document.createElement('span');
    cSpan.className = 'tok-com';
    cSpan.textContent = commentPart;
    container.appendChild(cSpan);
  }
}

function findCommentStart(line) {
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const prev = i > 0 ? line[i - 1] : '';
    if (prev === '\\') continue;
    if (ch === "'" && !inDouble && !inBacktick) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && !inBacktick) inDouble = !inDouble;
    else if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;
    else if (!inSingle && !inDouble && !inBacktick) {
      if (ch === '/' && line[i + 1] === '/') return i;
      if (ch === '#' && (i === 0 || /\s/.test(prev))) return i;
      if (ch === '-' && line[i + 1] === '-' && (i === 0 || /\s/.test(prev))) return i;
    }
  }
  return -1;
}

function appendInlineFormatted(text, parent) {
  // Supports `code`, **bold**, and *italic* safely via textContent
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) {
      parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    }
    const token = match[0];
    if (token.startsWith('`')) {
      const el = document.createElement('code');
      el.textContent = token.slice(1, -1);
      parent.appendChild(el);
    } else if (token.startsWith('**')) {
      const el = document.createElement('strong');
      el.textContent = token.slice(2, -2);
      parent.appendChild(el);
    } else {
      const el = document.createElement('em');
      el.textContent = token.slice(1, -1);
      parent.appendChild(el);
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) {
    parent.appendChild(document.createTextNode(text.slice(last)));
  }
}

function createCodeWindow(lang, codeText) {
  codeBlockCounter += 1;
  const codeId = `gb-code-${codeBlockCounter}`;

  const wrap = document.createElement('div');
  wrap.className = 'code-window';

  const bar = document.createElement('div');
  bar.className = 'code-window-bar';

  const label = document.createElement('span');
  label.className = 'code-filename mono';
  label.textContent = lang || 'text';

  const copyWrap = document.createElement('span');
  copyWrap.className = 'copy-wrap';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'copy-btn';
  btn.setAttribute('command', '--copy');
  btn.setAttribute('commandfor', codeId);
  btn.setAttribute('aria-label', `Copy ${lang || 'code'} snippet`);

  const btnText = document.createElement('span');
  btnText.textContent = 'Copy';
  btn.appendChild(btnText);

  const tip = document.createElement('span');
  tip.className = 'copy-tip';
  tip.setAttribute('role', 'status');

  copyWrap.append(btn, tip);
  bar.append(label, copyWrap);

  const pre = document.createElement('pre');
  pre.className = 'code-pre';

  const code = document.createElement('code');
  code.id = codeId;
  code.className = 'mono';

  const lines = codeText.replace(/\n$/, '').split('\n');
  lines.forEach((line, idx) => {
    highlightCodeLine(line, code);
    if (idx < lines.length - 1) {
      code.appendChild(document.createTextNode('\n'));
    }
  });

  pre.appendChild(code);
  wrap.append(bar, pre);
  return wrap;
}

export function renderMarkdownToElement(markdown, container, { isStreaming = false } = {}) {
  const frag = document.createDocumentFragment();
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');

  let i = 0;
  let currentList = null;

  const flushList = () => {
    if (currentList) {
      frag.appendChild(currentList);
      currentList = null;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks
    const fenceMatch = line.match(/^```([\w-]*)/);
    if (fenceMatch) {
      flushList();
      const lang = fenceMatch[1] || 'code';
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].startsWith('```')) i += 1;
      frag.appendChild(createCodeWindow(lang, codeLines.join('\n')));
      continue;
    }

    // Blank line
    if (!line.trim()) {
      flushList();
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{2,4})\s+(.+)$/);
    if (headingMatch) {
      flushList();
      const level = Math.min(4, Math.max(2, headingMatch[1].length));
      const h = document.createElement(`h${level}`);
      appendInlineFormatted(headingMatch[2], h);
      frag.appendChild(h);
      i += 1;
      continue;
    }

    // Unordered list
    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (!currentList || currentList.tagName !== 'UL') {
        flushList();
        currentList = document.createElement('ul');
      }
      const li = document.createElement('li');
      appendInlineFormatted(ulMatch[1], li);
      currentList.appendChild(li);
      i += 1;
      continue;
    }

    // Ordered list
    const olMatch = line.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (!currentList || currentList.tagName !== 'OL') {
        flushList();
        currentList = document.createElement('ol');
      }
      const li = document.createElement('li');
      appendInlineFormatted(olMatch[1], li);
      currentList.appendChild(li);
      i += 1;
      continue;
    }

    // Paragraph
    flushList();
    const paraLines = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !/^(#{2,4}\s+|[-*]\s+|\d+\.\s+)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    const p = document.createElement('p');
    appendInlineFormatted(paraLines.join(' '), p);
    frag.appendChild(p);
  }

  flushList();

  if (isStreaming) {
    const caret = document.createElement('span');
    caret.className = 'streaming-caret';
    caret.setAttribute('aria-hidden', 'true');
    const lastEl = frag.lastElementChild;
    if (lastEl && lastEl.tagName === 'P') {
      lastEl.appendChild(caret);
    } else {
      frag.appendChild(caret);
    }
  }

  container.replaceChildren(frag);
}
