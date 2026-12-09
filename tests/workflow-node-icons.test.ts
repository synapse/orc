import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { workflowNodeIcons } from '../src/renderer/utils/workflow-node-icons.ts';
import type { Workflow } from '../src/core/schema.ts';

const node = (id: string, name: string, icon?: string, color?: string) => ({ id, type: 'agent' as const, name, description: '', position: { x: 0, y: 0 }, ui: icon || color ? { icon, color } : undefined, config: {} });

test('workflowNodeIcons maps nodes in order with their name and icon', () => {
  const workflow = { nodes: [node('a', 'Researcher', 'flask-conical'), node('b', 'Writer', 'wrench')] } as unknown as Workflow;
  assert.deepEqual(workflowNodeIcons(workflow), [
    { id: 'a', name: 'Researcher', icon: 'flask-conical', color: undefined },
    { id: 'b', name: 'Writer', icon: 'wrench', color: undefined },
  ]);
});

test('workflowNodeIcons falls back to the bot icon when a node carries no icon', () => {
  const workflow = { nodes: [node('a', 'Researcher')] } as unknown as Workflow;
  assert.deepEqual(workflowNodeIcons(workflow), [{ id: 'a', name: 'Researcher', icon: 'bot', color: undefined }]);
});

test('workflowNodeIcons keeps the node color', () => {
  const workflow = { nodes: [node('a', 'Researcher', 'flask-conical', 'teal')] } as unknown as Workflow;
  assert.deepEqual(workflowNodeIcons(workflow), [{ id: 'a', name: 'Researcher', icon: 'flask-conical', color: 'teal' }]);
});

test('workflowNodeIcons returns an empty list for a workflow with no nodes', () => {
  const workflow = { nodes: [] } as unknown as Workflow;
  assert.deepEqual(workflowNodeIcons(workflow), []);
});

test('workflow node icon row connects icons behind a line, adds bottom padding, and uses a default cursor', () => {
  const source = readFileSync(new URL('../src/renderer/components/WorkflowLibrary.tsx', import.meta.url), 'utf8');
  assert.match(source, /data-testid="node-icon-line"/, 'a single line runs behind the chips so they read as connected');
  assert.match(source, /relative size-6/, 'chips must stay positioned so the connecting line paints behind them');
  assert.match(source, /workflow-node-icons[^"]*py-2\.5/);
  assert.doesNotMatch(source, /cursor-help/);
});

test('workflow node icon row scrolls horizontally with its native scrollbar hidden', () => {
  const source = readFileSync(new URL('../src/renderer/components/WorkflowLibrary.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/renderer/components/WorkflowLibrary.css', import.meta.url), 'utf8');
  assert.match(source, /node-icon-row[^"]*overflow-x-auto/, 'the row must actually scroll so every chip is reachable by pointer');
  assert.match(css, /\.node-icon-row \{ scrollbar-width: none;/, 'the fade is the overflow affordance, so the scrollbar stays hidden');
  assert.match(css, /\.node-icon-row::-webkit-scrollbar \{ display: none;/);
});
