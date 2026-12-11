// The safe Markdown renderer for benchmark READMEs: headings, paragraphs, lists, bold and
// italic, inline code, fenced code, and links (http, https, and relative). Everything else,
// HTML included, comes out escaped.

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** The link target when it is http, https, or relative; null for anything else (javascript:, data:, //host). */
function safeHref(url: string): string | null {
  // Browsers drop tabs and newlines inside URLs, so `java\tscript:` must not pass as relative.
  if (!url || /[\x00-\x20\x7f\\]/.test(url) || url.startsWith("//")) return null;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  return !scheme || /^https?$/i.test(scheme[1]) ? url : null;
}

/** Bold and italic, on text that is already escaped. */
function emphasis(s: string): string {
  return s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)([\s\S]*?\S)__/g, "<strong>$1</strong>")
    .replace(/\*([^\s*](?:[^*]*?[^\s*])?)\*/g, "<em>$1</em>")
    .replace(/(^|[^\w])_([^\s_](?:[^_]*?[^\s_])?)_(?!\w)/g, "$1<em>$2</em>");
}

const LINK_RE = /\[([^\]]*)\]\(([^()\s]*)(?:\s+"[^"]*")?\)/g;

function text(s: string): string {
  let out = "";
  let last = 0;
  for (const m of s.matchAll(LINK_RE)) {
    out += emphasis(escapeHtml(s.slice(last, m.index)));
    const label = emphasis(escapeHtml(m[1]));
    const href = safeHref(m[2]);
    out += href === null ? label : `<a href="${escapeHtml(href)}"${/^https?:/i.test(href) ? ' rel="noopener noreferrer"' : ""}>${label}</a>`;
    last = m.index + m[0].length;
  }
  return out + emphasis(escapeHtml(s.slice(last)));
}

/** Inline Markdown: code spans first, since their content is literal. */
function inline(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const tick = src.indexOf("`", i);
    if (tick < 0) break;
    let n = tick;
    while (src[n] === "`") n++;
    const end = src.indexOf(src.slice(tick, n), n);
    if (end < 0) {
      out += text(src.slice(i, n));
      i = n;
      continue;
    }
    out += `${text(src.slice(i, tick))}<code>${escapeHtml(src.slice(n, end).trim())}</code>`;
    i = end + (n - tick);
  }
  return out + text(src.slice(i));
}

interface ListItem {
  text: string[];
  /** Nested lists, rendered. */
  nested: string;
}

interface OpenList {
  tag: "ul" | "ol";
  start: number;
  indent: number;
  items: ListItem[];
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM_RE = /^(\s*)([-*+]|(\d{1,9})[.)])\s+(.*)$/;

export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const lists: OpenList[] = [];

  const renderList = (l: OpenList) =>
    `<${l.tag}${l.tag === "ol" && l.start !== 1 ? ` start="${l.start}"` : ""}>${l.items.map((it) => `<li>${inline(it.text.join(" "))}${it.nested}</li>`).join("")}</${l.tag}>`;
  const closeList = () => {
    const l = lists.pop()!;
    const parent = lists.at(-1);
    if (parent?.items.length) parent.items.at(-1)!.nested += renderList(l);
    else out.push(renderList(l));
  };
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  const flushAll = () => {
    flush();
    while (lists.length) closeList();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE_RE.exec(line);
    if (fence) {
      flushAll();
      const body: string[] = [];
      const close = new RegExp(`^ {0,3}${fence[1][0] === "`" ? "`" : "~"}{${fence[1].length},}\\s*$`);
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i]);
      out.push(`<pre><code${fence[2] ? ` class="language-${escapeHtml(fence[2])}"` : ""}>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushAll();
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
      continue;
    }
    const item = ITEM_RE.exec(line);
    if (item) {
      flush();
      const indent = item[1].length;
      const tag = item[3] === undefined ? "ul" : "ol";
      while (lists.length && indent < lists.at(-1)!.indent) closeList();
      if (lists.length && indent === lists.at(-1)!.indent && lists.at(-1)!.tag !== tag) closeList();
      if (!lists.length || indent > lists.at(-1)!.indent) lists.push({ tag, start: Number(item[3] ?? 1), indent, items: [] });
      lists.at(-1)!.items.push({ text: [item[4]], nested: "" });
      continue;
    }
    if (lists.length && /^\s/.test(line) && !para.length) {
      lists.at(-1)!.items.at(-1)?.text.push(line.trim());
      continue;
    }
    if (lists.length) flushAll();
    para.push(line.trim());
  }
  flushAll();
  return out.join("\n");
}

export interface Readme {
  title: string;
  sections: { heading: string; html: string }[];
}

/** README.md split on `##` headings, the `#` title apart. Text before the first `##` is a section with an empty heading. */
export function splitReadme(md: string): { title: string; sections: { heading: string; markdown: string }[] } {
  let title = "";
  const parts: { heading: string; lines: string[] }[] = [{ heading: "", lines: [] }];
  let fenced = false;
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    if (FENCE_RE.test(line)) fenced = !fenced;
    const h = fenced ? null : /^(#{1,2})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h?.[1] === "#" && !title && parts.length === 1 && !parts[0].lines.some((l) => l.trim())) title = h[2];
    else if (h?.[1] === "##") parts.push({ heading: h[2], lines: [] });
    else parts.at(-1)!.lines.push(line);
  }
  return {
    title,
    sections: parts.filter((p) => p.heading || p.lines.some((l) => l.trim())).map((p) => ({ heading: p.heading, markdown: p.lines.join("\n") })),
  };
}

/** README.md split on `##` headings, each section rendered by `renderMarkdown`. */
export function readmeSections(md: string): Readme {
  const { title, sections } = splitReadme(md);
  return { title, sections: sections.map((s) => ({ heading: s.heading, html: renderMarkdown(s.markdown) })) };
}

/** The first sentence of a Markdown section, as plain text. */
export function firstSentence(md: string): string {
  const plain = md
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find((p) => p && !p.startsWith("#") && !p.startsWith("```"));
  if (!plain) return "";
  const flat = plain
    .replace(/\s+/g, " ")
    .replace(LINK_RE, "$1")
    .replace(/[*_`]/g, "");
  return /^(.+?[.!?])(\s|$)/.exec(flat)?.[1] ?? flat;
}
