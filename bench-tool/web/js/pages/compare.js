// Compare page
import * as api from '../api.js';
import * as charts from '../charts.js';
import * as util from '../util.js';
import { h, showError, subjectName, revealSubject, getBlindMode } from '../../app.js';

let selectedRuns = [];
let allRuns = [];

export async function render(container, taskId, path) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, `Compare: ${taskId}`));

  // Load runs for this task
  try {
    const data = await api.getRuns({ task_id: taskId, status: 'done' });
    allRuns = data.runs.filter(r => r.status === 'done');

    if (allRuns.length === 0) {
      container.appendChild(h('p', {}, 'No finished runs for this task'));
      return;
    }
  } catch (e) {
    showError(e.message, container);
    return;
  }

  // Run selector
  const selectorSection = h('div', { style: { marginBottom: '1rem' } });
  selectorSection.appendChild(h('strong', {}, 'Select runs to compare (up to 3): '));

  const runList = h('div', { style: { maxHeight: '200px', overflowY: 'auto', border: '1px solid var(--border)', padding: '0.5rem', marginTop: '0.5rem' } });
  for (const run of allRuns) {
    const label = h('label', { style: { display: 'block', marginBottom: '0.3rem' } });
    const cb = h('input', { type: 'checkbox', value: run.id });
    cb.addEventListener('change', () => {
      if (cb.checked) {
        if (selectedRuns.length >= 3) {
          cb.checked = false;
          return;
        }
        selectedRuns.push(run);
      } else {
        selectedRuns = selectedRuns.filter(r => r.id !== run.id);
      }
      renderComparison(container);
    });
    label.appendChild(cb);
    label.appendChild(document.createTextNode(` ${subjectName(run)} - ${run.judge_score != null ? Math.round(run.judge_score) : '-'} - ${util.formatTimeText(run.finished_at)}`));
    runList.appendChild(label);
  }
  selectorSection.appendChild(runList);
  container.appendChild(selectorSection);

  // Comparison container
  const compareContainer = h('div', { id: 'compare-container' });
  container.appendChild(compareContainer);
}

async function renderComparison(container) {
  const compareContainer = document.getElementById('compare-container');
  if (!compareContainer) return;
  compareContainer.innerHTML = '';

  if (selectedRuns.length === 0) {
    compareContainer.appendChild(h('p', {}, 'Select runs above to compare'));
    return;
  }

  const blindMode = getBlindMode();
  const labels = ['A', 'B', 'C'];

  // Load full run details
  const details = [];
  for (const run of selectedRuns) {
    try {
      const data = await api.getRun(run.id);
      details.push(data.run);
    } catch (e) {
      details.push(null);
    }
  }

  const grid = h('div', { class: `compare-grid cols-${selectedRuns.length}` });

  for (let i = 0; i < selectedRuns.length; i++) {
    const run = selectedRuns[i];
    const detail = details[i];
    const col = h('div', { class: 'compare-col' });

    const header = h('div', { class: 'compare-header' });
    header.appendChild(h('span', {}, labels[i]));
    if (blindMode.enabled && !blindMode.revealed.has(run.id)) {
      header.appendChild(document.createTextNode(' - '));
      header.appendChild(h('span', { class: 'hidden-subject' }, 'Subject hidden'));
      const revealBtn = h('button', { style: { marginLeft: '0.5rem' } }, 'Reveal');
      revealBtn.addEventListener('click', () => {
        revealSubject(run.id);
        renderComparison(container);
      });
      header.appendChild(revealBtn);
    } else {
      header.appendChild(document.createTextNode(` - ${run.subject_name}`));
    }
    header.appendChild(h('div', { style: { fontSize: '0.85rem', marginTop: '0.3rem' } },
      `Score: ${run.judge_score ?? '-'}`,
      ` | Checks: ${run.checks_score != null ? run.checks_score + '%' : '-'}`
    ));
    col.appendChild(header);

    const content = h('div', { class: 'compare-content' });

    // Tabs for each column
    const tabs = h('div', { class: 'tabs' });
    const tabContent = h('div', {});
    let currentColTab = 'outputs';

    const tabNames = ['Outputs', 'Changes', 'Judge'];
    for (const name of tabNames) {
      const tab = h('button', { class: `tab ${name.toLowerCase() === currentColTab ? 'active' : ''}` }, name);
      tab.addEventListener('click', () => {
        currentColTab = name.toLowerCase();
        tabs.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        renderColTab(tabContent, detail, currentColTab);
      });
      tabs.appendChild(tab);
    }
    content.appendChild(tabs);
    content.appendChild(tabContent);

    renderColTab(tabContent, detail, currentColTab);

    // Link to run detail
    content.appendChild(h('p', { style: { marginTop: '1rem' } },
      h('a', { href: `#/runs/${run.id}` }, 'View full run')
    ));

    col.appendChild(content);
    grid.appendChild(col);
  }

  compareContainer.appendChild(grid);
}

async function renderColTab(container, detail, tab) {
  container.innerHTML = '';

  if (!detail) {
    container.appendChild(h('p', { class: 'error' }, 'Failed to load run'));
    return;
  }

  try {
    switch (tab) {
      case 'outputs':
        await renderOutputs(container, detail);
        break;
      case 'changes':
        await renderChanges(container, detail);
        break;
      case 'judge':
        renderJudge(container, detail);
        break;
    }
  } catch (e) {
    container.appendChild(h('p', { class: 'error' }, e.message));
  }
}

async function renderOutputs(container, detail) {
  const outputs = detail.artifacts.filter(a => a.startsWith('outputs/'));
  if (outputs.length === 0) {
    container.appendChild(h('p', {}, 'No outputs'));
    return;
  }

  for (const output of outputs) {
    const path = output.slice(8);
    const section = h('div', { class: 'collapsible' });
    const header = h('div', { class: 'collapsible-header' }, path);
    header.addEventListener('click', () => section.classList.toggle('open'));
    section.appendChild(header);

    const body = h('div', { class: 'collapsible-content' });
    try {
      const text = await api.getArtifact(detail.id, output);
      if (path.endsWith('.md')) {
        body.appendChild(util.renderMarkdown(text));
      } else {
        body.appendChild(h('pre', { style: { maxHeight: '200px' } }, text));
      }
    } catch (e) {
      body.appendChild(h('p', {}, 'Error loading'));
    }
    section.appendChild(body);
    container.appendChild(section);
  }
}

async function renderChanges(container, detail) {
  if (!detail.artifacts.includes('diff.patch')) {
    container.appendChild(h('p', {}, 'No changes'));
    return;
  }

  try {
    const patch = await api.getArtifact(detail.id, 'diff.patch');
    container.appendChild(util.renderDiff(null, patch));
  } catch (e) {
    container.appendChild(h('p', { class: 'error' }, e.message));
  }
}

function renderJudge(container, detail) {
  const j = detail.judgement;
  if (!j || j.status !== 'done') {
    container.appendChild(h('p', {}, 'No judgement'));
    return;
  }

  container.appendChild(h('div', {}, `Score: ${j.score?.toFixed(0) ?? '-'}`));
  
  // Per-criterion bars
  if (j.scores && j.scores.length > 0) {
    const rubric = detail.task?.rubric || [];
    const barsDiv = h('div', { class: 'criterion-bars', style: { marginTop: '0.5rem' } });
    
    for (const cs of j.scores) {
      const criterion = rubric.find(c => c.id === cs.id);
      const name = criterion?.name || cs.id;
      
      const row = h('div', { class: 'criterion-bar-row' });
      row.appendChild(h('span', { class: 'criterion-bar-label', style: { width: '100px' } }, name));
      
      const wrap = h('div', { class: 'criterion-bar-wrap' });
      const width = cs.score != null ? (cs.score / 5) * 100 : 0;
      wrap.appendChild(h('div', { class: 'criterion-bar', style: { width: `${width}%`, background: 'var(--c1)' } }));
      row.appendChild(wrap);
      
      row.appendChild(h('span', { class: 'criterion-bar-score' }, String(cs.score)));
      barsDiv.appendChild(row);
    }
    container.appendChild(barsDiv);
  }
  
  if (j.summary) {
    container.appendChild(util.renderMarkdown(j.summary));
  }
}
