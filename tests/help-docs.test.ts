import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { marked } from 'marked';

/** The help dialog splits this file at `## ` headings and renders each body with marked. */
const source = fs.readFileSync(new URL('../src/renderer/help.md', import.meta.url), 'utf8');
const section = (title: string) => source.split(/^## /m).find((part) => part.startsWith(title));

test('the guide explains plain output versus a named port with a diagram and a worked example', () => {
  const part = section('Plain output or named port?');
  assert.ok(part, 'the section is discoverable in the table of contents');
  const html = marked.parse(part.slice(part.indexOf('\n')), { async: false });
  // A diagram has to stay a code block: the guide is Markdown, so nothing renders Mermaid.
  assert.match(html, /<pre><code>/, 'the flowchart renders as preformatted text');
  assert.match(html, /\{\{in\.plan\}\}/, 'the named reference appears in the rendered section');
  assert.match(part, /"outputPorts"/, 'the example shows the producer side');
  assert.match(part, /targetPort/, 'the example shows the wire label');
  assert.match(part, /V49/, 'the failure mode is named');
});
