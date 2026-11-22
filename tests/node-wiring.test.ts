import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loopModesInto, portsInto, wiredPortsFrom, type Wire } from '../src/renderer/components/node-wiring.ts';

const wire = (source: string, target: string, targetPort?: string, loop = false): Wire => ({ source, target, targetPort, loop });

test('loop modes are the labels of loop wires into the node, once each', () => {
  const wires = [
    wire('review', 'planner', 'plan', true),
    wire('review', 'planner', 'plan', true),
    wire('review', 'planner', 'diff', true),
    wire('setup', 'planner', 'brief'),
    wire('review', 'other', 'diff', true),
  ];
  assert.deepEqual(loopModesInto(wires, 'planner'), ['plan', 'diff']);
});

test('an unlabelled loop wire offers no mode name', () => {
  assert.deepEqual(loopModesInto([wire('review', 'planner', undefined, true)], 'planner'), []);
});

test('wired ports are the labels of wires leaving the node, once each', () => {
  const wires = [
    wire('planner', 'review', 'plan'),
    wire('planner', 'review', 'plan'),
    wire('planner', 'review', 'diff', true),
    wire('planner', 'end'),
    wire('other', 'review', 'plan'),
  ];
  assert.deepEqual(wiredPortsFrom(wires, 'planner'), ['plan', 'diff']);
});

test('ports wired into a node name their source once, and unlabelled wires are not ports', () => {
  const wires = [
    wire('planner', 'review', 'plan'),
    wire('planner', 'review', 'plan'),
    wire('diff', 'review', 'diff'),
    wire('setup', 'review'),
    wire('planner', 'end', 'plan'),
  ];
  assert.deepEqual(portsInto([wire('diff', 'review', 'revise', true)], 'review'), [], 'loop labels select modes, not named inputs');
  assert.deepEqual(portsInto(wires, 'review'), [
    { port: 'plan', sources: ['planner'] },
    { port: 'diff', sources: ['diff'] },
  ]);
  assert.deepEqual(portsInto(wires, 'worker'), [], 'a node no wire labels has no named inputs');
});
