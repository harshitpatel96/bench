// The project a page belongs to. Every screen but the Projects page lives under /p/<id>/, and its
// API under /api/p/<id>/. The router sets the id from the address; links and fetches read it here.
let id = null;

/** The id of the project on screen, or null on the Projects page. */
export const projectId = () => id;

/** Called by the router on each navigation. */
export function setProject(next) {
  id = next;
}

/** The in-project address of a screen path: base() + "/e/…", or "/" + … outside a project. */
export const base = () => (id ? `/p/${encodeURIComponent(id)}` : "");

/** An in-project link: inHref("/e/x/y") → "/p/<id>/e/x/y"; inHref("/") → "/p/<id>/". */
export const inHref = (path = "/") => `${base()}${path}`;

/** The API prefix of the project on screen. */
export const apiBase = () => (id ? `/api/p/${encodeURIComponent(id)}` : "/api");
