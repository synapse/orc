import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  IOS_SMOKE_APPROVAL_WORKFLOW_ID,
  IOS_SMOKE_ECHO_WORKFLOW_ID,
  IOS_SMOKE_FLOW_RUNS,
  IOS_SMOKE_FLOW_SETTINGS,
  IOS_SMOKE_PROJECT_ID,
  IOS_SMOKE_PROJECT_NAME,
  buildIosSmokeProject,
} from '../e2e/ios-companion.e2e.ts';
import { validate } from '../src/core/graph.ts';

const root = path.join(import.meta.dirname, '..');
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

test('iOS smoke fixtures form valid phone-drivable workflows in the desktop schema', () => {
  const cwd = path.join(root, 'smoke-fixtures', 'ios-companion');
  const project = buildIosSmokeProject(cwd);
  assert.equal(project.id, IOS_SMOKE_PROJECT_ID);
  assert.equal(project.name, IOS_SMOKE_PROJECT_NAME);
  assert.equal(project.cwd, cwd);
  assert.deepEqual(project.workflows.map((workflow) => workflow.id), [IOS_SMOKE_ECHO_WORKFLOW_ID, IOS_SMOKE_APPROVAL_WORKFLOW_ID]);

  for (const workflow of project.workflows) {
    assert.equal(workflow.cwd, cwd, 'project workflows share the project folder');
    const result = validate(workflow);
    assert.deepEqual(result.issues.filter((issue) => issue.severity === 'error'), [], `${workflow.id} validates`);
  }

  const echo = project.workflows[0];
  const echoStart = echo.nodes.find((node) => node.id === 'start');
  const echoText = (echoStart?.config as { text?: string } | undefined)?.text ?? '';
  assert.match(echoText, /\{\{ask:Task\}\}/);
  assert.match(echoText, /\{\{chooseOne\[env\]:Environment\|staging=Staging,prod=Production\}\}/);
  assert.match(echoText, /\{\{chooseMany\[checks\]:Checks\|unit=Unit tests,e2e=End-to-end\}\}/);
  assert.match(echoText, /\{\{fileRead:Spec\}\}/);
  assert.match(echoText, /\{\{filePath:Notes\}\}/);
  const echoNode = echo.nodes.find((node) => node.id === 'echo');
  const echoConfig = echoNode?.config as { args?: string[] } | undefined;
  assert.ok(echoConfig?.args?.includes('{{start}}'), 'echo node runs the rendered start text');

  const approval = project.workflows[1];
  const signoff = approval.nodes.find((node) => node.id === 'signoff');
  assert.equal(signoff?.type, 'approval');
  const form = (signoff?.config as { form?: { fields: { key: string; type: string; required?: boolean; showWhen?: unknown }[] } } | undefined)?.form;
  assert.ok(form, 'approval node carries the phone form');
  assert.deepEqual(form.fields.map((field) => field.key), ['channel', 'checks', 'notify', 'topic', 'hint']);
  assert.equal(form.fields[0].type, 'enum');
  assert.equal(form.fields[0].required, true);
  assert.deepEqual(form.fields[3].showWhen, { key: 'notify', equals: true });
  assert.ok(approval.edges.some((edge) => edge.source === 'signoff' && edge.sourceHandle === 'approve' && edge.target === 'publish'));
  assert.ok(approval.edges.some((edge) => edge.source === 'signoff' && edge.sourceHandle === 'reject' && edge.target === 'end'));
});

test('the iOS scenario is opt-in after the desktop companion smoke and never blocks the main event loop', () => {
  const smoke = read('src/main/smoke.ts');
  assert.match(smoke, /runIosCompanion/);
  assert.match(smoke, /await runCompanion\(env\);\s*\n\s*if \(process\.env\.ORC_IOS_SMOKE === '1'\) await runIosCompanion\(env\);/);
  assert.match(read('e2e/index.ts'), /export \{ runIosCompanion \} from '\.\/ios-companion\.e2e\.ts'/);

  const scenario = read('e2e/ios-companion.e2e.ts');
  assert.match(scenario, /spawn\(maestro/);
  assert.doesNotMatch(scenario, /spawnSync\s*\(/, 'Maestro must run asynchronously so the in-process companion server can answer the phone');
  assert.match(scenario, /window\.orc\.saveProject/);
  assert.match(scenario, /window\.orc\.listCompanionDevices/);
  assert.match(scenario, /window\.orc\.listRuns/);
  assert.match(scenario, /window\.orc\.getRun/);
  assert.match(scenario, /ORC_PAIR_LINK/);
  assert.match(scenario, /ORC_HOST_PORT/);
  assert.match(scenario, /ORC_IOS_SIM_UDID/);
  assert.match(scenario, /MAESTRO_BIN/);
});

test('smoke:ios builds the pairing test seam, resets the simulator and runs the tandem flows', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['smoke:ios'], 'node scripts/ios-smoke.mjs');
  const runner = read('scripts/ios-smoke.mjs');
  assert.match(runner, /EXPO_PUBLIC_E2E_PAIRING: '1'/);
  assert.doesNotMatch(runner, /CODE_SIGNING_ALLOWED=NO/, 'ad-hoc simulator signing is required for SecureStore/Keychain');
  assert.match(runner, /needsPrebuild = !fs\.existsSync\(projectFile\) \|\| recordedHash !== appJsonHash/);
  assert.match(runner, /\.orc-app-json-sha256/, 'app.json changes must trigger a fresh prebuild');
  assert.match(runner, /restored \$\{path\.relative\(root, file\)\} after Expo prebuild/);
  assert.match(runner, /simctl', 'keychain', udid, 'reset'/);
  assert.match(runner, /argValue\('--udid'\)/);
  assert.match(runner, /ORC_IOS_SMOKE: '1'/);
  assert.match(runner, /ORC_IOS_SIM_UDID: simulator\.udid/);
  assert.match(runner, /MAESTRO_BIN: maestro/);
  assert.match(runner, /delete smokeEnv\.ELECTRON_RUN_AS_NODE/);

  for (const flow of [IOS_SMOKE_FLOW_RUNS, IOS_SMOKE_FLOW_SETTINGS]) {
    const flowPath = path.join('mobile', 'e2e', flow);
    assert.ok(existsSync(path.join(root, flowPath)), `${flowPath} exists`);
    const source = read(flowPath);
    assert.match(source, /^appId: dev\.orc\.companion$/m);
  }
  assert.match(read(path.join('mobile', 'e2e', IOS_SMOKE_FLOW_RUNS)), /\$\{ORC_PAIR_LINK\}/);
  assert.match(read(path.join('mobile', 'e2e', IOS_SMOKE_FLOW_RUNS)), /Pair with Orc/);
  assert.match(read(path.join('mobile', 'e2e', IOS_SMOKE_FLOW_SETTINGS)), /ORC_HOST_PORT/);
  assert.match(read(path.join('mobile', 'e2e', IOS_SMOKE_FLOW_RUNS)), /ios-smoke-echo/);
  assert.match(read(path.join('mobile', 'e2e', IOS_SMOKE_FLOW_RUNS)), /ios-smoke-approval/);

  const qr = read('mobile/src/lib/qr.ts');
  assert.match(qr, /E2E_PAIRING_ENABLED = process\.env\.EXPO_PUBLIC_E2E_PAIRING === '1'/);
  assert.match(qr, /const match = \/\^orc:\\\/\\\/pair\\\?\(\.\+\)\$\/i/);
  assert.match(read('e2e/ios-companion.e2e.ts'), /`orc:\/\/pair\?payload=\$\{encodeURIComponent\(JSON\.stringify\(payload\)\)\}`/);
  assert.equal(JSON.parse(read('mobile/app.json')).expo.scheme, 'orc');
  const pair = read('mobile/app/pair.tsx');
  assert.match(pair, /if \(!E2E_PAIRING_ENABLED\) return/);
  assert.match(pair, /handleScannedRef\.current\(payload\)/);
});
