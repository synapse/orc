import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TYPE_LABEL, KIND } from '../src/renderer/components/workflow-model.ts';
import { FLOW_NODE_TYPES } from '../src/renderer/utils/library-nodes.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';

const nodeFields = fs.readFileSync(new URL('../src/renderer/components/NodeFields.tsx', import.meta.url), 'utf8');

test('serial node is wired into renderer maps and the node library', () => {
  assert.equal(TYPE_LABEL.serial, 'Serial');
  assert.equal(KIND.serial, 'route');
  assert.ok(FLOW_NODE_TYPES.includes('serial'));
  assert.ok(BUILTIN_LIBRARY.some((e) => e.type === 'serial'));
});

test('NodeFields shows a Serial alert', () => {
  assert.match(nodeFields, /draft\.type === 'serial'/);
  assert.match(nodeFields, /run one after another/);
});
