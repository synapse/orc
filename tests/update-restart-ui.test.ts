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

test('the update toast buttons sit on their own row instead of crushing the toast text', () => {
  const updates = read('../src/renderer/components/Updates.tsx');
  // Sonner renders a JSX action bare in its single flex row (icon, content, action); the content is
  // flex:1 with min-width:0, so two nowrap buttons beside it squeeze the title/description to a few
  // px per line. The toast row must wrap and the button row must take the full width underneath.
  assert.equal((updates.match(/classNames: \{ toast: 'flex-wrap' \}/g) ?? []).length, 2, 'ready and error toasts wrap');
  assert.equal((updates.match(/flex basis-full flex-wrap gap-2/g) ?? []).length, 2, 'both button rows take a full-width row');
});

test('the update notice is a standard toast dismissed by its close button, with no Dismiss button', () => {
  const updates = read('../src/renderer/components/Updates.tsx');
  assert.match(updates, /import \{ toast \} from 'sonner'/, 'rides the app-wide Sonner toasts');
  assert.match(updates, /closeButton: true/, 'shows the standard toast close button');
  assert.match(updates, /onDismiss:.*void action\('dismiss'\)/, 'closing the toast also dismisses in the main process');
  assert.doesNotMatch(updates, />Dismiss<\/Button>/, 'no labelled Dismiss button');
});

test('the Check for updates button is a primary button, not outlined', () => {
  const updates = read('../src/renderer/components/Updates.tsx');
  assert.match(updates, /<Button size="sm" disabled=\{busy\} onClick=\{\(\) => void action\('check'\)\}>/, 'the check button uses the default (primary) variant');
  assert.doesNotMatch(updates, /variant="outline"[^>]*action\('check'\)/, 'no outline variant on the update check button');
});
