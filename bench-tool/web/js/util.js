// Utility functions for formatting and rendering

// DOM helper (local copy to avoid circular import)
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (typeof v === 'boolean') { if (v) el[k] = true; }
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}
// Format duration in ms to human readable
export function formatDuration(ms) {
  if (ms == null) return '-';
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}h ${m % 60}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

// Format cost in USD
export function formatCost(usd) {
  if (usd == null) return '-';
  return `$${usd.toFixed(2)}`;
}

// Format token count
export function formatTokens(n) {
  if (n == null) return '-';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

// Relative time, for example "5m ago". `ts` is in milliseconds, as the server sends it.
export function formatTimeText(ts) {
  if (ts == null) return '-';
  const d = new Date(ts);
  const diff = (Date.now() - ts) / 1000;
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return d.toLocaleDateString();
}

// Calls `fn` again `ms` after the last call ends, so that slow answers never pile up into
// many open requests. Waits while the tab is hidden. Returns a function that stops it.
export function poll(fn, ms) {
  let timer = null;
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    if (document.visibilityState === 'visible') {
      try {
        await fn();
      } catch (e) {
        console.error('Poll error:', e);
      }
    }
    if (!stopped) timer = setTimeout(tick, ms);
  };
  timer = setTimeout(tick, ms);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

// Create status chip
export function statusChip(status) {
  return h('span', { class: `chip chip-${status}` }, status);
}

const ACTIVE_STATUSES = ['queued', 'preparing', 'running', 'checking', 'judging'];

export function isActiveStatus(status) {
  return ACTIVE_STATUSES.includes(status);
}

// The steps of a run, in order. A finished run ends on its final status.
const STEPS = [['queued', 'Queued'], ['preparing', 'Prepare'], ['running', 'Agent'], ['checking', 'Checks'], ['judging', 'Judge'], ['done', 'Done']];

export function stepper(status) {
  const finished = !isActiveStatus(status);
  const current = finished ? STEPS.length - 1 : STEPS.findIndex(([s]) => s === status);
  const el = h('ol', { class: 'stepper' });
  STEPS.forEach(([, label], i) => {
    const cls = i < current ? 'step-past' : i > current ? '' : finished ? `step-end step-${status}` : 'step-now';
    el.appendChild(h('li', { class: cls }, i === current && finished ? status : label));
  });
  return el;
}

// While the agent works: how much of the task's time limit it has used.
export function timeBar(run) {
  if (run.status !== 'running' || !run.started_at || !run.timeout_sec) return null;
  const elapsed = Date.now() - run.started_at;
  const limit = run.timeout_sec * 1000;
  return h('div', { class: 'time-bar', title: `${formatDuration(elapsed)} of the ${formatDuration(limit)} limit` },
    h('div', { class: 'time-bar-inner', style: { width: `${Math.min(100, (elapsed / limit) * 100)}%` } }));
}

// Segment order in a batch bar: finished runs first, then the active ones, queued last.
const SEGMENTS = [['done', 'Done'], ['failed', 'Failed'], ['timeout', 'Timed out'], ['cancelled', 'Cancelled'],
  ['judging', 'Judging'], ['checking', 'Checking'], ['running', 'Running'], ['preparing', 'Preparing'], ['queued', 'Queued']];

// A batch's progress bar and one line of counts and time. `concurrency` is the server's run limit.
export function batchProgress(batch, concurrency) {
  const c = batch.counts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const finished = (c.done || 0) + (c.failed || 0) + (c.timeout || 0) + (c.cancelled || 0);
  const remaining = total - finished;
  const working = (c.preparing || 0) + (c.running || 0) + (c.checking || 0) + (c.judging || 0);
  const bar = h('div', { class: 'progress' });
  for (const [status, label] of SEGMENTS) {
    const n = c[status] || 0;
    if (n) bar.appendChild(h('div', { class: `progress-seg seg-${status}`, title: `${label}: ${n}`, style: { width: `${(n / (total || 1)) * 100}%` } }));
  }
  const parts = [`${finished} of ${total} finished`];
  const failed = (c.failed || 0) + (c.timeout || 0);
  if (failed) parts.push(`${failed} failed`);
  if (working) parts.push(`${working} running`);
  if (c.queued) parts.push(`${c.queued} queued`);
  if (batch.started_at) {
    parts.push(remaining ? `elapsed ${formatDuration(Date.now() - batch.started_at)}` : `took ${formatDuration(batch.finished_at - batch.started_at)}`);
  }
  // A rough estimate: the runs left, in waves of `concurrency`, at the mean time of a finished run.
  if (remaining && batch.mean_run_ms && concurrency) {
    parts.push(`about ${formatDuration(batch.mean_run_ms * Math.ceil(remaining / concurrency))} left`);
  }
  return h('div', { class: 'batch-progress' }, bar, h('div', { class: 'progress-text' }, parts.join(' · ')));
}

// Create score bar (0-100)
export function scoreBar(score, color = null) {
  if (score == null) return h('span', {}, '-');
  const pct = Math.max(0, Math.min(100, score));
  const c = color ?? (pct < 40 ? 'var(--score-low)' : pct < 70 ? 'var(--score-mid)' : 'var(--score-high)');
  return h('div', { class: 'score-bar' },
    h('div', { class: 'score-bar-inner', style: { width: pct + '%', background: c } })
  );
}

// Score color for matrix cells
export function scoreColor(score) {
  if (score == null) return 'var(--border)';
  if (score < 40) return 'var(--score-low)';
  if (score < 70) return 'var(--score-mid)';
  return 'var(--score-high)';
}

// Render diff patch
export function renderDiff(stat, patch) {
  const container = h('div', {});
  if (stat) {
    container.appendChild(h('pre', { class: 'diff-stat' }, stat));
  }
  if (!patch) {
    container.appendChild(h('p', {}, 'No changes'));
    return container;
  }
  const files = parseDiff(patch);
  for (const file of files) {
    const section = h('div', { class: 'collapsible diff-file open' });
    const header = h('div', { class: 'collapsible-header' }, file.filename);
    header.addEventListener('click', () => section.classList.toggle('open'));
    section.appendChild(header);
    const content = h('div', { class: 'collapsible-content' });
    const lines = h('div', { class: 'diff-lines' });
    for (const line of file.lines) {
      const lineEl = h('div', { class: line.type === '+' ? 'diff-add' : line.type === '-' ? 'diff-del' : '' });
      lineEl.appendChild(h('span', { class: 'diff-line-num' }, line.oldNum ?? ''));
      lineEl.appendChild(h('span', { class: 'diff-line-num' }, line.newNum ?? ''));
      lineEl.appendChild(document.createTextNode(line.text));
      lines.appendChild(lineEl);
    }
    content.appendChild(lines);
    section.appendChild(content);
    container.appendChild(section);
  }
  return container;
}

function parseDiff(patch) {
  const files = [];
  const lines = patch.split('\n');
  let currentFile = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      if (currentFile) files.push(currentFile);
      const match = line.match(/diff --git a\/(.+) b\/(.+)$/);
      currentFile = { filename: match ? match[2] : 'unknown', lines: [] };
      i++;
      continue;
    }
    if (line.startsWith('--- ')) { i++; continue; }
    if (line.startsWith('+++ ')) { i++; continue; }
    if (line.startsWith('@@ ')) {
      // Skip hunk header
      i++;
      continue;
    }
    if (currentFile) {
      const l = lines[i];
      if (l.startsWith('+')) {
        currentFile.lines.push({ type: '+', oldNum: null, newNum: '', text: l });
      } else if (l.startsWith('-')) {
        currentFile.lines.push({ type: '-', oldNum: '', newNum: null, text: l });
      } else if (l.startsWith(' ')) {
        currentFile.lines.push({ type: ' ', oldNum: '', newNum: '', text: l });
      }
    }
    i++;
  }
  if (currentFile) files.push(currentFile);
  return files;
}

// Simple markdown renderer (safe: escapes HTML, only supports subset)
export function renderMarkdown(text) {
  if (!text) return h('p', {}, '-');
  const container = h('div', { class: 'markdown' });
  const lines = text.split('\n');
  let i = 0;
  let inCodeBlock = false;
  let codeContent = [];
  let codeLang = '';
  let inList = false;
  let listItems = [];
  let listOrdered = false;

  function flushList() {
    if (listItems.length > 0) {
      const list = h(listOrdered ? 'ol' : 'ul', {});
      for (const item of listItems) {
        list.appendChild(h('li', {}, ...item));
      }
      container.appendChild(list);
      listItems = [];
    }
    inList = false;
  }

  function flushCodeBlock() {
    if (codeContent.length > 0) {
      container.appendChild(h('pre', {}, h('code', {}, codeContent.join('\n'))));
      codeContent = [];
    }
    inCodeBlock = false;
  }

  function parseInline(text) {
    const parts = [];
    let remaining = text;
    while (remaining) {
      // Bold **text**
      let match = remaining.match(/\*\*(.+?)\*\*/);
      if (match) {
        const [full, content] = match;
        const idx = remaining.indexOf(full);
        if (idx > 0) parts.push(parseInlineSimple(remaining.slice(0, idx)));
        parts.push(h('strong', {}, content));
        remaining = remaining.slice(idx + full.length);
        continue;
      }
      // Italic *text* or _text_
      match = remaining.match(/\*(.+?)\*|_(.+?)_/);
      if (match) {
        const full = match[0];
        const content = match[1] || match[2];
        const idx = remaining.indexOf(full);
        if (idx > 0) parts.push(parseInlineSimple(remaining.slice(0, idx)));
        parts.push(h('em', {}, content));
        remaining = remaining.slice(idx + full.length);
        continue;
      }
      // Inline code `text`
      match = remaining.match(/`([^`]+)`/);
      if (match) {
        const [full, content] = match;
        const idx = remaining.indexOf(full);
        if (idx > 0) parts.push(parseInlineSimple(remaining.slice(0, idx)));
        parts.push(h('code', {}, content));
        remaining = remaining.slice(idx + full.length);
        continue;
      }
      // Links [text](url) - only http(s)
      match = remaining.match(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
      if (match) {
        const [full, text, url] = match;
        const idx = remaining.indexOf(full);
        if (idx > 0) parts.push(parseInlineSimple(remaining.slice(0, idx)));
        parts.push(h('a', { href: url, target: '_blank', rel: 'noopener' }, text));
        remaining = remaining.slice(idx + full.length);
        continue;
      }
      break;
    }
    if (remaining) parts.push(parseInlineSimple(remaining));
    return parts;
  }

  function parseInlineSimple(text) {
    return document.createTextNode(text);
  }

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.startsWith('```')) {
      if (inCodeBlock) {
        flushCodeBlock();
      } else {
        flushList();
        inCodeBlock = true;
        codeLang = line.slice(3).trim();
        codeContent = [];
      }
      i++;
      continue;
    }
    if (inCodeBlock) {
      codeContent.push(line);
      i++;
      continue;
    }

    // Headers
    if (line.startsWith('# ')) {
      flushList();
      container.appendChild(h('h1', {}, line.slice(2)));
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      flushList();
      container.appendChild(h('h2', {}, line.slice(3)));
      i++;
      continue;
    }
    if (line.startsWith('### ')) {
      flushList();
      container.appendChild(h('h3', {}, line.slice(4)));
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      flushList();
      container.appendChild(h('blockquote', {}, ...parseInline(line.slice(2))));
      i++;
      continue;
    }

    // Lists
    const ulMatch = line.match(/^- (.+)$/);
    const olMatch = line.match(/^\d+\. (.+)$/);
    if (ulMatch || olMatch) {
      if (!inList) {
        inList = true;
        listOrdered = !!olMatch;
      }
      const content = ulMatch ? ulMatch[1] : olMatch[1];
      listItems.push(parseInline(content));
      i++;
      continue;
    }

    // Blank line ends list
    if (line.trim() === '') {
      flushList();
      container.appendChild(h('p', {}, ''));
      i++;
      continue;
    }

    // Paragraph
    flushList();
    container.appendChild(h('p', {}, ...parseInline(line)));
    i++;
  }

  flushList();
  flushCodeBlock();
  return container;
}
