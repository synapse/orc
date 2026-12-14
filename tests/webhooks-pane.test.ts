import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const pane = read('../src/renderer/components/automations/AutomationsPane.tsx');
const section = read('../src/renderer/components/automations/WebhooksSection.tsx');
const icons = read('../src/renderer/components/Icon.tsx');

test('the automations pane owns one webhook store and hands it to the section', () => {
  assert.match(pane, /useWebhooks\(\)/, 'pane reads the webhook store once');
  assert.match(
    pane,
    /<WebhooksSection[\s\S]*?port=\{port\}[\s\S]*?webhooks=\{webhooks\}[\s\S]*?save=\{saveWebhook\}[\s\S]*?remove=\{removeWebhook\}/,
    'port, list, and write actions are wired into the section',
  );
});

test('the empty state only replaces the pane body when there are no webhooks either', () => {
  assert.match(pane, /\{!loading && !filtered\.length && !webhooks\.length \?/, 'gate accounts for webhooks');
});

test('the empty state still offers webhook creation — the first webhook is reachable from a fresh install', () => {
  const emptyBranch = pane.match(/\{!loading && !filtered\.length && !webhooks\.length \?[\s\S]*?<\/div>/);
  assert.ok(emptyBranch, 'empty branch not found');
  assert.match(
    emptyBranch[0],
    /<WebhooksSection/,
    'the empty state renders the webhooks section — its own empty state carries the New webhook button',
  );
});

test('webhook rows show the loopback URL and a masked token with reveal and copy', () => {
  assert.match(section, /data-testid="webhook-row"/, 'rows are testable');
  assert.match(section, /data-testid="webhook-url"/, 'the URL is exposed');
  assert.match(section, /webhookUrl\(port, trigger\.id\)/, 'URL is built from the bound port');
  assert.match(section, /maskToken\(trigger\.token\)/, 'the token is masked by default');
  assert.match(section, /aria-label=\{showToken \? 'Hide token' : 'Show token'\}/, 'reveal toggle');
  assert.match(section, /navigator\.clipboard\.writeText/, 'URL and token copy to the clipboard');
});

test('the active toggle saves the inverted flag and delete goes through the confirm dialog', () => {
  assert.match(section, /active: !trigger\.active/, 'toggle inverts the active flag');
  assert.match(section, /destructive: true/, 'delete confirms as destructive');
});

test('the dialog picks a workflow and offers token rotation when editing', () => {
  assert.match(section, /<AppSelect/, 'workflow picker');
  assert.match(section, /id="rotate-webhook-token"/, 'rotation checkbox');
  assert.match(
    section,
    /\{ id: trigger\.id, workflowId: choice\.workflowId, projectId: choice\.projectId, active: trigger\.active, rotateToken \}/,
    'rotation reaches the edit save draft',
  );
});

test('the show/hide glyph exists in the shared icon registry', () => {
  assert.match(icons, /'eye-off': EyeOff/, 'Icon renders eye-off');
});
