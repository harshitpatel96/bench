// What the shell reads once per page load: the root of the project on screen (its name, absolute
// path, results and experiments folder names, README) and the project list for the switcher.
// Null outside a project or when the server cannot say.
import { api } from "./api.js";
import { projectId } from "./project.js";

const roots = new Map();
let projects = null;

export function getRoot() {
  const id = projectId();
  if (!id) return Promise.resolve(null);
  if (!roots.has(id)) roots.set(id, api.root().catch(() => null));
  return roots.get(id);
}

/** GET /api/projects, kept until forgetProjects (after an add or a remove). */
export function getProjects() {
  projects ??= api.projects().catch((e) => {
    projects = null;
    throw e;
  });
  return projects;
}

export function forgetProjects() {
  projects = null;
}
