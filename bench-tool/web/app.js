// agent-bench web UI
import * as api from './js/api.js';
import * as util from './js/util.js';
import * as router from './js/router.js';

// Global state
let statusData = { concurrency: 0, running: 0, queued: 0, data_dir: '' };
const blindMode = { enabled: localStorage.getItem('blindMode') === 'true', revealed: new Set() };

// DOM helpers
export function h(tag, attrs = {}, ...children) {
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

export function showError(msg, parent) {
  const el = h('div', { class: 'error' }, msg);
  parent.innerHTML = '';
  parent.appendChild(el);
}

export function showStatus(text, parent) {
  parent.innerHTML = '';
  parent.appendChild(document.createTextNode(text));
}

// Blind mode helpers
export function subjectName(run, showName = false) {
  if (!blindMode.enabled || showName || blindMode.revealed.has(run.id)) {
    return run.subject_name;
  }
  return 'Subject hidden';
}

export function revealSubject(runId) {
  blindMode.revealed.add(runId);
}

// Initialize app
async function init() {
  // Set up blind mode toggle
  const toggle = document.getElementById('blind-mode');
  toggle.checked = blindMode.enabled;
  toggle.addEventListener('change', () => {
    blindMode.enabled = toggle.checked;
    localStorage.setItem('blindMode', toggle.checked);
    blindMode.revealed.clear();
    router.navigate(location.hash || '#/');
  });

  // Status polling. The page renders first and does not wait for it, so a slow answer
  // cannot keep the app from showing.
  pollStatus();
  util.poll(pollStatus, 3000);

  // Set up navigation
  document.getElementById('nav').innerHTML = '';
  const navItems = [
    { href: '#/', label: 'Leaderboard' },
    { href: '#/charts', label: 'Charts' },
    { href: '#/runs', label: 'Runs' },
    { href: '#/new', label: 'New batch' },
    { href: '#/tasks', label: 'Tasks' },
    { href: '#/subjects', label: 'Subjects' },
  ];
  for (const item of navItems) {
    const a = h('a', { href: item.href }, item.label);
    document.getElementById('nav').appendChild(a);
  }

  // Handle hash changes
  window.addEventListener('hashchange', () => router.navigate(location.hash));
  router.navigate(location.hash || '#/');
}

// The header shows the queue, and while runs are active, one bar for all active batches. Click it to see them.
async function pollStatus() {
  try {
    const data = await api.getStatus();
    statusData = data;
    const statusEl = document.getElementById('status');
    const running = data.running || 0;
    const queued = data.queued || 0;
    statusEl.innerHTML = '';
    if (running + queued === 0) {
      statusEl.textContent = 'Idle';
      return;
    }
    const { batches } = await api.getBatches();
    let total = 0;
    let finished = 0;
    for (const b of batches) {
      const c = b.counts;
      const left = (c.queued || 0) + (c.preparing || 0) + (c.running || 0) + (c.checking || 0) + (c.judging || 0);
      if (!left) continue;
      const size = Object.values(c).reduce((a, n) => a + n, 0);
      total += size;
      finished += size - left;
    }
    const pct = total ? (finished / total) * 100 : 0;
    statusEl.appendChild(h('a', { href: '#/runs?status=active', class: 'header-progress', title: `${finished} of ${total} runs of the active batches finished` },
      h('span', { class: 'pulse' }),
      `${running} running · ${queued} queued`,
      h('span', { class: 'progress mini' }, h('span', { class: 'progress-seg seg-done', style: { width: `${pct}%` } })),
      `${finished}/${total}`));
  } catch (e) {
    const statusEl = document.getElementById('status');
    statusEl.innerHTML = '';
    statusEl.appendChild(h('span', { class: 'offline', title: e.message }, 'Server unreachable, retrying'));
  }
}

export function getStatusData() {
  return statusData;
}

export function getBlindMode() {
  return blindMode;
}

// Start the app
document.addEventListener('DOMContentLoaded', init);
