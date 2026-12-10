// Charts page
import * as api from '../api.js';
import * as util from '../util.js';
import * as charts from '../charts.js';
import { h, showError } from '../../app.js';

let currentData = null;
let currentCategory = 'All';
let currentTask = '';

export async function render(container, param, path) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'Charts'));
  
  // Load data
  try {
    const params = {};
    if (currentCategory !== 'All') params.category = currentCategory;
    if (currentTask) params.task_id = currentTask;
    currentData = await api.getCharts(params);
  } catch (e) {
    showError(e.message, container);
    return;
  }
  
  // Get categories and tasks for filters
  let categories = ['All'];
  let tasks = [];
  try {
    const taskData = await api.getTasks();
    const cats = [...new Set(taskData.tasks.map(t => t.category))];
    cats.sort();
    categories = ['All', ...cats];
    tasks = taskData.tasks;
  } catch (e) {
    // Ignore
  }
  
  // Filter section
  const filters = h('div', { class: 'filters', style: { marginBottom: '1rem' } });
  
  // Category tabs
  const catTabs = h('div', { id: 'chart-category-tabs', style: { marginBottom: '0.5rem' } });
  for (const cat of categories) {
    const tab = h('span', { class: `leaderboard-tab ${cat === currentCategory ? 'active' : ''}` }, cat);
    tab.addEventListener('click', () => {
      currentCategory = cat;
      render(container, param, path);
    });
    catTabs.appendChild(tab);
  }
  filters.appendChild(catTabs);
  
  // Task selector
  const taskSelect = h('select', { style: { minWidth: '200px' } });
  taskSelect.appendChild(h('option', { value: '' }, 'All tasks'));
  const relevantTasks = currentCategory === 'All' ? tasks : tasks.filter(t => t.category === currentCategory);
  for (const task of relevantTasks) {
    taskSelect.appendChild(h('option', { value: task.id, selected: currentTask === task.id }, `${task.category}/${task.id}: ${task.title}`));
  }
  taskSelect.addEventListener('change', () => {
    currentTask = taskSelect.value;
    render(container, param, path);
  });
  filters.appendChild(taskSelect);
  
  container.appendChild(filters);
  
  // Get unique subjects in stable order
  const subjectMap = new Map();
  for (const run of currentData.runs) {
    if (!subjectMap.has(run.subject_id)) {
      subjectMap.set(run.subject_id, { id: run.subject_id, name: run.subject_name });
    }
  }
  const subjects = [...subjectMap.values()];
  
  // Charts container (2-column grid)
  const chartsContainer = h('div', { class: 'charts-grid' });
  container.appendChild(chartsContainer);
  
  // Chart 1: Score by category (grouped bars)
  renderScoreByCategory(chartsContainer, subjects);
  
  // Chart 2: Quality vs cost
  renderQualityVsCost(chartsContainer, subjects);
  
  // Chart 3: Score over time
  renderScoreOverTime(chartsContainer, subjects);
  
  // Chart 4: Consistency (strip plot)
  renderConsistency(chartsContainer, subjects);
  
  // Chart 5: Verdicts (stacked bar)
  renderVerdicts(chartsContainer, subjects);
  
  // Chart 6: Judge vs you (scatter)
  renderJudgeVsYou(chartsContainer, subjects);
  
  // Chart 7: Rubric breakdown
  renderRubricBreakdown(chartsContainer, subjects);
}

function chartSection(title, explanation) {
  const section = h('div', { class: 'chart-section' });
  section.appendChild(h('h2', {}, title));
  section.appendChild(h('p', { style: { color: 'var(--fg-muted)', marginBottom: '0.5rem', fontSize: '0.85rem' } }, explanation));
  const content = h('div', { class: 'chart-content' });
  section.appendChild(content);
  return { section, content };
}

function renderScoreByCategory(container, subjects) {
  const { section, content } = chartSection('Score by Category', 'Mean score per subject across each category.');
  
  const categories = [...new Set(currentData.runs.map(r => r.category))].sort();
  
  if (!categories.length || !subjects.length) {
    content.appendChild(charts.groupedBarChart({ groups: [], series: [] }));
    container.appendChild(section);
    return;
  }
  
  const values = {};
  for (const subj of subjects) {
    values[subj.id] = {};
    for (const cat of categories) {
      const runs = currentData.runs.filter(r => r.subject_id === subj.id && r.category === cat && r.score != null && isFinite(r.score));
      if (runs.length) {
        values[subj.id][cat] = runs.reduce((sum, r) => sum + r.score, 0) / runs.length;
      }
    }
  }
  
  const data = {
    groups: categories.map(c => ({ id: c, label: c })),
    series: subjects.map(s => ({ id: s.id, label: s.name })),
    values
  };
  
  content.appendChild(charts.groupedBarChart(data, { height: 280, yDomain: [0, 100], valueFormat: v => Math.round(v) }));
  content.appendChild(charts.legend(subjects.map((s, i) => ({ label: s.name, color: charts.subjectColor(i) }))));
  container.appendChild(section);
}

function renderQualityVsCost(container, subjects) {
  const { section, content } = chartSection('Quality vs Cost', 'Mean score vs mean cost/time. Top-left is efficient and high-quality.');
  
  let showTime = false;
  const toggleBtn = h('button', { style: { marginBottom: '0.5rem', fontSize: '0.85rem' } }, 'Show agent time');
  content.appendChild(toggleBtn);
  
  const chartDiv = h('div', {});
  content.appendChild(chartDiv);
  
  function renderChart() {
    chartDiv.innerHTML = '';
    
    const points = [];
    const faintPoints = [];
    const noCostSubjects = [];
    
    for (let i = 0; i < subjects.length; i++) {
      const subj = subjects[i];
      const runs = currentData.runs.filter(r => r.subject_id === subj.id);
      const scoreRuns = runs.filter(r => r.score != null && isFinite(r.score));
      
      if (!scoreRuns.length) continue;
      
      const meanScore = scoreRuns.reduce((sum, r) => sum + r.score, 0) / scoreRuns.length;
      const xField = showTime ? 'duration_ms' : 'cost_usd';
      const xRuns = runs.filter(r => r[xField] != null && isFinite(r[xField]));
      
      if (!xRuns.length) {
        noCostSubjects.push(subj.name);
        continue;
      }
      
      let meanX;
      if (showTime) {
        meanX = xRuns.reduce((sum, r) => sum + r.duration_ms, 0) / xRuns.length / 60000; // minutes
      } else {
        meanX = xRuns.reduce((sum, r) => sum + r.cost_usd, 0) / xRuns.length;
      }
      
      points.push({
        x: meanX,
        y: meanScore,
        label: subj.name,
        colorIndex: i
      });
      
      for (const r of runs) {
        if (r.score == null || r[xField] == null || !isFinite(r.score) || !isFinite(r[xField])) continue;
        faintPoints.push({
          x: showTime ? r.duration_ms / 60000 : r.cost_usd,
          y: r.score,
          colorIndex: i
        });
      }
    }
    
    if (!points.length) {
      chartDiv.appendChild(charts.scatterPlot([]));
    } else {
      // Format cost as money, time as minutes
      const xFormat = showTime 
        ? v => v.toFixed(1) + 'm'
        : v => '$' + v.toFixed(2);
      
      chartDiv.appendChild(charts.scatterPlot(points, {
        width: 500,
        height: 320,
        xLabel: showTime ? 'Agent Time (min)' : 'Cost (USD)',
        yLabel: 'Score',
        yRange: [0, 100],
        faintPoints,
        xFormat,
        yFormat: v => Math.round(v)
      }));
    }
    
    if (noCostSubjects.length) {
      chartDiv.appendChild(h('p', { style: { marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--fg-muted)' } }, `No cost data: ${noCostSubjects.join(', ')}`));
    }
  }
  
  toggleBtn.addEventListener('click', () => {
    showTime = !showTime;
    toggleBtn.textContent = showTime ? 'Show cost' : 'Show agent time';
    renderChart();
  });
  
  renderChart();
  container.appendChild(section);
}

function renderScoreOverTime(container, subjects) {
  const { section, content } = chartSection('Score Over Time', 'Daily mean scores with per-run points.');
  
  if (!subjects.length || !currentData.runs.length) {
    content.appendChild(charts.lineChart([]));
    container.appendChild(section);
    return;
  }
  
  const series = subjects.map((subj, si) => ({
    id: subj.id,
    label: subj.name,
    points: currentData.runs
      .filter(r => r.subject_id === subj.id && r.score != null && isFinite(r.score) && r.finished_at != null)
      .map(r => ({ x: r.finished_at, y: r.score }))
  }));
  
  content.appendChild(charts.lineChart(series, { height: 280, yLabel: 'Score', yDomain: [0, 100], valueFormat: v => Math.round(v) }));
  content.appendChild(charts.legend(subjects.map((s, i) => ({ label: s.name, color: charts.subjectColor(i) }))));
  container.appendChild(section);
}

function renderConsistency(container, subjects) {
  const { section, content } = chartSection('Consistency', 'Run scores per subject. Mean marker with min-max range.');
  
  if (!subjects.length) {
    content.appendChild(charts.stripPlot([]));
    container.appendChild(section);
    return;
  }
  
  const groups = subjects.map(subj => ({
    id: subj.id,
    label: subj.name,
    values: currentData.runs
      .filter(r => r.subject_id === subj.id && r.score != null && isFinite(r.score))
      .map(r => ({ value: r.score, runId: r.id }))
  }));
  
  content.appendChild(charts.stripPlot(groups, { width: 500, height: 240, yDomain: [0, 100], valueFormat: v => Math.round(v) }));
  container.appendChild(section);
}

function renderVerdicts(container, subjects) {
  const { section, content } = chartSection('Verdicts', 'Accept / minor-edits / major-edits / reject counts.');
  
  const verdictColors = {
    accept: 'var(--success)',
    'minor-edits': '#5cb85c',
    'major-edits': 'var(--warning)',
    reject: 'var(--danger)'
  };
  
  const verdictOrder = ['accept', 'minor-edits', 'major-edits', 'reject'];
  
  if (!subjects.length) {
    content.appendChild(charts.stackedBarChart([]));
    container.appendChild(section);
    return;
  }
  
  const groups = subjects.map(subj => {
    const runs = currentData.runs.filter(r => r.subject_id === subj.id && r.verdict);
    const counts = { accept: 0, 'minor-edits': 0, 'major-edits': 0, reject: 0 };
    for (const r of runs) {
      if (r.verdict) counts[r.verdict]++;
    }
    return {
      id: subj.id,
      label: subj.name,
      segments: verdictOrder.map(v => ({ id: v, label: v, value: counts[v] }))
    };
  });
  
  content.appendChild(charts.stackedBarChart(groups, { height: 200, segmentColors: verdictColors }));
  content.appendChild(charts.legend(verdictOrder.map(v => ({ label: v, color: verdictColors[v] }))));
  container.appendChild(section);
}

function renderJudgeVsYou(container, subjects) {
  const { section, content } = chartSection('Judge vs You', 'Judge scores vs your ratings. Points near diagonal = good match. Click to see run.');
  
  const ratedRuns = currentData.runs.filter(r => 
    r.judge_score != null && isFinite(r.judge_score) && 
    r.human_score != null && isFinite(r.human_score)
  );
  
  if (!ratedRuns.length) {
    content.appendChild(h('p', { style: { color: 'var(--fg-muted)' } }, 'No runs with both judge and human ratings.'));
    container.appendChild(section);
    return;
  }
  
  const points = ratedRuns.map((r, i) => ({
    x: r.judge_score,
    y: r.human_score,
    label: r.subject_name,
    runId: r.id,
    colorIndex: subjects.findIndex(s => s.id === r.subject_id)
  }));
  
  content.appendChild(charts.scatterPlot(points, {
    width: 450,
    height: 320,
    xLabel: 'Judge Score',
    yLabel: 'Your Score',
    xRange: [0, 100],
    yRange: [0, 100],
    showYX: true,
    xFormat: v => Math.round(v),
    yFormat: v => Math.round(v),
    onClick: (p) => {
      if (p.runId) location.hash = `#/runs/${p.runId}`;
    }
  }));
  
  // Stats
  const xVals = ratedRuns.map(r => r.judge_score);
  const yVals = ratedRuns.map(r => r.human_score);
  const n = ratedRuns.length;
  const meanDiff = xVals.reduce((sum, x, i) => sum + Math.abs(x - yVals[i]), 0) / n;
  const r = charts.pearsonR(xVals, yVals);
  const within10 = ratedRuns.filter(r => Math.abs(r.judge_score - r.human_score) <= 10).length / n;
  
  content.appendChild(h('p', { style: { marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--fg-muted)' } },
    `n=${n}, mean |diff|=${meanDiff.toFixed(1)}, r=${r?.toFixed(2) ?? '-'}, ${(within10 * 100).toFixed(0)}% within 10 pts`
  ));
  container.appendChild(section);
}

function renderRubricBreakdown(container, subjects) {
  const { section, content } = chartSection('Rubric Breakdown', 'Mean score per criterion (1-5 scale).');
  
  let showHuman = false;
  const toggleBtn = h('button', { style: { marginBottom: '0.5rem', fontSize: '0.85rem' } }, 'Show your ratings');
  content.appendChild(toggleBtn);
  
  const chartDiv = h('div', {});
  content.appendChild(chartDiv);
  
  function renderChart() {
    chartDiv.innerHTML = '';
    
    const scoreField = showHuman ? 'human' : 'judge';
    
    const criteriaMap = new Map();
    for (const c of currentData.criteria) {
      if (c[scoreField] == null || !isFinite(c[scoreField])) continue;
      const key = currentTask ? `${c.task_id}/${c.criterion_id}` : c.criterion_name;
      if (!criteriaMap.has(key)) {
        criteriaMap.set(key, { id: key, name: c.criterion_name });
      }
    }
    
    const criteriaList = [...criteriaMap.values()];
    criteriaList.sort((a, b) => a.name.localeCompare(b.name));
    
    if (!criteriaList.length || !subjects.length) {
      chartDiv.appendChild(charts.groupedBarChart({ groups: [], series: [] }));
      return;
    }
    
    const values = {};
    for (const subj of subjects) {
      values[subj.id] = {};
      for (const crit of criteriaList) {
        const relevant = currentData.criteria.filter(c =>
          c.subject_id === subj.id &&
          c[scoreField] != null && isFinite(c[scoreField]) &&
          (currentTask ? `${c.task_id}/${c.criterion_id}` === crit.id : c.criterion_name === crit.name)
        );
        if (relevant.length) {
          const weightedSum = relevant.reduce((sum, c) => sum + c[scoreField] * c.weight, 0);
          const totalWeight = relevant.reduce((sum, c) => sum + c.weight, 0);
          values[subj.id][crit.id] = weightedSum / totalWeight;
        }
      }
    }
    
    // Limit to 8 criteria for readability
    const displayCriteria = criteriaList.slice(0, 8);
    
    const data = {
      groups: displayCriteria.map(c => ({ id: c.id, label: c.name })),
      series: subjects.map(s => ({ id: s.id, label: s.name })),
      values
    };
    
    chartDiv.appendChild(charts.groupedBarChart(data, { 
      horizontal: true, 
      width: 550, 
      height: Math.max(200, displayCriteria.length * 40 + 40),
      yDomain: [1, 5],
      valueFormat: v => v?.toFixed(1) ?? '-'
    }));
    
    if (criteriaList.length > 8) {
      chartDiv.appendChild(h('p', { style: { fontSize: '0.8rem', color: 'var(--fg-muted)', marginTop: '0.3rem' } }, `Showing 8 of ${criteriaList.length} criteria.`));
    }
  }
  
  toggleBtn.addEventListener('click', () => {
    showHuman = !showHuman;
    toggleBtn.textContent = showHuman ? 'Show judge ratings' : 'Show your ratings';
    renderChart();
  });
  
  renderChart();
  container.appendChild(section);
}
