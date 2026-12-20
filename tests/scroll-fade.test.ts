import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeFadeEdges } from '../src/renderer/utils/scroll-fade.ts';

test('activeFadeEdges returns no edges when content fits', () => {
  assert.deepEqual(activeFadeEdges({ scrollSize: 100, clientSize: 100, offset: 0, edges: ['bottom'] }), []);
  assert.deepEqual(activeFadeEdges({ scrollSize: 90, clientSize: 100, offset: 0, edges: ['top', 'bottom'] }), []);
});

test('activeFadeEdges fades the bottom when content overflows', () => {
  const edges = activeFadeEdges({ scrollSize: 500, clientSize: 200, offset: 0, edges: ['bottom'] });
  assert.deepEqual(edges, ['bottom']);
});

test('activeFadeEdges fades top and bottom while mid-scroll', () => {
  const edges = activeFadeEdges({ scrollSize: 500, clientSize: 200, offset: 100, edges: ['top', 'bottom'] });
  assert.deepEqual(edges, ['top', 'bottom']);
});

test('activeFadeEdges hides the bottom fade when pinned to the end', () => {
  const edges = activeFadeEdges({ scrollSize: 500, clientSize: 200, offset: 300, edges: ['top', 'bottom'] });
  assert.deepEqual(edges, ['top']);
});

test('activeFadeEdges hides the top fade when pinned to the start', () => {
  const edges = activeFadeEdges({ scrollSize: 500, clientSize: 200, offset: 0, edges: ['top', 'bottom'] });
  assert.deepEqual(edges, ['bottom']);
});

test('activeFadeEdges honours a horizontal axis', () => {
  const right = activeFadeEdges({ scrollSize: 600, clientSize: 200, offset: 0, edges: ['right'] });
  assert.deepEqual(right, ['right']);
  const left = activeFadeEdges({ scrollSize: 600, clientSize: 200, offset: 400, edges: ['left', 'right'] });
  assert.deepEqual(left, ['left']);
  const mid = activeFadeEdges({ scrollSize: 600, clientSize: 200, offset: 100, edges: ['left', 'right'] });
  assert.deepEqual(mid, ['left', 'right']);
});

test('sidebar scroll areas wrap their ScrollArea in ScrollFade', () => {
  for (const file of [
    '../src/renderer/components/Library.tsx',
    '../src/renderer/components/ProjectLibrary.tsx',
    '../src/renderer/components/skills/SkillsLibrary.tsx',
    '../src/renderer/components/automations/AutomationsPane.tsx',
    '../src/renderer/components/WorkflowLibrary.tsx',
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /<ScrollFade edges=\{\[(?:'(?:top|bottom|right|left)',?\s*)+\]\}/, `${file} must wrap its ScrollArea in ScrollFade`);
  }
});

test('workflow card shows node icons with a right-edge fade and a name tooltip', () => {
  const source = readFileSync(new URL('../src/renderer/components/WorkflowLibrary.tsx', import.meta.url), 'utf8');
  assert.match(source, /data-testid="workflow-node-icons"/);
  assert.match(source, /edges=\{\['right'\]\}/);
  assert.match(source, /<TooltipTrigger render=\{<span/);
  assert.match(source, /<TooltipContent/);
  assert.match(source, /workflowNodeIcons\(template\)/);
});

test('nodes and skills libraries pin the section title outside the scroll area', () => {
  for (const file of ['../src/renderer/components/Library.tsx', '../src/renderer/components/skills/SkillsLibrary.tsx']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, /<ScrollFade edges=\{\['top', 'bottom'\]\}/, `${file} must fade top and bottom`);
    const titleStart = source.indexOf('library-section-title');
    const scrollAreaStart = source.indexOf('data-testid="library-scroll"');
    assert.ok(scrollAreaStart > 0 && titleStart < scrollAreaStart, `${file} title must render outside the scroll area`);
  }
});

test('workflow picker dialog fades its list toward the dialog background, not the sidebar token', () => {
  const dialog = readFileSync(new URL('../src/renderer/components/WorkflowPickerDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /fadeFrom="var\(--background\)"/, 'the modal host owns a --background surface; the fade must match it');
});
