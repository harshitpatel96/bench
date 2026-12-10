// Leaderboard page
import * as api from '../api.js';
import * as charts from '../charts.js';
import * as util from '../util.js';
import { h, showError } from '../../app.js';

export async function render(container, taskId) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'Leaderboard'));

  let data, categories;
  try {
    const taskData = await api.getTasks();
    categories = [...new Set(taskData.tasks.map(t => t.category))];
    categories.sort();
    categories.unshift('All');
    const catParam = taskId ? null : (new URLSearchParams(location.hash.split('?')[1] || '')).get('category') || 'All';
    data = await api.getLeaderboard(taskId ? { task_id: taskId } : catParam !== 'All' ? { category: catParam } : {});
  } catch (e) {
    showError(e.message, container);
    return;
  }

  // Category tabs
  const tabs = h('div', { id: 'leaderboard-tabs' });
  const hash = location.hash.split('?')[0];
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const currentCat = params.get('category') || 'All';

  for (const cat of categories) {
    const tab = h('span', { class: `leaderboard-tab ${cat === currentCat ? 'active' : ''}`, data: { cat } }, cat);
    tab.addEventListener('click', () => {
      params.set('category', cat);
      location.hash = `#${hash}?${params}`;
    });
    tabs.appendChild(tab);
  }
  container.appendChild(tabs);

  const content = h('div', { id: 'leaderboard-content' });
  container.appendChild(content);

  // Leaderboard table
  if (data.rows.length === 0) {
    content.appendChild(h('p', {}, 'No runs yet'));
    return;
  }

  // Chart: compact horizontal bars per subject (about 50px per subject)
  const chartSection = h('div', { class: 'leaderboard-chart' });
  const chartData = {
    groups: data.rows.map(r => ({ id: r.subject_id, label: r.subject_name })),
    series: [
      { id: 'score', label: 'Score' },
      { id: 'human', label: 'Human' },
      { id: 'judge', label: 'Judge' },
      { id: 'checks', label: 'Checks' }
    ],
    values: { score: {}, human: {}, judge: {}, checks: {} }
  };
  for (const row of data.rows) {
    chartData.values.score[row.subject_id] = row.score;
    chartData.values.human[row.subject_id] = row.human_score;
    chartData.values.judge[row.subject_id] = row.judge_score;
    chartData.values.checks[row.subject_id] = row.checks_score;
  }
  // Compact height: ~50px per subject + margins, capped at 260px. Width follows the page, so text keeps its size.
  const chartHeight = Math.min(260, Math.max(120, data.rows.length * 55 + 30));
  chartSection.appendChild(charts.groupedBarChart(chartData, {
    horizontal: true,
    width: Math.max(600, content.clientWidth - 32),
    height: chartHeight,
    yDomain: [0, 100],
    valueFormat: v => v?.toFixed(0) ?? '-'
  }));
  chartSection.appendChild(charts.legend([
    { label: 'Score', color: 'var(--c1)' },
    { label: 'Human', color: 'var(--c2)' },
    { label: 'Judge', color: 'var(--c3)' },
    { label: 'Checks', color: 'var(--c4)' }
  ]));
  content.appendChild(chartSection);

  const table = h('table', {});
  const thead = h('thead', {});
  thead.appendChild(h('tr', {},
    h('th', {}, 'Subject'),
    h('th', {}, 'Score'),
    h('th', {}, 'Human'),
    h('th', {}, 'Judge'),
    h('th', {}, 'Checks'),
    h('th', {}, 'Accept'),
    h('th', {}, 'Cost'),
    h('th', {}, 'Time'),
    h('th', {}, 'Runs/Fail')
  ));
  table.appendChild(thead);
  const tbody = h('tbody', {});

  for (const row of data.rows) {
    const tr = h('tr', {});
    tr.appendChild(h('td', {}, row.subject_name));
    tr.appendChild(h('td', {}, util.scoreBar(row.score), ' ', row.score != null ? row.score.toFixed(1) : '-'));
    tr.appendChild(h('td', {}, row.human_score != null ? `${row.human_score.toFixed(0)} (${row.human_n})` : '-'));
    tr.appendChild(h('td', {}, row.judge_score != null ? `${row.judge_score.toFixed(0)} (${row.judge_n})` : '-'));
    tr.appendChild(h('td', {}, row.checks_score != null ? `${row.checks_score.toFixed(0)}%` : '-'));
    tr.appendChild(h('td', {}, row.accept_rate != null ? `${(row.accept_rate * 100).toFixed(0)}%` : '-'));
    tr.appendChild(h('td', {}, util.formatCost(row.cost_usd)));
    tr.appendChild(h('td', {}, util.formatDuration(row.duration_ms)));
    tr.appendChild(h('td', {}, `${row.runs}/${row.failures}`));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  content.appendChild(table);

  // Heatmap matrix
  content.appendChild(h('h2', {}, 'Score Matrix'));
  if (!data.matrix || !data.matrix.tasks || data.matrix.tasks.length === 0) {
    content.appendChild(h('p', {}, 'No task data'));
    return;
  }

  const matrixTable = h('table', { class: 'matrix' });
  const mThead = h('thead', {});
  mThead.appendChild(h('tr', {},
    h('th', {}, 'Subject'),
    ...data.matrix.tasks.map(t => h('th', {}, h('span', { title: t.id }, t.title)))
  ));
  matrixTable.appendChild(mThead);
  const mTbody = h('tbody', {});

  for (const subject of data.matrix.subjects) {
    const tr = h('tr', {});
    tr.appendChild(h('td', { class: 'subject-name' }, subject.name));
    for (const task of data.matrix.tasks) {
      const cell = data.matrix.cells[subject.id]?.[task.id];
      const td = h('td', {});
      const el = h('span', {
        class: 'matrix-cell',
        style: { background: util.scoreColor(cell?.score), color: '#fff' },
        title: cell != null ? `Score: ${cell.score?.toFixed(0) ?? '-'}, N: ${cell.n}` : 'No runs'
      }, cell != null ? `${cell.score?.toFixed(0) ?? '-'} (${cell.n})` : '');
      el.addEventListener('click', () => {
        location.hash = `#/compare/${task.id}`;
      });
      td.appendChild(el);
      tr.appendChild(td);
    }
    mTbody.appendChild(tr);
  }
  matrixTable.appendChild(mTbody);
  content.appendChild(matrixTable);
}
