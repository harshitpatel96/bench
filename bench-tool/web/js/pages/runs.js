// Runs list page: batch progress at the top, then every run, live while anything is active.
import * as api from '../api.js';
import * as util from '../util.js';
import { h, showError, subjectName, getStatusData } from '../../app.js';

// The stop function of the page's util.poll, or null.
let stopPoll = null;
let currentFilters = {};
// True while the last render showed an active batch or run, so the next poll renders the final state too.
let wasActive = false;

export function render(container, param, path) {
  stopPoll?.();
  stopPoll = null;

  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'Runs'));

  // Parse filters from hash
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  currentFilters = {
    batch_id: params.get('batch_id') || '',
    task_id: params.get('task_id') || '',
    subject_id: params.get('subject_id') || '',
    status: params.get('status') || '',
  };

  // Filters
  const filters = h('div', { class: 'filters' });

  // Task filter
  filters.appendChild(h('label', {}, 'Task: ',
    h('select', { id: 'filter-task' },
      h('option', { value: '' }, 'All'),
      // Will populate async
    )
  ));

  // Subject filter
  filters.appendChild(h('label', {}, 'Subject: ',
    h('select', { id: 'filter-subject' },
      h('option', { value: '' }, 'All'),
    )
  ));

  // Status filter
  filters.appendChild(h('label', {}, 'Status: ',
    h('select', { id: 'filter-status' },
      h('option', { value: '' }, 'All'),
      h('option', { value: 'active' }, 'Active'),
      ...['queued', 'preparing', 'running', 'checking', 'judging', 'done', 'failed', 'timeout', 'cancelled']
        .map(s => h('option', { value: s }, s))
    )
  ));

  // Apply button
  const applyBtn = h('button', {}, 'Apply');
  applyBtn.addEventListener('click', applyFilters);
  filters.appendChild(applyBtn);

  // Clear button
  const clearBtn = h('button', {}, 'Clear');
  clearBtn.addEventListener('click', () => {
    currentFilters = { batch_id: '', task_id: '', subject_id: '', status: '' };
    applyFilters();
  });
  filters.appendChild(clearBtn);

  container.appendChild(filters);

  // New batch button
  const newBtn = h('button', { class: 'primary' }, 'New batch');
  newBtn.addEventListener('click', () => { location.hash = '#/new'; });
  container.appendChild(newBtn);

  // Batch progress and table containers
  const batchPanel = h('div', { id: 'batch-panel' });
  container.appendChild(batchPanel);
  const tableContainer = h('div', { id: 'runs-table' });
  container.appendChild(tableContainer);

  // Load filter options and data
  loadFiltersAndData(tableContainer);

  // Poll every 2 s. The page re-renders only while something is active, or just finished.
  stopPoll = util.poll(() => poll(tableContainer), 2000);

  // Cleanup on page leave
  return () => {
    stopPoll?.();
    stopPoll = null;
  };
}

async function loadFiltersAndData(tableContainer) {
  try {
    const [tasksData, subjectsData] = await Promise.all([api.getTasks(), api.getSubjects()]);

    // Populate filters
    const taskSelect = document.getElementById('filter-task');
    const subjectSelect = document.getElementById('filter-subject');

    tasksData.tasks.sort((a, b) => a.id.localeCompare(b.id));
    for (const t of tasksData.tasks) {
      taskSelect.appendChild(h('option', { value: t.id }, t.id));
    }

    subjectsData.subjects.sort((a, b) => a.name.localeCompare(b.name));
    for (const s of subjectsData.subjects) {
      subjectSelect.appendChild(h('option', { value: s.id }, s.name));
    }

    // Set current values
    if (currentFilters.task_id) taskSelect.value = currentFilters.task_id;
    if (currentFilters.subject_id) subjectSelect.value = currentFilters.subject_id;
    if (currentFilters.status) document.getElementById('filter-status').value = currentFilters.status;

    // Load data
    await loadRuns(tableContainer);
  } catch (e) {
    showError(e.message, tableContainer);
  }
}

function applyFilters() {
  const task = document.getElementById('filter-task').value;
  const subject = document.getElementById('filter-subject').value;
  const status = document.getElementById('filter-status').value;

  currentFilters.task_id = task;
  currentFilters.subject_id = subject;
  currentFilters.status = status;

  const params = new URLSearchParams();
  if (currentFilters.batch_id) params.set('batch_id', currentFilters.batch_id);
  if (task) params.set('task_id', task);
  if (subject) params.set('subject_id', subject);
  if (status) params.set('status', status);

  location.hash = '#/runs' + (params.toString() ? '?' + params : '');
}

async function loadRuns(container) {
  try {
    const params = {};
    if (currentFilters.batch_id) params.batch_id = currentFilters.batch_id;
    if (currentFilters.task_id) params.task_id = currentFilters.task_id;
    if (currentFilters.subject_id) params.subject_id = currentFilters.subject_id;
    if (currentFilters.status) params.status = currentFilters.status;

    const [data, batchData] = await Promise.all([api.getRuns(params), api.getBatches()]);
    const batches = shownBatches(batchData.batches);
    renderBatches(document.getElementById('batch-panel'), batches);
    renderTable(container, data.runs);
    wasActive = batches.some(batchActive) || data.runs.some(r => util.isActiveStatus(r.status));
  } catch (e) {
    showError(e.message, container);
  }
}

function batchActive(b) {
  const c = b.counts;
  return (c.queued || 0) + (c.preparing || 0) + (c.running || 0) + (c.checking || 0) + (c.judging || 0) > 0;
}

// The filtered batch; otherwise the active batches, or the latest batch when nothing is active.
function shownBatches(batches) {
  if (currentFilters.batch_id) return batches.filter(b => b.id === currentFilters.batch_id);
  const active = batches.filter(batchActive);
  return active.length ? active : batches.slice(0, 1);
}

function renderBatches(panel, batches) {
  if (!panel) return;
  panel.innerHTML = '';
  const concurrency = getStatusData().concurrency;
  for (const b of batches) {
    const head = h('div', { class: 'batch-head' },
      h('a', { href: `#/runs?batch_id=${encodeURIComponent(b.id)}` }, b.label),
      h('span', { class: 'muted' }, ` ${util.formatTimeText(b.created_at)}`));
    if (batchActive(b)) {
      const cancelBtn = h('button', { class: 'danger' }, 'Cancel batch');
      cancelBtn.addEventListener('click', () => cancelBatch(b.id));
      head.appendChild(cancelBtn);
    }
    panel.appendChild(h('div', { class: 'batch-card' }, head, util.batchProgress(b, concurrency)));
  }
}

function renderTable(container, runs) {
  container.innerHTML = '';

  if (runs.length === 0) {
    container.appendChild(h('p', {}, 'No runs found'));
    return;
  }

  const table = h('table', {});
  const thead = h('thead', {});
  thead.appendChild(h('tr', {},
    h('th', {}, 'Status'),
    h('th', {}, 'Task'),
    h('th', {}, 'Subject'),
    h('th', {}, 'Batch'),
    h('th', {}, 'Duration'),
    h('th', {}, 'Cost'),
    h('th', {}, 'Checks'),
    h('th', {}, 'Judge'),
    h('th', {}, 'Human'),
    h('th', {}, 'Verdict'),
    h('th', {}, 'Actions')
  ));
  table.appendChild(thead);
  const tbody = h('tbody', {});

  for (const run of runs) {
    const isActive = util.isActiveStatus(run.status);
    const tr = h('tr', { data: { runId: run.id } });

    tr.appendChild(h('td', {}, util.statusChip(run.status), util.timeBar(run)));
    tr.appendChild(h('td', {},
      h('a', { href: `#/runs/${run.id}` }, run.task_title),
      run.activity ? h('div', { class: 'activity', title: run.activity }, run.activity) : null));
    tr.appendChild(h('td', {}, subjectName(run)));
    tr.appendChild(h('td', {}, run.batch_label || run.batch_id.slice(0, 8)));
    // While the run works, show its time so far; after, the agent's time.
    tr.appendChild(h('td', {}, isActive && run.started_at ? util.formatDuration(Date.now() - run.started_at) : util.formatDuration(run.duration_ms)));
    tr.appendChild(h('td', {}, util.formatCost(run.cost_usd)));
    tr.appendChild(h('td', {}, run.checks_score != null ? `${run.checks_score.toFixed(0)}%` : '-'));
    tr.appendChild(h('td', {}, run.judge_score != null ? run.judge_score.toFixed(0) : '-'));
    tr.appendChild(h('td', {}, run.human_score != null ? run.human_score.toFixed(0) : '-'));
    tr.appendChild(h('td', {}, run.verdict || '-'));

    const actionsTd = h('td', {});
    if (isActive) {
      const cancelBtn = h('button', { class: 'danger' }, 'Cancel');
      cancelBtn.addEventListener('click', () => cancelRun(run.id));
      actionsTd.appendChild(cancelBtn);
    } else {
      const rerunBtn = h('button', {}, 'Rerun');
      rerunBtn.addEventListener('click', () => rerunRun(run.id));
      actionsTd.appendChild(rerunBtn);

      actionsTd.appendChild(document.createTextNode(' '));

      const deleteBtn = h('button', { class: 'danger' }, 'Delete');
      deleteBtn.addEventListener('click', () => deleteRun(run.id));
      actionsTd.appendChild(deleteBtn);
    }
    tr.appendChild(actionsTd);

    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

async function poll(container) {
  // Re-render while something is active, and once more after it finishes. Otherwise check
  // cheaply for a batch that started elsewhere (another tab or the API).
  if (wasActive) return loadRuns(container);
  const status = getStatusData();
  if (status.running + status.queued > 0) await loadRuns(container);
}

async function cancelBatch(id) {
  if (!confirm('Cancel every run of this batch that has not finished?')) return;
  try {
    await api.cancelBatch(id);
    await loadRuns(document.getElementById('runs-table'));
  } catch (e) {
    alert('Failed to cancel the batch: ' + e.message);
  }
}

async function cancelRun(id) {
  try {
    await api.cancelRun(id);
    const container = document.getElementById('runs-table');
    await loadRuns(container);
  } catch (e) {
    alert('Failed to cancel: ' + e.message);
  }
}

async function rerunRun(id) {
  try {
    const result = await api.rerunRun(id);
    location.hash = `#/runs/${result.run_id}`;
  } catch (e) {
    alert('Failed to rerun: ' + e.message);
  }
}

async function deleteRun(id) {
  if (!confirm('Delete this run?')) return;
  try {
    await api.deleteRun(id);
    const container = document.getElementById('runs-table');
    await loadRuns(container);
  } catch (e) {
    alert('Failed to delete: ' + e.message);
  }
}
