// HTTP API client
const BASE = '/api';
const HEADERS = { 'Content-Type': 'application/json', 'X-Bench': '1' };
// A request that gets no answer in this time fails, so that it does not hold one of the
// browser's few connections to the server (6 per host) while the UI keeps polling.
const TIMEOUT_MS = 15000;

async function send(url, opts = {}) {
  try {
    return await fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (e.name === 'TimeoutError') throw new Error(`The server did not answer within ${TIMEOUT_MS / 1000} s`);
    throw new Error('Cannot reach the server');
  }
}

async function request(method, path, body = null) {
  const opts = { method, headers: HEADERS };
  if (body !== null) opts.body = JSON.stringify(body);
  const res = await send(BASE + path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function getStatus() {
  return request('GET', '/status');
}

export function getTasks() {
  return request('GET', '/tasks');
}

export function getTask(id) {
  return request('GET', `/tasks/${encodeURIComponent(id)}`);
}

export function createTask(category, id, yaml, fixtureFrom) {
  const body = { category, id, yaml };
  if (fixtureFrom) body.fixture_from = fixtureFrom;
  return request('POST', '/tasks', body);
}

export function updateTask(id, yaml) {
  return request('PUT', `/tasks/${encodeURIComponent(id)}`, { yaml });
}

export function getSubjects() {
  return request('GET', '/subjects');
}

export function getSubject(id) {
  return request('GET', `/subjects/${encodeURIComponent(id)}`);
}

export function createSubject(id, yaml) {
  return request('POST', '/subjects', { id, yaml });
}

export function updateSubject(id, yaml) {
  return request('PUT', `/subjects/${encodeURIComponent(id)}`, { yaml });
}

export function getTemplates() {
  return request('GET', '/templates');
}

export function createBatch(taskIds, subjectIds, repeats, judgeSubjectId, label) {
  const body = { task_ids: taskIds, subject_ids: subjectIds, repeats, judge_subject_id: judgeSubjectId };
  if (label) body.label = label;
  return request('POST', '/batches', body);
}

export function getBatches() {
  return request('GET', '/batches');
}

export function cancelBatch(id) {
  return request('POST', `/batches/${encodeURIComponent(id)}/cancel`);
}

export function getRuns(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') qs.set(k, v);
  }
  const path = '/runs' + (qs.toString() ? '?' + qs : '');
  return request('GET', path);
}

export function getRun(id) {
  return request('GET', `/runs/${encodeURIComponent(id)}`);
}

export async function getArtifact(runId, path) {
  const r = await send(`${BASE}/runs/${encodeURIComponent(runId)}/artifact?path=${encodeURIComponent(path)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// The bytes of a growing file from `offset` to its end, and its size: the offset for the next call.
// Offsets are bytes, not characters, so a transcript with non-ASCII text does not repeat itself.
export async function getArtifactTail(runId, path, offset) {
  const r = await send(`${BASE}/runs/${encodeURIComponent(runId)}/artifact?path=${encodeURIComponent(path)}&offset=${offset}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return { text: await r.text(), size: Number(r.headers.get('X-Size')) };
}

export function cancelRun(id) {
  return request('POST', `/runs/${encodeURIComponent(id)}/cancel`);
}

export function rejudgeRun(id, judgeSubjectId) {
  return request('POST', `/runs/${encodeURIComponent(id)}/rejudge`, { judge_subject_id: judgeSubjectId });
}

export function rerunRun(id) {
  return request('POST', `/runs/${encodeURIComponent(id)}/rerun`);
}

export function deleteRun(id) {
  return request('DELETE', `/runs/${encodeURIComponent(id)}`);
}

export function updateRating(runId, scores, verdict, notes) {
  return request('PUT', `/runs/${encodeURIComponent(runId)}/rating`, { scores, verdict, notes });
}

export function getLeaderboard(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') qs.set(k, v);
  }
  const path = '/leaderboard' + (qs.toString() ? '?' + qs : '');
  return request('GET', path);
}

export function getHarnesses() {
  return request('GET', '/harnesses');
}

export function composeSubject(harness, model, agent, instructions, extraArgs, name, id) {
  const body = { harness, model: model || 'default' };
  if (agent) body.agent = agent;
  if (instructions) body.instructions = instructions;
  if (extraArgs && extraArgs.length) body.extra_args = extraArgs;
  if (name) body.name = name;
  if (id) body.id = id;
  return request('POST', '/subjects/compose', body);
}

export function createSubjectWithInstructions(id, yaml, instructions) {
  const body = { id, yaml };
  if (instructions) body.instructions = instructions;
  return request('POST', '/subjects', body);
}
export function getCharts(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null && v !== '') qs.set(k, v);
  }
  const path = '/charts' + (qs.toString() ? '?' + qs : '');
  return request('GET', path);
}
