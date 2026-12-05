import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const nodeFields = read('../src/renderer/components/NodeFields.tsx');
const nodeInspector = read('../src/renderer/components/NodeInspector.tsx');
const nodeInspectorPanel = read('../src/renderer/components/NodeInspectorPanel.tsx');
const workspaceSurface = read('../src/renderer/components/WorkspaceSurface.tsx');
const nodeEditor = read('../src/renderer/components/NodeEditor.tsx');

test('inspector tab state lives in WorkspaceSurface and is passed down', () => {
  // The sidebar remounts per node (key=`${doc.meta?.id}-${selectedNode.id}`), so
  // the tab must live above that remount to survive node switches.
  assert.match(workspaceSurface, /useState<SettingsTab \| null>\(null\)/);
  assert.match(workspaceSurface, /tab=\{inspectorTab \?\? undefined\}[\s\S]*?onTabChange=\{setInspectorTab\}/);
  assert.match(nodeInspectorPanel, /tab=\{tab\}[\s\S]*?onTabChange=\{onTabChange\}/);
  assert.match(nodeInspector, /tab=\{tab\}[\s\S]*?onTabChange=\{onTabChange\}/);
});

test('the controlled tab wins and falls back to the first tab when unavailable', () => {
  // A tab selected on one node must not survive a switch to a node that has no
  // such tab: the activeTab fallback (tabs.includes) decides with the controlled tab.
  assert.match(nodeFields, /const tab = controlledTab \?\? internalTab;/);
  assert.match(nodeFields, /const activeTab = tabs\.includes\(tab\) \? tab : 'configure';/);
});

test('tab switching never writes to the workflow document', () => {
  // onTabChange must route to setInspectorTab in WorkspaceSurface, never to update().
  assert.match(nodeFields, /onValueChange=\{\(value\) => \(onTabChange \?\? setInternalTab\)\(value as SettingsTab\)\}/);
  const tabsBlock = nodeFields.match(/<Tabs value=\{activeTab\}[\s\S]*?<\/TabsList>/);
  assert.ok(tabsBlock, 'Tabs block not found');
  assert.doesNotMatch(tabsBlock[0], /update\(/);
});

test('the library path keeps its internal tab state (no tab props forwarded)', () => {
  assert.doesNotMatch(nodeEditor, /onTabChange|tab=\{/);
  // NodeFields still exposes the internal fallback used by the library modal.
  assert.match(nodeFields, /useState<SettingsTab>\('configure'\)/);
  assert.match(nodeFields, /export type SettingsTab/);
});

test('the per-node remount key is unchanged', () => {
  assert.match(workspaceSurface, /key=\{`\$\{doc\.meta\?\.id\}-\$\{selectedNode\.id\}`\}/);
});

test('inspector tab resets when the inspector closes', () => {
  assert.match(workspaceSurface, /useEffect\(\(\) => \{\s*if \(!selectedNode\) setInspectorTab\(null\);/);
});

test('the inspector scrolls its tab body, keeping the tab strip fixed', () => {
  // NodeInspector delegates scrolling to NodeFields via bodyScroll: the tab strip stays
  // pinned while only the tabpanel scrolls. The smoke reset targets the inspector-body
  // testid (e2e/inspector.e2e.ts), which must stay on the ScrollArea inside NodeFields.
  assert.match(nodeInspector, /<NodeFields compact bodyScroll /);
  assert.doesNotMatch(nodeInspector, /ScrollArea/);
  assert.match(nodeFields, /<ScrollArea className="inspector-body min-h-0 flex-1" data-testid="inspector-body">/);
  assert.match(nodeFields, /bodyScroll && 'shrink-0 px-4 pt-3'/);
  assert.match(nodeFields, /cn\('flex flex-col', bodyScroll && 'min-h-0 flex-1'\)/);
});
