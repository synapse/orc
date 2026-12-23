import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPaneText, renderMarkdown } from '../src/renderer/markdown.ts';

test('renderMarkdown renders ordinary markdown', () => {
  const html = renderMarkdown('# Plan\n\n- one\n- two\n\n**bold** and `code`');
  assert.match(html, /<h1>Plan<\/h1>/);
  assert.match(html, /<li>one<\/li>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<code>code<\/code>/);
});

test('renderMarkdown escapes raw HTML instead of injecting it', () => {
  assert.doesNotMatch(renderMarkdown('<img src=x onerror=alert(1)>'), /<img/);
  assert.doesNotMatch(renderMarkdown('<script>alert(1)</script>'), /<script/);
  assert.match(renderMarkdown('<img src=x onerror=alert(1)>'), /&lt;img/);
  assert.match(renderMarkdown('inline <em onmouseover="x">bold</em>'), /&lt;em/);
});

test('renderMarkdown blocks javascript: and data: links and images', () => {
  const link = renderMarkdown('[click](javascript:alert(1))');
  assert.doesNotMatch(link, /javascript:/);
  assert.match(link, /click/, 'the label still shows');
  assert.doesNotMatch(renderMarkdown('[click](data:text/html,<script>alert(1)</script>)'), /data:/);
  assert.doesNotMatch(renderMarkdown('![cat](javascript:alert(1))'), /javascript:/);
  assert.doesNotMatch(renderMarkdown('[x](//evil.com/phish)'), /\/\/evil/);
});

test('renderMarkdown keeps safe links and images', () => {
  assert.match(renderMarkdown('[site](https://example.com/path?a=b)'), /<a href="https:\/\/example\.com\/path\?a=b">site<\/a>/);
  assert.match(renderMarkdown('[anchor](#section)'), /<a href="#section">/);
  assert.match(renderMarkdown('![cat](./cat.png)'), /<img src="\.\/cat\.png"/);
});

test('renderMarkdown cannot break out of the href attribute with a quoted URL', () => {
  const html = renderMarkdown('[a](https://example.com/?x="onclick=evil()")');
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length > 0 && hrefs.every((href) => href.startsWith('https://example.com/')));
  assert.doesNotMatch(html, /href="[^"]*"[^>]*onclick=/i);
});

test('renderMarkdown never injects raw markup through an unsafe image URL', () => {
  const script = renderMarkdown('![<script>alert(1)</script>](data:image/png;base64,iVBORw0KGgo=)');
  assert.doesNotMatch(script, /<script/);
  assert.match(script, /&lt;script&gt;/, 'the alt text is kept as inert text');
  const broken = renderMarkdown('![<img src=x onerror=alert(1)>](data:image/png;base64,iVBORw0KGgo=)');
  assert.doesNotMatch(broken, /<img/, 'the unsafe image is not rendered at all');
  assert.match(broken, /&lt;img/, 'the alt is inert text');
  assert.doesNotMatch(renderMarkdown('![](data:text/plain,x)'), /<img/);
  // The link path stays consistent: raw markup in the label is kept as text even when the URL is unsafe.
  assert.doesNotMatch(renderMarkdown('[<script>alert(1)</script>](data:text/plain,x)'), /<script/);
});

test('renderMarkdown keeps the alt text as inert plain text', () => {
  const html = renderMarkdown('![**bold**](./cat.png)');
  const img = html.match(/<img[^>]*>/)?.[0];
  assert.ok(img && img.includes('src="./cat.png"'), 'the image renders');
  assert.ok(img.includes('alt="bold"'), 'a markup-bearing alt is rendered as plain text');
});

test('link-only image rendering does not make automatic image requests', () => {
  const html = renderMarkdown('![Release screenshot](https://example.com/shot.png)', { images: 'link' });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<a href="https:\/\/example\.com\/shot\.png">Release screenshot<\/a>/);
  const unsafe = renderMarkdown('![Unsafe](javascript:x)', { images: 'link' });
  assert.doesNotMatch(unsafe, /javascript:|<img|<a/);
  assert.match(unsafe, />Unsafe</);
});

test('planPaneText shows the message framing until the user edits the response', () => {
  assert.equal(planPaneText('the plan', 'the plan', 'Review this plan: the plan'), 'Review this plan: the plan', 'the framing shows before any edit');
  assert.equal(planPaneText('edited plan', 'the plan', 'Review this plan: the plan'), 'edited plan', 'the edited text shows once the user changes it');
  assert.equal(planPaneText('the plan', 'the plan', 'the plan'), 'the plan', 'no framing when the message is the same text');
  assert.equal(planPaneText('edited plan', 'the plan', ''), 'edited plan', 'an empty message yields the current text');
});
