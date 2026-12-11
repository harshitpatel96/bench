// The project root `bench ui` serves: its name, absolute path, the results and experiments folder
// names, and its README. Read once per page load; null when the server cannot say.
import { api } from "./api.js";

let root = null;

export function getRoot() {
  root ??= api.root().catch(() => null);
  return root;
}
