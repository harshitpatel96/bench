// Subjects page
import * as api from '../api.js';
import * as util from '../util.js';
import { h, showError } from '../../app.js';
import { renderBuilder } from '../subject-builder.js';

// Extract agent/profile from command
function extractAgent(command) {
  const cmd = command.join(' ');
  // Claude: --agent <id>
  const claudeMatch = cmd.match(/--agent\s+(\S+)/);
  if (claudeMatch) return { type: 'agent', id: claudeMatch[1] };
  // Kiro: --agent <name>
  const kiroMatch = cmd.match(/--agent\s+(\S+)/);
  if (kiroMatch) return { type: 'agent', id: kiroMatch[1] };
  // Codex: --profile <name>
  const codexMatch = cmd.match(/--profile\s+(\S+)/);
  if (codexMatch) return { type: 'profile', id: codexMatch[1] };
  // OMP: --append-system-prompt=<file>
  const ompMatch = cmd.match(/--append-system-prompt=[^=]+\.md/);
  if (ompMatch) {
    const match = cmd.match(/--append-system-prompt=([^=]+\.md)/);
    if (match) return { type: 'agent', id: match[1].split('/').pop().replace(/\.md$/, '') };
  }
  return null;
}

function formatCommand(cmd) {
  return cmd.map(arg => arg.includes(' ') ? `"${arg}"` : arg).join(' ');
}
export async function render(container, subjectId, path) {
  if (subjectId) {
    await renderSubjectDetail(container, subjectId);
  } else {
    await renderSubjectList(container);
  }
}

async function renderSubjectList(container) {
  container.innerHTML = '';
  container.appendChild(h('h1', {}, 'Subjects'));

  let data;
  try {
    data = await api.getSubjects();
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

  // New subject button
  const newBtn = h('button', { class: 'primary', style: { marginBottom: '1rem' } }, 'New subject');
  newBtn.addEventListener('click', () => { location.hash = '#/subjects/new'; });
  container.appendChild(newBtn);

  if (data.subjects.length === 0) {
    container.appendChild(h('p', {}, 'No subjects'));
    return;
  }

  const table = h('table', {});
  const thead = h('thead', {});
  thead.appendChild(h('tr', {},
    h('th', {}, 'ID'),
    h('th', {}, 'Name'),
    h('th', {}, 'Harness'),
    h('th', {}, 'Model'),
    h('th', {}, 'Agent/Profile'),
    h('th', {}, 'Default Judge')
  ));
  table.appendChild(thead);
  const tbody = h('tbody', {});

  for (const subject of data.subjects.sort((a, b) => a.id.localeCompare(b.id))) {
    const tr = h('tr', {});
    tr.appendChild(h('td', {}, h('a', { href: `#/subjects/${subject.id}` }, subject.id)));
    tr.appendChild(h('td', {}, subject.name));
    tr.appendChild(h('td', {}, subject.harness));
    tr.appendChild(h('td', {}, subject.model));
    const agent = extractAgent(subject.command);
    tr.appendChild(h('td', {}, agent ? `${agent.type === 'profile' ? '⏣ ' : '⟁ '}${agent.id}` : ''));
    tr.appendChild(h('td', {}, subject.default_judge ? '✓' : ''));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

async function renderSubjectDetail(container, subjectId) {
  container.innerHTML = '';

  if (subjectId === 'new') {
    await renderNewSubject(container);
    return;
  }

  let data, templates;
  try {
    [data, templates] = await Promise.all([
      api.getSubject(subjectId),
      api.getTemplates()
    ]);
  } catch (e) {
    showError(e.message, container);
    return;
  }

  const subject = data.subject;
  container.appendChild(h('h1', {}, `Subject: ${subject.id}`));

  // Info
  const info = h('dl', { class: 'status-detail' });
  info.appendChild(h('dt', {}, 'Name:'));
  info.appendChild(h('dd', {}, subject.name));
  info.appendChild(h('dt', {}, 'Harness:'));
  info.appendChild(h('dd', {}, subject.harness));
  info.appendChild(h('dt', {}, 'Model:'));
  info.appendChild(h('dd', {}, subject.model));
  info.appendChild(h('dt', {}, 'File:'));
  info.appendChild(h('dd', {}, subject.file));
  if (subject.default_judge) {
    info.appendChild(h('dt', {}, 'Default judge:'));
    info.appendChild(h('dd', {}, 'Yes'));
  }
  container.appendChild(info);

  // Command
  container.appendChild(h('h2', {}, 'Command'));
  container.appendChild(h('pre', {}, subject.command.join(' ')));

  // Env
  if (Object.keys(subject.env).length > 0) {
    container.appendChild(h('h2', {}, 'Environment'));
    const envTable = h('table', {});
    for (const [k, v] of Object.entries(subject.env)) {
      envTable.appendChild(h('tr', {}, h('td', {}, k), h('td', {}, v)));
    }
    container.appendChild(envTable);
  }

  // Notes
  if (subject.notes) {
    container.appendChild(h('h2', {}, 'Notes'));
    container.appendChild(h('p', {}, subject.notes));
  }

  // YAML editor
  container.appendChild(h('h2', {}, 'YAML'));
  const form = h('form', {});
  const textarea = h('textarea', { id: 'subject-yaml', rows: '20', style: { width: '100%', fontFamily: 'monospace' } }, data.yaml);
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
      await api.updateSubject(subjectId, textarea.value);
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
}

async function renderNewSubject(container) {
  await renderBuilder(container, {
    onSave: (id) => { location.hash = `#/subjects/${id}`; }
  });
}
