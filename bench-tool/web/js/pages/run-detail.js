// Run detail page
import * as api from '../api.js';
import * as charts from '../charts.js';
import * as util from '../util.js';
import { h, showError, subjectName, revealSubject, getBlindMode } from '../../app.js';

// Each holds the stop function of a util.poll, or null.
let stopRunPoll = null;
let stopTail = null;
let currentRun = null;
let currentTab = 'transcript';
let isAtBottom = true;
let transcriptOffset = 0;

function stopPolls() {
  stopRunPoll?.();
  stopRunPoll = null;
  stopTail?.();
  stopTail = null;
}

export function render(container, runId, path) {
  stopPolls();
  container.innerHTML = '';
  loadRun(container, runId);
  return stopPolls;
}

async function loadRun(container, runId) {
  try {
    currentRun = (await api.getRun(runId)).run;
    renderRun(container);
    if (util.isActiveStatus(currentRun.status)) {
      stopRunPoll = util.poll(() => pollRun(container), 2000);
    }
  } catch (e) {
    showError(e.message, container);
  }
}

async function pollRun(container) {
  currentRun = (await api.getRun(currentRun.id)).run;
  updateHeader(container);
  if (!util.isActiveStatus(currentRun.status)) {
    stopPolls();
    renderRun(container);
  }
}

function renderRun(container) {
  container.innerHTML = '';

  // Header section
  const header = h('div', { class: 'run-header' });
  renderHeader(header);
  container.appendChild(header);

  // Tabs
  const tabsDiv = h('div', { class: 'tabs' });
  const tabNames = ['Transcript', 'Changes', 'Outputs', 'Checks', 'Judge', 'Rate', 'Prompt'];
  for (const name of tabNames) {
    const tab = h('button', { class: `tab ${name.toLowerCase() === currentTab ? 'active' : ''}` }, name);
    tab.addEventListener('click', () => {
      currentTab = name.toLowerCase();
      container.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      renderTabContent(container);
    });
    tabsDiv.appendChild(tab);
  }
  container.appendChild(tabsDiv);

  // Tab content
  const tabContent = h('div', { id: 'run-tab-content' });
  container.appendChild(tabContent);
  renderTabContent(container);
}

function renderHeader(header) {
  header.innerHTML = '';

  const blindMode = getBlindMode();
  const subjectDisplay = subjectName(currentRun);

  const dl = h('dl', { class: 'status-detail' });
  dl.appendChild(h('dt', {}, 'Task:'));
  dl.appendChild(h('dd', {}, currentRun.task_title));
  dl.appendChild(h('dt', {}, 'Subject:'));
  dl.appendChild(h('dd', {}, blindMode.enabled && !blindMode.revealed.has(currentRun.id) ?
    h('span', {}, subjectDisplay, ' ', h('button', { onClick: () => { revealSubject(currentRun.id); renderHeader(header); } }, 'Reveal')) :
    subjectDisplay
  ));
  dl.appendChild(h('dt', {}, 'Status:'));
  dl.appendChild(h('dd', {}, util.statusChip(currentRun.status)));
  dl.appendChild(h('dt', {}, 'Duration:'));
  dl.appendChild(h('dd', {}, util.formatDuration(currentRun.duration_ms)));
  dl.appendChild(h('dt', {}, 'Cost:'));
  dl.appendChild(h('dd', {}, util.formatCost(currentRun.cost_usd)));
  if (currentRun.input_tokens || currentRun.output_tokens) {
    dl.appendChild(h('dt', {}, 'Tokens:'));
    dl.appendChild(h('dd', {}, `${util.formatTokens(currentRun.input_tokens)} in / ${util.formatTokens(currentRun.output_tokens)} out`));
  }
  if (currentRun.exit_code != null) {
    dl.appendChild(h('dt', {}, 'Exit code:'));
    dl.appendChild(h('dd', {}, String(currentRun.exit_code)));
  }
  header.appendChild(dl);

  // Where the run is in its steps, and while it works, what it does now and how much time it has used.
  header.appendChild(util.stepper(currentRun.status));
  if (currentRun.activity) {
    header.appendChild(h('div', { class: 'activity', title: currentRun.activity }, currentRun.activity));
  }
  const bar = util.timeBar(currentRun);
  if (bar) header.appendChild(h('div', { class: 'run-time' }, bar, h('span', { class: 'muted' }, bar.title)));

  if (currentRun.error) {
    header.appendChild(h('div', { class: 'error' }, currentRun.error));
  }

  // Actions
  const actions = h('div', { class: 'run-actions' });
  if (util.isActiveStatus(currentRun.status)) {
    const cancelBtn = h('button', { class: 'danger' }, 'Cancel');
    cancelBtn.addEventListener('click', () => cancelRun());
    actions.appendChild(cancelBtn);
  } else {
    const rerunBtn = h('button', {}, 'Rerun');
    rerunBtn.addEventListener('click', () => rerunRun());
    actions.appendChild(rerunBtn);

    const rejudgeBtn = h('button', {}, 'Re-judge');
    rejudgeBtn.addEventListener('click', () => showRejudgeDialog());
    actions.appendChild(rejudgeBtn);

    const deleteBtn = h('button', { class: 'danger' }, 'Delete');
    deleteBtn.addEventListener('click', () => deleteRun());
    actions.appendChild(deleteBtn);
  }
  header.appendChild(actions);
}

function updateHeader(container) {
  const header = container.querySelector('.run-header');
  if (header) renderHeader(header);
}

async function renderTabContent(container) {
  const content = document.getElementById('run-tab-content');
  if (!content) return;
  content.innerHTML = '';
  // A live tail writes into the transcript box, which this render replaces.
  stopTail?.();
  stopTail = null;

  try {
    switch (currentTab) {
      case 'transcript':
        await renderTranscript(content);
        break;
      case 'changes':
        await renderChanges(content);
        break;
      case 'outputs':
        await renderOutputs(content);
        break;
      case 'checks':
        renderChecks(content);
        break;
      case 'judge':
        renderJudge(content);
        break;
      case 'rate':
        renderRate(content);
        break;
      case 'prompt':
        await renderPrompt(content);
        break;
    }
  } catch (e) {
    showError(e.message, content);
  }
}

async function renderTranscript(content) {
  // Log selector
  const selector = h('div', { style: { marginBottom: '0.5rem' } });
  const logs = ['transcript.txt', 'stdout.log', 'stderr.log'];
  for (const log of logs) {
    const btn = h('button', { class: currentLog === log ? 'primary' : '' }, log);
    btn.addEventListener('click', () => { currentLog = log; renderTabContent(); });
    selector.appendChild(btn);
    selector.appendChild(document.createTextNode(' '));
  }
  content.appendChild(selector);

  const pre = h('pre', { id: 'transcript-pre', style: { maxHeight: '60vh', overflowY: 'auto' } });
  content.appendChild(pre);

  // Check if artifact exists
  if (!currentRun.artifacts.includes(currentLog)) {
    pre.textContent = 'Not available';
    return;
  }

  // Load content
  try {
    const { text, size } = await api.getArtifactTail(currentRun.id, currentLog, 0);
    pre.textContent = text;
    transcriptOffset = size;
    pre.scrollTop = pre.scrollHeight;

    // Set up live tail for transcript.txt while running
    if (currentLog === 'transcript.txt' && util.isActiveStatus(currentRun.status)) {
      pre.addEventListener('scroll', () => {
        isAtBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 10;
      });

      stopTail = util.poll(async () => {
        const { text: more, size } = await api.getArtifactTail(currentRun.id, currentLog, transcriptOffset);
        transcriptOffset = size;
        if (more) {
          pre.textContent += more;
          if (isAtBottom) pre.scrollTop = pre.scrollHeight;
        }
      }, 2000);
    }
  } catch (e) {
    pre.textContent = 'Error loading: ' + e.message;
  }
}

let currentLog = 'transcript.txt';

async function renderChanges(content) {
  if (!currentRun.artifacts.includes('diff.patch')) {
    content.appendChild(h('p', {}, 'No changes'));
    return;
  }

  try {
    const [stat, patch] = await Promise.all([
      api.getArtifact(currentRun.id, 'diff.stat').catch(() => ''),
      api.getArtifact(currentRun.id, 'diff.patch')
    ]);
    content.appendChild(util.renderDiff(stat, patch));
  } catch (e) {
    showError(e.message, content);
  }
}

async function renderOutputs(content) {
  const outputs = currentRun.artifacts.filter(a => a.startsWith('outputs/'));
  if (outputs.length === 0) {
    content.appendChild(h('p', {}, 'No outputs'));
    return;
  }

  for (const output of outputs) {
    const path = output.slice(8); // Remove 'outputs/'
    const section = h('div', { class: 'collapsible open' });
    const header = h('div', { class: 'collapsible-header' }, path);
    header.addEventListener('click', () => section.classList.toggle('open'));
    section.appendChild(header);

    const body = h('div', { class: 'collapsible-content' });
    const isMd = path.endsWith('.md');
    const rawBtn = h('button', { style: { marginBottom: '0.5rem' } }, 'Raw');
    let isRaw = false;
    rawBtn.addEventListener('click', async () => {
      isRaw = !isRaw;
      rawBtn.textContent = isRaw ? 'Rendered' : 'Raw';
      body.innerHTML = '';
      await renderOutput(body, output, isMd && !isRaw);
    });
    section.appendChild(rawBtn);
    section.appendChild(body);

    await renderOutput(body, output, isMd);
    content.appendChild(section);
  }
}

async function renderOutput(body, path, renderMd) {
  try {
    const text = await api.getArtifact(currentRun.id, path);
    if (renderMd) {
      body.appendChild(util.renderMarkdown(text));
    } else {
      body.appendChild(h('pre', {}, text));
    }
  } catch (e) {
    body.appendChild(h('p', { class: 'error' }, e.message));
  }
}

function renderChecks(content) {
  if (!currentRun.checks || currentRun.checks.length === 0) {
    content.appendChild(h('p', {}, 'No checks'));
    return;
  }

  for (const check of currentRun.checks) {
    const div = h('div', { class: `check-result collapsible open ${check.passed ? 'check-pass' : 'check-fail'}` });
    const header = h('div', { class: 'collapsible-header' },
      `${check.passed ? '✓' : '✗'} ${check.name} (${util.formatDuration(check.duration_ms)})`
    );
    header.addEventListener('click', () => div.classList.toggle('open'));
    div.appendChild(header);

    const output = h('div', { class: 'collapsible-content' });
    if (check.output) {
      output.appendChild(h('pre', { style: { maxHeight: '200px', overflowY: 'auto' } }, check.output));
    }
    div.appendChild(output);
    content.appendChild(div);
  }
}

function renderJudge(content) {
  const j = currentRun.judgement;
  if (!j) {
    content.appendChild(h('p', {}, 'No judgement'));
    return;
  }

  if (j.status === 'pending') {
    content.appendChild(h('p', {}, 'Judgement pending...'));
    return;
  }
  if (j.status === 'failed') {
    content.appendChild(h('p', { class: 'error' }, j.error || 'Judgement failed'));
    return;
  }

  // Summary
  content.appendChild(h('h3', {}, `Score: ${j.score?.toFixed(0) ?? '-'}`));
  if (j.summary) {
    content.appendChild(util.renderMarkdown(j.summary));
  }

  // Per-criterion scores as horizontal bars
  content.appendChild(h('h3', {}, 'Criteria'));
  const rubric = currentRun.task.rubric;
  const rating = currentRun.rating;
  const barsDiv = h('div', { class: 'criterion-bars' });
  
  for (const cs of j.scores) {
    const criterion = rubric.find(c => c.id === cs.id);
    const name = criterion?.name || cs.id;
    const humanScore = rating?.scores?.[cs.id];
    
    const row = h('div', { class: 'criterion-bar-row' });
    row.appendChild(h('span', { class: 'criterion-bar-label' }, name));
    
    const wrap = h('div', { class: 'criterion-bar-wrap' });
    // Judge bar (blue)
    const judgeWidth = cs.score != null ? (cs.score / 5) * 100 : 0;
    wrap.appendChild(h('div', { class: 'criterion-bar', style: { width: `${judgeWidth}%`, background: 'var(--c1)' } }));
    // Your bar (green), under the judge's bar
    if (humanScore != null) {
      const humanWidth = (humanScore / 5) * 100;
      wrap.appendChild(h('div', { class: 'criterion-bar', style: { width: `${humanWidth}%`, background: 'var(--c4)' } }));
    }
    row.appendChild(wrap);

    const scoreText = humanScore != null ? `judge ${cs.score} · you ${humanScore}` : `judge ${cs.score}`;
    row.appendChild(h('span', { class: 'criterion-bar-score' }, scoreText));
    barsDiv.appendChild(row);
    
    // Rationale below
    if (cs.rationale) {
      const rationaleDiv = h('div', { style: { marginBottom: '0.5rem', fontSize: '0.85rem', color: 'var(--fg-muted)', marginLeft: '150px' } }, cs.rationale);
      barsDiv.appendChild(rationaleDiv);
    }
  }
  content.appendChild(barsDiv);
  
  // Legend for the bars
  const legendDiv = h('div', { style: { fontSize: '0.85rem', marginBottom: '1rem' } });
  legendDiv.appendChild(h('span', { style: { display: 'inline-block', width: '12px', height: '12px', background: 'var(--c1)', marginRight: '4px', verticalAlign: 'middle' } }));
  legendDiv.appendChild(h('span', { style: { marginRight: '1rem' } }, 'Judge'));
  if (rating?.scores && Object.keys(rating.scores).length > 0) {
    legendDiv.appendChild(h('span', { style: { display: 'inline-block', width: '12px', height: '12px', background: 'var(--c4)', marginRight: '4px', verticalAlign: 'middle' } }));
    legendDiv.appendChild(h('span', {}, 'Your rating'));
  }
  content.appendChild(legendDiv);

  // Link to judge transcript
  if (currentRun.artifacts.includes('judge/transcript.txt')) {
    content.appendChild(h('p', {}, h('a', { href: '#', onClick: (e) => { e.preventDefault(); currentLog = 'judge/transcript.txt'; currentTab = 'transcript'; renderRun(document.querySelector('main')); } }, 'View judge transcript')));
  }
}

function renderRate(content) {
  const rating = currentRun.rating;
  const rubric = currentRun.task.rubric;

  if (!rubric || rubric.length === 0) {
    content.appendChild(h('p', {}, 'No rubric defined'));
    return;
  }

  // Hide judge scores initially
  let showJudge = false;
  const judgeScoresDiv = h('div', { style: { marginBottom: '1rem' } });

  const showBtn = h('button', { style: { marginBottom: '1rem' } }, 'Show judge scores');
  showBtn.addEventListener('click', () => {
    showJudge = !showJudge;
    showBtn.textContent = showJudge ? 'Hide judge scores' : 'Show judge scores';
    judgeScoresDiv.style.display = showJudge ? 'block' : 'none';
  });
  content.appendChild(showBtn);

  // Judge scores (hidden by default)
  judgeScoresDiv.style.display = 'none';
  if (currentRun.judgement && currentRun.judgement.scores) {
    for (const cs of currentRun.judgement.scores) {
      judgeScoresDiv.appendChild(h('div', {}, `${cs.name}: ${cs.score}/5`));
    }
  }
  content.appendChild(judgeScoresDiv);

  // Form
  const form = h('form', { id: 'rating-form' });
  const scoresMap = rating?.scores || {};

  for (const c of rubric) {
    const div = h('div', { class: 'rating-criterion' });
    div.appendChild(h('div', { class: 'rating-criterion-name' }, c.name));
    div.appendChild(h('div', { class: 'rating-guide' }, c.guide));

    const buttons = h('div', { class: 'rating-buttons' });
    for (let i = 1; i <= 5; i++) {
      const btn = h('button', { type: 'button', class: scoresMap[c.id] === i ? 'selected' : '', data: { criterion: c.id, score: i } }, String(i));
      btn.addEventListener('click', () => {
        buttons.querySelectorAll('button').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
      buttons.appendChild(btn);
    }
    div.appendChild(buttons);
    form.appendChild(div);
  }

  // Verdict
  form.appendChild(h('h3', {}, 'Verdict'));
  const verdictRadios = h('div', { class: 'verdict-radios' });
  for (const v of ['accept', 'minor-edits', 'major-edits', 'reject']) {
    const label = h('label', {},
      h('input', { type: 'radio', name: 'verdict', value: v, checked: rating?.verdict === v }),
      ' ', v
    );
    verdictRadios.appendChild(label);
  }
  form.appendChild(verdictRadios);

  // Notes
  form.appendChild(h('h3', {}, 'Notes'));
  const notes = h('textarea', { id: 'rating-notes', rows: '4', style: { width: '100%' } }, rating?.notes || '');
  form.appendChild(notes);

  // Save button
  const saveBtn = h('button', { type: 'submit', class: 'primary' }, 'Save');
  form.appendChild(saveBtn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const scores = {};
    form.querySelectorAll('.rating-buttons button.selected').forEach(btn => {
      scores[btn.dataset.criterion] = parseInt(btn.dataset.score);
    });
    const verdict = form.querySelector('input[name="verdict"]:checked')?.value || null;
    const notesText = notes.value;

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
      await api.updateRating(currentRun.id, scores, verdict, notesText);
      saveBtn.textContent = 'Saved';
      setTimeout(() => { saveBtn.disabled = false; saveBtn.textContent = 'Save'; }, 1000);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
      alert('Failed to save: ' + err.message);
    }
  });

  content.appendChild(form);
}

async function renderPrompt(content) {
  try {
    const prompt = await api.getArtifact(currentRun.id, 'prompt.md');
    content.appendChild(util.renderMarkdown(prompt));
  } catch (e) {
    // Use run's prompt if artifact not available
    content.appendChild(util.renderMarkdown(currentRun.prompt));
  }
}

async function cancelRun() {
  if (!confirm('Cancel this run?')) return;
  try {
    await api.cancelRun(currentRun.id);
    location.reload();
  } catch (e) {
    alert('Failed to cancel: ' + e.message);
  }
}

async function rerunRun() {
  try {
    const result = await api.rerunRun(currentRun.id);
    location.hash = `#/runs/${result.run_id}`;
  } catch (e) {
    alert('Failed to rerun: ' + e.message);
  }
}

async function deleteRun() {
  if (!confirm('Delete this run?')) return;
  try {
    await api.deleteRun(currentRun.id);
    location.hash = '#/runs';
  } catch (e) {
    alert('Failed to delete: ' + e.message);
  }
}

async function showRejudgeDialog() {
  let subjects;
  try {
    subjects = (await api.getSubjects()).subjects;
  } catch (e) {
    alert('Failed to load subjects: ' + e.message);
    return;
  }

  const select = h('select', {});
  for (const s of subjects) {
    select.appendChild(h('option', { value: s.id }, s.name));
  }

  const dialog = h('div', { style: { padding: '1rem', background: 'var(--bg-alt)', border: '1px solid var(--border)', borderRadius: '4px', position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', zIndex: 1000 } },
    h('h3', {}, 'Select judge'),
    select,
    h('br'),
    h('button', { class: 'primary', style: { marginTop: '0.5rem' }, onClick: async () => {
      try {
        await api.rejudgeRun(currentRun.id, select.value);
        dialog.remove();
        location.reload();
      } catch (e) {
        alert('Failed to rejudge: ' + e.message);
      }
    } }, 'Re-judge'),
    h('button', { style: { marginTop: '0.5rem', marginLeft: '0.5rem' }, onClick: () => dialog.remove() }, 'Cancel')
  );
  document.body.appendChild(dialog);
}
