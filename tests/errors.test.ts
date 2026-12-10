import test from 'node:test';
import assert from 'node:assert/strict';
import { errorMessage } from '../src/renderer/utils/errors.ts';

test('errorMessage strips the Electron RPC envelope and keeps the cause', () => {
  assert.equal(
    errorMessage(new Error(`Error invoking remote method 'run:start': Error: "Spec": {{fileRead}} cannot find "/tmp/x.md"`)),
    '"Spec": {{fileRead}} cannot find "/tmp/x.md"',
  );
  assert.equal(errorMessage(new Error("Error invoking remote method 'dialog:file': boom")), 'boom');
});

test('errorMessage leaves non-envelope errors and non-Error throws as displayable text', () => {
  assert.equal(errorMessage(new Error('a plain renderer-side error')), 'a plain renderer-side error');
  assert.equal(errorMessage('a string throw'), 'a string throw');
});