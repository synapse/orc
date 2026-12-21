import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, withoutFlags } from '../src/renderer/utils/workflow-history.ts';

test('undo returns the state pushed before the edit', () => {
  const history = createHistory<number>();
  history.push(1);
  assert.equal(history.undo(2), 1);
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), true);
});

test('undo with an empty history is a no-op', () => {
  const history = createHistory<number>();
  assert.equal(history.undo(1), undefined);
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);
});

test('redo returns the state that was undone', () => {
  const history = createHistory<number>();
  history.push(1);
  history.push(2);
  assert.equal(history.undo(3), 2);
  assert.equal(history.redo(2), 3, 'redo re-applies the edit: canvas 2 → 3');
  assert.equal(history.canRedo(), false);
});

test('redo with an empty future is a no-op', () => {
  const history = createHistory<number>();
  history.push(1);
  assert.equal(history.redo(0), undefined);
  assert.equal(history.canRedo(), false);
});

test('a new edit clears the redo stack', () => {
  const history = createHistory<number>();
  history.push(1);
  history.undo(2);
  assert.equal(history.canRedo(), true);
  history.push(3);
  assert.equal(history.canRedo(), false);
  assert.equal(history.undo(4), 3);
});

test('pushing the same state twice collapses into one undo step', () => {
  const history = createHistory<number>();
  history.push(1);
  history.push(1);
  assert.equal(history.undo(2), 1);
  assert.equal(history.canUndo(), false, 'the duplicate never becomes its own step');
});

test('distinct states each keep their own undo step', () => {
  const history = createHistory<number>();
  history.push(1);
  history.push(2);
  history.push(3);
  assert.equal(history.undo(4), 3);
  assert.equal(history.undo(2), 2);
  assert.equal(history.undo(1), 1);
  assert.equal(history.canUndo(), false);
});

test('the oldest entries are dropped past the cap', () => {
  const history = createHistory<number>(2);
  history.push(1);
  history.push(2);
  history.push(3);
  assert.equal(history.undo(4), 3);
  assert.equal(history.undo(2), 2);
  assert.equal(history.undo(1), undefined, 'the dropped state is not recoverable');
});

test('reset clears both stacks', () => {
  const history = createHistory<number>();
  history.push(1);
  history.push(2);
  history.undo(3);
  history.reset();
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);
  assert.equal(history.undo(4), undefined);
});

test('a named key inside the window coalesces into one step keeping the oldest snapshot', () => {
  let time = 0;
  const history = createHistory<number>(50, () => time, 400);
  history.push(1, 'position');
  time = 100;
  history.push(2, 'position');
  time = 200;
  history.push(3, 'position');
  assert.equal(history.undo(4), 1, 'undo returns the state before the whole gesture');
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), true);
});

test('different keys do not coalesce', () => {
  let time = 0;
  const history = createHistory<number>(50, () => time, 400);
  history.push(1, 'structure');
  time = 100;
  history.push(2, 'position');
  assert.equal(history.undo(3), 2);
  assert.equal(history.undo(2), 1);
  assert.equal(history.canUndo(), false);
});

test('a stale window does not coalesce', () => {
  let time = 0;
  const history = createHistory<number>(50, () => time, 400);
  history.push(1, 'structure');
  time = 500; // past the 400 ms window
  history.push(2, 'structure');
  assert.equal(history.undo(3), 2);
  assert.equal(history.undo(2), 1);
  assert.equal(history.canUndo(), false);
});

test('keyless pushes never coalesce, so each is its own step', () => {
  let time = 0;
  const history = createHistory<number>(50, () => time, 400);
  history.push(1);
  time = 100;
  history.push(2);
  time = 200;
  history.push(3);
  assert.equal(history.undo(4), 3);
  assert.equal(history.undo(2), 2);
  assert.equal(history.undo(1), 1);
  assert.equal(history.canUndo(), false);
});

test('the coalescing window is anchored, so a chain further apart stays separate', () => {
  let time = 0;
  const history = createHistory<number>(50, () => time, 400);
  for (let i = 0; i < 6; i++) {
    history.push(i, 'structure');
    time += 300;
  }
  // Steps anchor at 0, 600 and 1200 ms: the 300/900/1500 pushes coalesce into them.
  assert.equal(history.undo(10), 4);
  assert.equal(history.undo(4), 2);
  assert.equal(history.undo(2), 0);
  assert.equal(history.canUndo(), false);
});

test('redo re-enters the past keyless, so an edit right after redo is its own step', () => {
  let time = 0;
  const history = createHistory<number>(50, () => time, 400);
  history.push(1, 'position'); // first drag: pre-drag state 1
  time = 50;
  assert.equal(history.undo(2), 1); // undo the drag; state 2 goes to the future
  time = 100;
  assert.equal(history.redo(1), 2); // redo re-applies 2; state 1 re-enters the past keyless
  time = 180;
  history.push(3, 'position'); // a second drag starting from the re-applied state 2
  assert.equal(history.undo(4), 3, 'undo returns the pre-second-drag state, not the first drag\'s pre-state');
  assert.equal(history.undo(3), 1, 'the next undo returns the pre-redo state');
  assert.equal(history.canUndo(), false);
});

test('withoutFlags makes the restore-append shape compare equal to the pre-restore capture', () => {
  const history = createHistory<{ nodes: { id: string; selected?: boolean; dragging?: boolean }[] }>();
  history.push({ nodes: [withoutFlags({ id: 'a', selected: true, dragging: true }, ['selected', 'dragging'])] });
  // The shape restoreCanvas used to append: canonicalized the same way, it must not duplicate the step.
  history.push({ nodes: [withoutFlags({ id: 'a', selected: false, dragging: false }, ['selected', 'dragging'])] });
  assert.equal(history.canUndo(), true, 'the identical canvas is not recorded twice');
  assert.deepEqual(history.undo({ nodes: [{ id: 'a' }] })?.nodes, [{ id: 'a' }]);
});

test('snapshots that differ only in key order are not separate steps', () => {
  const history = createHistory<{ a: number; b: number }>();
  history.push({ a: 1, b: 2 });
  history.push({ b: 2, a: 1 }); // logically identical: must not create a second step
  assert.equal(history.canUndo(), true);
  assert.deepEqual(history.undo({ a: 1, b: 3 }), { a: 1, b: 2 }, 'the identical push added no extra step');
  assert.equal(history.canUndo(), false);
  history.push({ b: 3, a: 1 });
  assert.deepEqual(history.undo({ b: 4, a: 1 }), { a: 1, b: 3 }, 'a genuinely changed state is recorded');
});