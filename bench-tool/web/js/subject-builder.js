// Subject builder component used in Subjects page and New batch page.
import * as api from './api.js';
import { h, showError } from '../app.js';

/**
 * @param {HTMLElement} container 
 * @param {object} options 
 * @param {function} options.onSave - Called after successful save with the subject id.
 * @param {boolean} options.inline - If true, render inline (no h1 header).
 */
export async function renderBuilder(container, options = {}) {
  const { onSave, inline = false } = options;
  container.innerHTML = '';

  if (!inline) {
    container.appendChild(h('h1', {}, 'New subject'));
  }

  // Mode tabs
  const tabs = h('div', { class: 'tabs' });
  const buildTab = h('button', { class: 'tab active' }, 'Build from an agent');
  const rawTab = h('button', { class: 'tab' }, 'Raw YAML');
  tabs.appendChild(buildTab);
  tabs.appendChild(rawTab);
  container.appendChild(tabs);

  const buildPanel = h('div', { class: 'builder-panel' });
  const rawPanel = h('div', { class: 'builder-panel', style: { display: 'none' } });
  container.appendChild(buildPanel);
  container.appendChild(rawPanel);

  // Load harnesses
  let harnessesData;
  try {
    harnessesData = await api.getHarnesses();
  } catch (e) {
    showError(e.message, container);
    return;
  }
  const harnesses = harnessesData.harnesses;

  // Build panel
  await renderBuildPanel(buildPanel, harnesses, onSave);

  // Raw YAML panel
  await renderRawPanel(rawPanel, onSave);

  // Tab switching
  buildTab.addEventListener('click', () => {
    buildTab.classList.add('active');
    rawTab.classList.remove('active');
    buildPanel.style.display = 'block';
    rawPanel.style.display = 'none';
  });
  rawTab.addEventListener('click', () => {
    rawTab.classList.add('active');
    buildTab.classList.remove('active');
    rawPanel.style.display = 'block';
    buildPanel.style.display = 'none';
  });
}

async function renderBuildPanel(panel, harnesses, onSave) {
  const form = h('form', {});

  // Harness select
  const harnessRow = h('div', { class: 'form-row' });
  const harnessSelect = h('select', { id: 'builder-harness' });
  for (const hInfo of harnesses) {
    harnessSelect.appendChild(h('option', { value: hInfo.harness }, hInfo.label));
  }
  harnessRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'builder-harness' }, 'Harness'),
    harnessSelect
  ));
  form.appendChild(harnessRow);

  // Model select + Other input
  const modelRow = h('div', { class: 'form-row' });
  const modelSelect = h('select', { id: 'builder-model' });
  const modelOtherInput = h('input', { type: 'text', id: 'builder-model-other', placeholder: 'Model ID', style: { display: 'none' } });
  const modelOtherLabel = h('label', { style: { display: 'none' } }, 'Other model:');
  modelOtherLabel.appendChild(modelOtherInput);
  modelRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'builder-model' }, 'Model'),
    modelSelect,
    modelOtherLabel
  ));
  form.appendChild(modelRow);

  // Agent/profile select with search
  const agentRow = h('div', { class: 'form-row' });
  const agentSearch = h('input', { type: 'text', id: 'builder-agent-search', placeholder: 'Search agents...' });
  const agentList = h('div', { class: 'agent-list', id: 'builder-agent-list' });
  agentRow.appendChild(h('div', { class: 'form-group', style: { flex: '1' } },
    h('label', {}, 'Agent/Profile (optional)'),
    agentSearch,
    agentList
  ));
  form.appendChild(agentRow);

  // Custom instructions
  const instructionsRow = h('div', { class: 'form-row', id: 'builder-instructions-row' });
  const instructionsTextarea = h('textarea', { id: 'builder-instructions', rows: '4', style: { width: '100%' }, placeholder: 'Custom instructions to append to the system prompt...' });
  instructionsRow.appendChild(h('div', { class: 'form-group', style: { flex: '1' } },
    h('label', { for: 'builder-instructions' }, 'Custom Instructions (optional)'),
    instructionsTextarea
  ));
  form.appendChild(instructionsRow);

  // Extra args
  const extraArgsRow = h('div', { class: 'form-row' });
  const extraArgsInput = h('input', { type: 'text', id: 'builder-extra-args', placeholder: 'e.g., --timeout 60' });
  extraArgsRow.appendChild(h('div', { class: 'form-group', style: { flex: '1' } },
    h('label', { for: 'builder-extra-args' }, 'Extra Args (optional, space-separated)'),
    extraArgsInput
  ));
  form.appendChild(extraArgsRow);

  // Name and ID
  const nameIdRow = h('div', { class: 'form-row' });
  const nameInput = h('input', { type: 'text', id: 'builder-name', placeholder: 'Auto-generated from harness/model/agent' });
  const idInput = h('input', { type: 'text', id: 'builder-id', placeholder: 'Auto-generated from name' });
  nameIdRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'builder-name' }, 'Name (optional)'),
    nameInput
  ));
  nameIdRow.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'builder-id' }, 'ID (optional)'),
    idInput
  ));
  form.appendChild(nameIdRow);

  // Preview
  form.appendChild(h('h3', {}, 'Preview'));
  const previewTextarea = h('textarea', { id: 'builder-preview', rows: '12', style: { width: '100%', fontFamily: 'monospace' }, readonly: 'readonly' });
  form.appendChild(previewTextarea);

  // Error display
  const errorDiv = h('div', { class: 'error', style: { display: 'none' } });
  form.appendChild(errorDiv);

  // Buttons
  const buttonRow = h('div', { class: 'actions' });
  const composeBtn = h('button', { type: 'button', class: 'primary' }, 'Compose');
  const saveBtn = h('button', { type: 'submit', class: 'primary', disabled: 'disabled' }, 'Save');
  buttonRow.appendChild(composeBtn);
  buttonRow.appendChild(saveBtn);
  form.appendChild(buttonRow);

  panel.appendChild(form);

  // State
  let selectedAgent = null;
  let lastComposed = null;

  // Update model dropdown when harness changes
  function updateModelSelect() {
    const harness = harnessSelect.value;
    const hInfo = harnesses.find(h => h.harness === harness);
    if (!hInfo) return;

    modelSelect.innerHTML = '';
    // Add "Other..." option
    const otherOpt = h('option', { value: '__other__' }, 'Other...');
    modelSelect.appendChild(otherOpt);

    for (const m of hInfo.models) {
      const opt = h('option', { value: m.id }, m.label);
      if (m.description) opt.title = m.description;
      modelSelect.appendChild(opt);
    }

    // Move "Other..." to end
    modelSelect.appendChild(otherOpt);
    otherOpt.selected = false;
    modelSelect.firstChild.selected = true;

    // Show/hide models_error
    const existingError = form.querySelector('.models-error');
    if (existingError) existingError.remove();
    if (hInfo.models_error) {
      const errDiv = h('div', { class: 'models-error', style: { color: 'var(--warning)', fontSize: '0.85rem', marginBottom: '0.5rem' } }, 
        `Could not list models: ${hInfo.models_error}`);
      modelRow.insertBefore(errDiv, modelRow.firstChild.nextSibling);
    }
  }

  // Update agent list when harness changes
  function updateAgentList(filter = '') {
    const harness = harnessSelect.value;
    const hInfo = harnesses.find(h => h.harness === harness);
    if (!hInfo) return;

    agentList.innerHTML = '';
    selectedAgent = null;

    const agents = hInfo.agents || [];
    const filtered = filter 
      ? agents.filter(a => a.name.toLowerCase().includes(filter.toLowerCase()) || a.id.toLowerCase().includes(filter.toLowerCase()))
      : agents;

    // Group by source
    const groups = {};
    for (const a of filtered) {
      if (!groups[a.source]) groups[a.source] = [];
      groups[a.source].push(a);
    }

    if (filtered.length === 0) {
      agentList.appendChild(h('div', { style: { color: 'var(--fg-muted)', padding: '0.5rem' } }, 
        filter ? 'No matching agents' : 'No agents found'));
      return;
    }

    for (const [source, list] of Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0]))) {
      const groupDiv = h('div', { class: 'agent-group' });
      groupDiv.appendChild(h('div', { class: 'agent-group-label' }, source));
      for (const a of list) {
        const item = h('div', { class: 'agent-item', 'data-id': a.id, 'data-name': a.name });
        item.appendChild(h('div', { class: 'agent-item-name' }, a.name));
        if (a.description) {
          item.appendChild(h('div', { class: 'agent-item-desc' }, a.description.slice(0, 100) + (a.description.length > 100 ? '...' : '')));
        }
        item.addEventListener('click', () => {
          agentList.querySelectorAll('.agent-item').forEach(el => el.classList.remove('selected'));
          item.classList.add('selected');
          selectedAgent = a.id;
        });
        groupDiv.appendChild(item);
      }
      agentList.appendChild(groupDiv);
    }
  }

  // Update instructions visibility
  function updateInstructionsVisibility() {
    const harness = harnessSelect.value;
    const hInfo = harnesses.find(h => h.harness === harness);
    instructionsRow.style.display = hInfo?.supports_instructions ? 'block' : 'none';
  }

  // Compose preview
  async function composePreview() {
    const harness = harnessSelect.value;
    let model = modelSelect.value;
    if (model === '__other__') {
      model = modelOtherInput.value.trim() || 'default';
    }
    const instructions = instructionsTextarea.value.trim();
    const extraArgsStr = extraArgsInput.value.trim();
    const extraArgs = extraArgsStr ? extraArgsStr.split(/\s+/) : [];
    const name = nameInput.value.trim();
    const id = idInput.value.trim();

    errorDiv.style.display = 'none';
    composeBtn.disabled = true;
    composeBtn.textContent = 'Composing...';

    try {
      const result = await api.composeSubject(harness, model, selectedAgent, instructions, extraArgs, name, id);
      previewTextarea.value = result.yaml;
      lastComposed = result;
      saveBtn.disabled = false;
    } catch (e) {
      errorDiv.textContent = e.message;
      errorDiv.style.display = 'block';
      saveBtn.disabled = true;
    } finally {
      composeBtn.disabled = false;
      composeBtn.textContent = 'Compose';
    }
  }

  // Save
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!lastComposed) return;

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
      // Check if the YAML has an instructions file reference
      const hasInstructions = lastComposed.instructions_file !== null;
      const instructions = hasInstructions ? instructionsTextarea.value.trim() : null;
      
      await api.createSubjectWithInstructions(lastComposed.id, lastComposed.yaml, instructions);
      saveBtn.textContent = 'Saved';
      if (onSave) onSave(lastComposed.id);
    } catch (e) {
      errorDiv.textContent = e.message;
      errorDiv.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  // Event listeners
  harnessSelect.addEventListener('change', () => {
    updateModelSelect();
    updateAgentList(agentSearch.value);
    updateInstructionsVisibility();
  });

  modelSelect.addEventListener('change', () => {
    const isOther = modelSelect.value === '__other__';
    modelOtherLabel.style.display = isOther ? 'inline' : 'none';
    modelOtherInput.style.display = isOther ? 'inline-block' : 'none';
  });

  agentSearch.addEventListener('input', () => {
    updateAgentList(agentSearch.value);
  });

  composeBtn.addEventListener('click', composePreview);

  // Initialize
  updateModelSelect();
  updateAgentList();
  updateInstructionsVisibility();
}

async function renderRawPanel(panel, onSave) {
  let templates;
  try {
    templates = await api.getTemplates();
  } catch (e) {
    showError(e.message, panel);
    return;
  }

  const form = h('form', {});

  // ID
  form.appendChild(h('div', { class: 'form-row' },
    h('div', { class: 'form-group' },
      h('label', { for: 'raw-subject-id' }, 'Subject ID'),
      h('input', { type: 'text', id: 'raw-subject-id', pattern: '[a-zA-Z0-9_-]+', required: 'required', placeholder: 'e.g., claude-sonnet' })
    )
  ));

  // YAML
  form.appendChild(h('div', { class: 'form-group' },
    h('label', { for: 'raw-subject-yaml' }, 'YAML'),
    h('textarea', { id: 'raw-subject-yaml', rows: '20', style: { width: '100%', fontFamily: 'monospace' } }, templates.subject_yaml)
  ));

  const errorDiv = h('div', { class: 'error', style: { display: 'none' } });
  form.appendChild(errorDiv);

  const submitBtn = h('button', { type: 'submit', class: 'primary', style: { marginTop: '0.5rem' } }, 'Create');
  form.appendChild(submitBtn);

  panel.appendChild(form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorDiv.style.display = 'none';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';

    const id = document.getElementById('raw-subject-id').value;
    const yaml = document.getElementById('raw-subject-yaml').value;

    try {
      await api.createSubject(id, yaml);
      if (onSave) onSave(id);
    } catch (err) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create';
      errorDiv.textContent = err.message;
      errorDiv.style.display = 'block';
    }
  });
}
