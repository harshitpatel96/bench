// New batch page
import * as api from '../api.js';
import * as util from '../util.js';
import { h, showError } from '../../app.js';
import { renderBuilder } from '../subject-builder.js';

export async function render(container, param, path) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'New batch'));

  // Parse preselected task from query
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const preselectedTask = params.get('task');

  let tasksData, subjectsData;
  try {
    [tasksData, subjectsData] = await Promise.all([api.getTasks(), api.getSubjects()]);
  } catch (e) {
    showError(e.message, container);
    return;
  }

  // Show catalog errors prominently
  if (tasksData.errors && tasksData.errors.length > 0) {
    const errDiv = h('div', { class: 'error' });
    errDiv.appendChild(h('strong', {}, 'Task catalog errors:'));
    for (const err of tasksData.errors) {
      errDiv.appendChild(h('div', {}, `${err.path}: ${err.error}`));
    }
    container.appendChild(errDiv);
  }

  if (subjectsData.errors && subjectsData.errors.length > 0) {
    const errDiv = h('div', { class: 'error' });
    errDiv.appendChild(h('strong', {}, 'Subject catalog errors:'));
    for (const err of subjectsData.errors) {
      errDiv.appendChild(h('div', {}, `${err.path}: ${err.error}`));
    }
    container.appendChild(errDiv);
  }

  // Group tasks by category
  const categories = {};
  for (const task of tasksData.tasks) {
    if (!categories[task.category]) categories[task.category] = [];
    categories[task.category].push(task);
  }
  for (const cat of Object.keys(categories)) {
    categories[cat].sort((a, b) => a.id.localeCompare(b.id));
  }

  // Find default judge
  const defaultJudge = subjectsData.subjects.find(s => s.default_judge);

  // Form
  const form = h('form', { id: 'batch-form' });

  // Tasks section
  form.appendChild(h('h2', {}, 'Tasks'));
  for (const [cat, tasks] of Object.entries(categories).sort((a, b) => a[0].localeCompare(b[0]))) {
    const section = h('div', { class: 'check-group' });
    const header = h('div', { class: 'check-group-header' });
    const selectAll = h('input', { type: 'checkbox', id: `select-all-${cat}` });
    selectAll.addEventListener('change', (e) => {
      const checked = e.target.checked;
      section.querySelectorAll('input[type="checkbox"][data-task]').forEach(cb => { cb.checked = checked; });
      updateCount();
    });
    header.appendChild(selectAll);
    header.appendChild(h('label', { for: `select-all-${cat}` }, ` ${cat} (${tasks.length})`));
    section.appendChild(header);

    const items = h('div', { class: 'check-group-items' });
    for (const task of tasks) {
      const label = h('label', {});
      const cb = h('input', { type: 'checkbox', name: 'task', value: task.id, 'data-task': task.id });
      if (task.id === preselectedTask) cb.checked = true;
      cb.addEventListener('change', updateCount);
      label.appendChild(cb);
      label.appendChild(document.createTextNode(` ${task.title}`));
      label.appendChild(h('span', { style: { color: 'var(--fg-muted)', fontSize: '0.85rem', marginLeft: '0.3rem' } }, `(${task.id})`));
      items.appendChild(label);
    }
    section.appendChild(items);
    form.appendChild(section);
  }

  // Subjects section
  const subjectsHeader = h('div', { style: { display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.5rem' } });
  subjectsHeader.appendChild(h('h2', { style: { margin: '0' } }, 'Subjects'));
  const newSubjectBtn = h('button', { type: 'button', style: { fontSize: '0.85rem' } }, '+ New subject');
  subjectsHeader.appendChild(newSubjectBtn);
  form.appendChild(subjectsHeader);

  const subjectsDiv = h('div', { class: 'check-group-items' });
  for (const subject of subjectsData.subjects) {
    const label = h('label', {});
    const cb = h('input', { type: 'checkbox', name: 'subject', value: subject.id });
    cb.addEventListener('change', updateCount);
    label.appendChild(cb);
    label.appendChild(document.createTextNode(` ${subject.name}`));
    subjectsDiv.appendChild(label);
  }
  form.appendChild(subjectsDiv);

  // Inline builder panel (hidden by default)
  const builderPanel = h('div', { class: 'builder-inline', style: { display: 'none', marginTop: '1rem', padding: '1rem', border: '1px solid var(--border)', borderRadius: '4px' } });
  form.appendChild(builderPanel);

  newSubjectBtn.addEventListener('click', async () => {
    if (builderPanel.style.display === 'none') {
      builderPanel.style.display = 'block';
      newSubjectBtn.textContent = '− Cancel';
      await renderBuilder(builderPanel, {
        inline: true,
        onSave: async (id) => {
          builderPanel.innerHTML = '';
          builderPanel.style.display = 'none';
          newSubjectBtn.textContent = '+ New subject';
          // Reload subjects
          try {
            const newData = await api.getSubjects();
            subjectsDiv.innerHTML = '';
            for (const subject of newData.subjects.sort((a, b) => a.id.localeCompare(b.id))) {
              const label = h('label', {});
              const cb = h('input', { type: 'checkbox', name: 'subject', value: subject.id });
              // Check the new subject
              if (subject.id === id) cb.checked = true;
              cb.addEventListener('change', updateCount);
              label.appendChild(cb);
              label.appendChild(document.createTextNode(` ${subject.name}`));
              subjectsDiv.appendChild(label);
            }
            updateCount();
          } catch (e) {
            showError(e.message, form);
          }
        }
      });
    } else {
      builderPanel.style.display = 'none';
      builderPanel.innerHTML = '';
      newSubjectBtn.textContent = '+ New subject';
    }
  });


  // Options
  form.appendChild(h('h2', {}, 'Options'));

  // Repeats
  const repeatsRow = h('div', { class: 'form-row' });
  repeatsRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'repeats' }, 'Repeats'),
    h('input', { type: 'number', id: 'repeats', min: '1', max: '10', value: '1' })
  ));
  form.appendChild(repeatsRow);

  // Judge
  const judgeRow = h('div', { class: 'form-row' });
  const judgeSelect = h('select', { id: 'judge' });
  judgeSelect.appendChild(h('option', { value: '' }, 'No LLM judge'));
  for (const s of subjectsData.subjects) {
    const opt = h('option', { value: s.id }, s.name);
    if (s.id === defaultJudge?.id) opt.selected = true;
    judgeSelect.appendChild(opt);
  }
  judgeRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'judge' }, 'LLM Judge'),
    judgeSelect
  ));
  form.appendChild(judgeRow);

  // Label
  const labelRow = h('div', { class: 'form-row' });
  labelRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'batch-label' }, 'Label (optional)'),
    h('input', { type: 'text', id: 'batch-label', placeholder: 'e.g., v1 comparison' })
  ));
  form.appendChild(labelRow);

  // Count display
  const countDiv = h('div', { style: { marginBottom: '1rem' } });
  countDiv.appendChild(h('strong', {}, 'Run count: '));
  countDiv.appendChild(h('span', { id: 'run-count' }, '0'));
  form.appendChild(countDiv);

  // Submit
  const submitBtn = h('button', { type: 'submit', class: 'primary' }, 'Start');
  form.appendChild(submitBtn);

  container.appendChild(form);

  // Handle submit
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tasks = Array.from(form.querySelectorAll('input[name="task"]:checked')).map(cb => cb.value);
    const subjects = Array.from(form.querySelectorAll('input[name="subject"]:checked')).map(cb => cb.value);
    const repeats = parseInt(document.getElementById('repeats').value) || 1;
    const judge = document.getElementById('judge').value || null;
    const label = document.getElementById('batch-label').value || null;

    if (tasks.length === 0) {
      alert('Select at least one task');
      return;
    }
    if (subjects.length === 0) {
      alert('Select at least one subject');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Starting...';

    try {
      const result = await api.createBatch(tasks, subjects, repeats, judge, label);
      location.hash = `#/runs?batch_id=${result.batch_id}`;
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Start';
      alert('Failed to create batch: ' + err.message);
    }
  });

  // Initial count
  updateCount();

  function updateCount() {
    const tasks = form.querySelectorAll('input[name="task"]:checked').length;
    const subjects = form.querySelectorAll('input[name="subject"]:checked').length;
    const repeats = parseInt(document.getElementById('repeats').value) || 1;
    document.getElementById('run-count').textContent = tasks * subjects * repeats;
  }

  // Update count when repeats changes
  document.getElementById('repeats').addEventListener('input', updateCount);
}
