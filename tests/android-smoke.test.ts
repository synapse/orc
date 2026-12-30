import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ANDROID_SMOKE_APPROVAL_WORKFLOW_ID,
  ANDROID_SMOKE_DEVICE_LABEL,
  ANDROID_SMOKE_ECHO_WORKFLOW_ID,
  ANDROID_SMOKE_PROJECT_ID,
  ANDROID_SMOKE_PROJECT_NAME,
  COMPANION_SMOKE_APPROVAL_WORKFLOW_ID,
  COMPANION_SMOKE_CANCEL_WORKFLOW_ID,
  COMPANION_SMOKE_ECHO_WORKFLOW_ID,
  buildAndroidSmokeProject,
} from '../e2e/mobile-companion.e2e.ts';
import { validate } from '../src/core/graph.ts';

const root = path.join(import.meta.dirname, '..');
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

test('Android smoke fixtures reuse the shared workflow testIDs with Android copy', () => {
  const cwd = path.join(root, 'smoke-fixtures', 'android-companion');
  const project = buildAndroidSmokeProject(cwd);
  assert.equal(project.id, ANDROID_SMOKE_PROJECT_ID);
  assert.equal(project.name, ANDROID_SMOKE_PROJECT_NAME);
  assert.equal(ANDROID_SMOKE_DEVICE_LABEL, 'Android Smoke Phone');
  assert.equal(ANDROID_SMOKE_ECHO_WORKFLOW_ID, COMPANION_SMOKE_ECHO_WORKFLOW_ID);
  assert.equal(ANDROID_SMOKE_APPROVAL_WORKFLOW_ID, COMPANION_SMOKE_APPROVAL_WORKFLOW_ID);
  assert.deepEqual(
    project.workflows.map((workflow) => workflow.id),
    [COMPANION_SMOKE_ECHO_WORKFLOW_ID, COMPANION_SMOKE_APPROVAL_WORKFLOW_ID, COMPANION_SMOKE_CANCEL_WORKFLOW_ID],
  );
  assert.equal(project.workflows[0].name, 'Android smoke echo');
  assert.equal(project.workflows[1].name, 'Android smoke approval');
  assert.equal(project.workflows[2].name, 'Android smoke cancel');
  assert.equal(
    (project.workflows[1].nodes.find((node) => node.id === 'start')?.config as { text?: string } | undefined)?.text,
    'Release notes from Android smoke',
  );
  for (const workflow of project.workflows) {
    const result = validate(workflow);
    assert.deepEqual(result.issues.filter((issue) => issue.severity === 'error'), [], `${workflow.id} validates`);
  }
});

test('smoke:android builds the pairing test seam, installs on an emulator and runs the tandem flows', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['smoke:android'], 'node scripts/android-smoke.mjs');
  assert.equal(pkg.scripts['mobile:assets'], 'node scripts/generate-mobile-assets.mjs');
  const runner = read('scripts/android-smoke.mjs');
  assert.match(runner, /EXPO_PUBLIC_E2E_PAIRING: '1'/);
  assert.match(runner, /prebuild', '--platform', 'android', '--no-install'/);
  assert.match(runner, /needsPrebuild = !fs\.existsSync\(projectFile\) \|\| !fs\.existsSync\(gradlew\) \|\| recordedHash !== appJsonHash/);
  assert.match(runner, /\.orc-app-json-sha256/);
  assert.match(runner, /restored \$\{path\.relative\(root, file\)\} after Expo prebuild/);
  assert.match(runner, /assembleRelease/);
  assert.match(runner, /app-release\.apk/);
  assert.match(runner, /launchEmulator/);
  assert.match(runner, /sys\.boot_completed/);
  assert.match(runner, /'install', '-r', '-g', apkPath/);
  assert.match(runner, /android\.permission\.CAMERA/);
  assert.match(runner, /android\.permission\.POST_NOTIFICATIONS/);
  assert.match(runner, /ORC_ANDROID_SMOKE: '1'/);
  assert.match(runner, /ORC_ANDROID_SERIAL: serial/);
  assert.match(runner, /MAESTRO_BIN: maestro/);
  assert.match(runner, /delete smokeEnv\.ELECTRON_RUN_AS_NODE/);

  const scenario = read('e2e/mobile-companion.e2e.ts');
  assert.match(scenario, /runAndroidCompanion/);
  assert.match(scenario, /ORC_ANDROID_SERIAL/);
  assert.match(scenario, /ANDROID_SMOKE_DEVICE_LABEL/);
  assert.match(scenario, /runMaestroFlow\(platform/);
  assert.match(scenario, /\['test', '--udid', deviceId\]/);

  // The shared flows must be platform-agnostic: label/task text come from the runner.
  const runsFlow = read('mobile/e2e/ios-companion-runs.yaml');
  assert.doesNotMatch(runsFlow, /iOS Smoke Phone/);
  assert.doesNotMatch(runsFlow, /Hello from iOS/);
  assert.match(runsFlow, /\$\{ORC_DEVICE_LABEL\}/);
  assert.match(runsFlow, /\$\{ORC_TASK_TEXT\}/);
  assert.match(read('mobile/e2e/ios-companion-settings.yaml'), /\$\{ORC_DEVICE_LABEL\}/);
  assert.match(read('mobile/e2e/ios-companion-settings.yaml'), /\$\{ORC_HOST_PORT\}/);
  assert.match(read('mobile/e2e/ios-companion-repair.yaml'), /\$\{ORC_PAIR_LINK\}/);
  assert.match(read('mobile/e2e/ios-companion-repair.yaml'), /\$\{ORC_DEVICE_LABEL\}/);
});
