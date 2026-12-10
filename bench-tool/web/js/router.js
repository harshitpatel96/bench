// Router and page components
import * as api from './api.js';
import * as util from './util.js';
import { h, showError, subjectName, revealSubject, getBlindMode } from '../app.js';

// Import page modules (defined below)
import * as leaderboard from './pages/leaderboard.js';
import * as runs from './pages/runs.js';
import * as newBatch from './pages/new.js';
import * as runDetail from './pages/run-detail.js';
import * as compare from './pages/compare.js';
import * as tasks from './pages/tasks.js';
import * as subjects from './pages/subjects.js';
import * as charts from './pages/charts.js';
const main = document.getElementById('main');
let currentPage = null;
let currentCleanup = null;

export function navigate(hash) {
  if (currentCleanup) {
    currentCleanup();
    currentCleanup = null;
  }

  // Update nav active state. Pages read their own query (for example ?batch_id=) from location.hash.
  const path = hash.replace(/^#/, '').split('?')[0] || '/';
  document.querySelectorAll('#nav a').forEach(a => {
    a.classList.toggle('active', a.getAttribute('href') === `#${path}` || (path.startsWith('/runs/') && a.getAttribute('href') === '#/runs'));
  });

  // Parse route
  const routes = [
    { match: /^\/$/, page: leaderboard },
    { match: /^\/charts$/, page: charts },
    { match: /^\/runs$/, page: runs },
    { match: /^\/new$/, page: newBatch },
    { match: /^\/runs\/([^/]+)$/, page: runDetail, param: 1 },
    { match: /^\/compare\/([^/]+)$/, page: compare, param: 1 },
    { match: /^\/tasks$/, page: tasks },
    { match: /^\/tasks\/([^/]+)$/, page: tasks, param: 1 },
    { match: /^\/subjects$/, page: subjects },
    { match: /^\/subjects\/([^/]+)$/, page: subjects, param: 1 },
  ];

  let matched = null;
  let param = null;
  for (const route of routes) {
    const m = path.match(route.match);
    if (m) {
      matched = route;
      param = route.param ? m[route.param] : null;
      break;
    }
  }

  if (!matched) {
    main.innerHTML = '';
    main.appendChild(h('h1', {}, 'Not found'));
    return;
  }

  currentPage = matched.page;
  const result = matched.page.render(main, param, path);
  if (result && typeof result === 'function') {
    currentCleanup = result;
  }
}
