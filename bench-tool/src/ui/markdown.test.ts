import { describe, expect, test } from "bun:test";
import { firstSentence, readmeSections, renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  test("escapes HTML everywhere: text, code, headings, link labels", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n# <img src=x onerror=alert(1)>\n\n`<b>`\n\n```html\n</code><script>x</script>\n```\n\n[<i>x</i>](https://a.example/?q="1")');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<i>");
    expect(html).toContain("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
    expect(html).toContain("<code>&lt;b&gt;</code>");
    expect(html).toContain('<pre><code class="language-html">&lt;/code&gt;&lt;script&gt;x&lt;/script&gt;</code></pre>');
    expect(html).toContain('<a href="https://a.example/?q=&quot;1&quot;" rel="noopener noreferrer">&lt;i&gt;x&lt;/i&gt;</a>');
  });

  test("links only to http, https, and relative targets", () => {
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\tscript:alert(1)", " javascript:x", "data:text/html,x", "vbscript:x", "//evil.example/x", "\\\\evil"]) {
      const html = renderMarkdown(`[go](${bad})`);
      expect(html).not.toContain("<a");
      expect(html).not.toContain("href");
    }
    expect(renderMarkdown("[a](http://x.example)")).toContain('<a href="http://x.example" rel="noopener noreferrer">a</a>');
    expect(renderMarkdown("[a](../b/README.md#c)")).toContain('<a href="../b/README.md#c">a</a>');
  });

  test("renders headings, paragraphs, nested and ordered lists, bold and italic", () => {
    const html = renderMarkdown("## Traps\n\nOne\nparagraph with **bold** and *it* and _em_ and snake_case_name.\n\n1. **First:** x\n2. Second\n   continued\n   - nested\n3. Third\n\n- a\n- b");
    expect(html).toBe(
      [
        "<h2>Traps</h2>",
        "<p>One paragraph with <strong>bold</strong> and <em>it</em> and <em>em</em> and snake_case_name.</p>",
        "<ol><li><strong>First:</strong> x</li><li>Second continued<ul><li>nested</li></ul></li><li>Third</li></ol>",
        "<ul><li>a</li><li>b</li></ul>",
      ].join("\n"),
    );
  });
});

describe("readmeSections", () => {
  test("splits on ## outside code fences, with the # title apart", () => {
    const r = readmeSections("# bench-x\n\n**Area:** coding\n\n## What it measures\n\nTests a thing. More.\n\n```\n## not a heading\n```\n\n## Traps\n\n- one\n");
    expect(r.title).toBe("bench-x");
    expect(r.sections.map((s) => s.heading)).toEqual(["", "What it measures", "Traps"]);
    expect(r.sections[1].html).toContain("<pre><code>## not a heading</code></pre>");
    expect(r.sections[2].html).toBe("<ul><li>one</li></ul>");
  });

  test("firstSentence gives plain text up to the first full stop", () => {
    expect(firstSentence("\nTests an agent's **ability** to fix `csv` [bugs](x). The bugs are subtle.\n")).toBe("Tests an agent's ability to fix csv bugs.");
    expect(firstSentence("No stop here")).toBe("No stop here");
  });
});
