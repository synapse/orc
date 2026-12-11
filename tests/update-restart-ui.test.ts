import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the title bar shows Restart to update before running workflows', () => {
  const header = read('../src/renderer/components/AppHeader.tsx');
  const button = read('../src/renderer/components/UpdateButton.tsx');
  assert.match(header, /<UpdateButton\s*\/>/);
  assert.ok(header.indexOf('<UpdateButton') < header.indexOf('<RunningWorkflows'));
  assert.match(button, /state\.status !== 'ready'/);
  assert.match(button, /Restart to update/);
  assert.match(button, /action\('install'\)/);
});

test('the header button disappears when no update is ready', () => {
  const button = read('../src/renderer/components/UpdateButton.tsx');
  assert.match(button, /return null/);
  assert.match(button, /status === 'installing'/);
});

test('the header Restart to update button is the same size as the Running workflows trigger', () => {
  const button = read('../src/renderer/components/UpdateButton.tsx');
  const running = read('../src/renderer/components/RunningWorkflows.tsx');
  assert.match(running, /data-testid="running-workflows-trigger"/);
  assert.match(running, /size="xs"/, 'the running workflows trigger is size xs');
  assert.match(button, /size="xs"/, 'update button matches the trigger size');
  assert.doesNotMatch(button, /h-8/, 'no height override left from the old sm size');
});

test('the update notice is a standard toast dismissed by its close button, with no Dismiss button', () => {
  const updates = read('../src/renderer/components/Updates.tsx');
  assert.match(updates, /import \{ toast \} from 'sonner'/, 'rides the app-wide Sonner toasts');
  assert.match(updates, /closeButton: true/, 'shows the standard toast close button');
  assert.match(updates, /onDismiss:.*void action\('dismiss'\)/, 'closing the toast also dismisses in the main process');
  assert.doesNotMatch(updates, />Dismiss<\/Button>/, 'no labelled Dismiss button');
});
