// Tasks page
import * as api from '../api.js';
import * as util from '../util.js';
import { h, showError } from '../../app.js';

export async function render(container, taskId, path) {
  if (taskId) {
    await renderTaskDetail(container, taskId);
  } else {
    await renderTaskList(container);
  }
}

async function renderTaskList(container) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'Tasks'));

  let data;
  try {
    data = await api.getTasks();
  } catch (e) {
    showError(e.message, container);
    return;
  }

  // Show errors prominently
  if (data.errors && data.errors.length > 0) {
    const errDiv = h('div', { class: 'error' });
    errDiv.appendChild(h('strong', {}, 'Catalog errors:'));
    for (const err of data.errors) {
      errDiv.appendChild(h('div', {}, `${err.path}: ${err.error}`));
    }
    container.appendChild(errDiv);
  }

  // New task button
  const newBtn = h('button', { class: 'primary', style: { marginBottom: '1rem' } }, 'New task');
  newBtn.addEventListener('click', () => { location.hash = '#/tasks/new'; });
  container.appendChild(newBtn);

  // Group by category
  const categories = {};
  for (const task of data.tasks) {
    if (!categories[task.category]) categories[task.category] = [];
    categories[task.category].push(task);
  }

  for (const [cat, tasks] of Object.entries(categories).sort((a, b) => a[0].localeCompare(b[0]))) {
    const section = h('div', { class: 'category-section' });
    section.appendChild(h('div', { class: 'category-header' }, cat));

    const table = h('table', {});
    const thead = h('thead', {});
    thead.appendChild(h('tr', {},
      h('th', {}, 'ID'),
      h('th', {}, 'Title'),
      h('th', {}, 'Tags'),
      h('th', {}, 'Checks'),
      h('th', {}, 'Rubric')
    ));
    table.appendChild(thead);
    const tbody = h('tbody', {});

    for (const task of tasks.sort((a, b) => a.id.localeCompare(b.id))) {
      const tr = h('tr', {});
      tr.appendChild(h('td', {}, h('a', { href: `#/tasks/${task.id}` }, task.id)));
      tr.appendChild(h('td', {}, task.title));
      tr.appendChild(h('td', {}, task.tags.join(', ') || '-'));
      tr.appendChild(h('td', {}, String(task.checks.length)));
      tr.appendChild(h('td', {}, String(task.rubric.length)));
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    section.appendChild(table);
    container.appendChild(section);
  }
}

async function renderTaskDetail(container, taskId) {
  container.innerHTML = '';

  if (taskId === 'new') {
    await renderNewTask(container);
    return;
  }

  let data, templates;
  try {
    [data, templates] = await Promise.all([
      api.getTask(taskId),
      api.getTemplates()
    ]);
  } catch (e) {
    showError(e.message, container);
    return;
  }

  const task = data.task;
  container.appendChild(h('h1', {}, `Task: ${task.id}`));

  // Actions
  const actions = h('div', { class: 'actions' });
  const runBtn = h('button', { class: 'primary' }, 'Run this task');
  runBtn.addEventListener('click', () => { location.hash = `#/new?task=${task.id}`; });
  actions.appendChild(runBtn);
  container.appendChild(actions);

  // Info
  const info = h('dl', { class: 'status-detail' });
  info.appendChild(h('dt', {}, 'Category:'));
  info.appendChild(h('dd', {}, task.category));
  info.appendChild(h('dt', {}, 'Title:'));
  info.appendChild(h('dd', {}, task.title));
  info.appendChild(h('dt', {}, 'Tags:'));
  info.appendChild(h('dd', {}, task.tags.join(', ') || '-'));
  info.appendChild(h('dt', {}, 'Timeout:'));
  info.appendChild(h('dd', {}, `${task.timeout_sec}s`));
  if (data.fixture_files.length > 0) {
    info.appendChild(h('dt', {}, 'Fixture:'));
    info.appendChild(h('dd', {}, data.fixture_files.slice(0, 10).join(', ') + (data.fixture_files.length > 10 ? '...' : '')));
  }
  if (data.hidden_files.length > 0) {
    info.appendChild(h('dt', {}, 'Hidden:'));
    info.appendChild(h('dd', {}, data.hidden_files.join(', ')));
  }
  container.appendChild(info);

  // YAML editor
  container.appendChild(h('h2', {}, 'YAML'));
  const form = h('form', {});
  const textarea = h('textarea', { id: 'task-yaml', rows: '20', style: { width: '100%', fontFamily: 'monospace' } }, data.yaml);
  form.appendChild(textarea);

  const errorDiv = h('div', { class: 'error', style: { display: 'none' } });
  form.appendChild(errorDiv);

  const saveBtn = h('button', { type: 'submit', class: 'primary', style: { marginTop: '0.5rem' } }, 'Save');
  form.appendChild(saveBtn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorDiv.style.display = 'none';
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
      await api.updateTask(taskId, textarea.value);
      saveBtn.textContent = 'Saved';
      setTimeout(() => { saveBtn.disabled = false; saveBtn.textContent = 'Save'; }, 1000);
    } catch (err) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
      errorDiv.textContent = err.message;
      errorDiv.style.display = 'block';
    }
  });

  container.appendChild(form);

  // Prompt preview
  container.appendChild(h('h2', {}, 'Prompt'));
  container.appendChild(h('pre', { style: { maxHeight: '300px', overflowY: 'auto' } }, task.prompt));

  // Rubric
  container.appendChild(h('h2', {}, 'Rubric'));
  if (task.rubric.length === 0) {
    container.appendChild(h('p', {}, 'No rubric'));
  } else {
    const table = h('table', {});
    const thead = h('thead', {});
    thead.appendChild(h('tr', {}, h('th', {}, 'ID'), h('th', {}, 'Name'), h('th', {}, 'Weight')));
    table.appendChild(thead);
    const tbody = h('tbody', {});
    for (const c of task.rubric) {
      tbody.appendChild(h('tr', {}, h('td', {}, c.id), h('td', {}, c.name), h('td', {}, String(c.weight))));
    }
    table.appendChild(tbody);
    container.appendChild(table);
  }

  // Checks
  container.appendChild(h('h2', {}, 'Checks'));
  if (task.checks.length === 0) {
    container.appendChild(h('p', {}, 'No checks'));
  } else {
    const table = h('table', {});
    const thead = h('thead', {});
    thead.appendChild(h('tr', {}, h('th', {}, 'ID'), h('th', {}, 'Name'), h('th', {}, 'Weight'), h('th', {}, 'Timeout')));
    table.appendChild(thead);
    const tbody = h('tbody', {});
    for (const c of task.checks) {
      tbody.appendChild(h('tr', {}, h('td', {}, c.id), h('td', {}, c.name), h('td', {}, String(c.weight)), h('td', {}, `${c.timeout_sec}s`)));
    }
    table.appendChild(tbody);
    container.appendChild(table);
  }
}

async function renderNewTask(container) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'New task'));

  let tasksData, templates;
  try {
    [tasksData, templates] = await Promise.all([
      api.getTasks(),
      api.getTemplates()
    ]);
  } catch (e) {
    showError(e.message, container);
    return;
  }

  const categories = [...new Set(tasksData.tasks.map(t => t.category))];
  categories.sort();

  const form = h('form', {});

  // Category
  const catRow = h('div', { class: 'form-row' });
  catRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'new-task-category' }, 'Category'),
    h('input', { type: 'text', id: 'new-task-category', list: 'categories-list', required: 'required' })
  ));
  const datalist = h('datalist', { id: 'categories-list' });
  for (const cat of categories) {
    datalist.appendChild(h('option', { value: cat }));
  }
  catRow.appendChild(datalist);
  form.appendChild(catRow);

  // ID
  form.appendChild(h('div', { class: 'form-row' },
    h('div', { class: 'form-group' },
      h('label', { for: 'new-task-id' }, 'Task ID'),
      h('input', { type: 'text', id: 'new-task-id', pattern: '[a-z0-9-]+', required: 'required', placeholder: 'lowercase-kebab-case' })
    )
  ));

  // Fixture folder
  form.appendChild(h('div', { class: 'form-row' },
    h('div', { class: 'form-group' },
      h('label', { for: 'new-task-fixture' }, 'Fixture folder (absolute path, optional)'),
      h('input', { type: 'text', id: 'new-task-fixture', placeholder: '/path/to/existing/code' })
    )
  ));

  // YAML
  form.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'new-task-yaml' }, 'YAML'),
    h('textarea', { id: 'new-task-yaml', rows: '20', style: { width: '100%', fontFamily: 'monospace' } }, templates.task_yaml)
  ));

  const errorDiv = h('div', { class: 'error', style: { display: 'none' } });
  form.appendChild(errorDiv);

  const submitBtn = h('button', { type: 'submit', class: 'primary', style: { marginTop: '0.5rem' } }, 'Create');
  form.appendChild(submitBtn);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorDiv.style.display = 'none';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';

    const category = document.getElementById('new-task-category').value;
    const id = document.getElementById('new-task-id').value;
    const fixture = document.getElementById('new-task-fixture').value || null;
    const yaml = document.getElementById('new-task-yaml').value;

    try {
      await api.createTask(category, id, yaml, fixture);
      location.hash = `#/tasks/${id}`;
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create';
      errorDiv.textContent = err.message;
      errorDiv.style.display = 'block';
    }
  });

  container.appendChild(form);
}
