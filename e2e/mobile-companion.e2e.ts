import { spawn } from 'node:child_process';
import path from 'node:path';
import type { SmokeEnv } from './utils.ts';
import type { CompanionStatus } from '../src/core/companion-contract.ts';
import { Project, type Project as ProjectRecord } from '../src/core/projects.ts';
import type { RunRecord } from '../src/core/schema.ts';

export type CompanionSmokePlatform = 'ios' | 'android';

/** Device labels shown in Settings and on the desktop paired-device list. */
export const IOS_SMOKE_DEVICE_LABEL = 'iOS Smoke Phone';
export const ANDROID_SMOKE_DEVICE_LABEL = 'Android Smoke Phone';

export const IOS_SMOKE_PROJECT_ID = 'ios-smoke-project';
export const ANDROID_SMOKE_PROJECT_ID = 'android-smoke-project';
export const IOS_SMOKE_PROJECT_NAME = 'iOS smoke';
export const ANDROID_SMOKE_PROJECT_NAME = 'Android smoke';

/** Workflow ids stay stable so the shared Maestro flows keep the same testIDs on both platforms. */
export const COMPANION_SMOKE_ECHO_WORKFLOW_ID = 'ios-smoke-echo';
export const COMPANION_SMOKE_APPROVAL_WORKFLOW_ID = 'ios-smoke-approval';
export const COMPANION_SMOKE_CANCEL_WORKFLOW_ID = 'ios-smoke-cancel';
export const IOS_SMOKE_ECHO_WORKFLOW_ID = COMPANION_SMOKE_ECHO_WORKFLOW_ID;
export const IOS_SMOKE_APPROVAL_WORKFLOW_ID = COMPANION_SMOKE_APPROVAL_WORKFLOW_ID;
export const ANDROID_SMOKE_ECHO_WORKFLOW_ID = COMPANION_SMOKE_ECHO_WORKFLOW_ID;
export const ANDROID_SMOKE_APPROVAL_WORKFLOW_ID = COMPANION_SMOKE_APPROVAL_WORKFLOW_ID;

export const IOS_SMOKE_FLOW_RUNS = 'ios-companion-runs.yaml';
export const IOS_SMOKE_FLOW_OFFLINE = 'ios-companion-offline.yaml';
export const IOS_SMOKE_FLOW_SETTINGS = 'ios-companion-settings.yaml';
export const IOS_SMOKE_FLOW_REPAIR = 'ios-companion-repair.yaml';
export const IOS_SMOKE_FLOW_FORGET = 'ios-companion-forget.yaml';
export const COMPANION_SMOKE_FLOWS = [
  IOS_SMOKE_FLOW_RUNS,
  IOS_SMOKE_FLOW_OFFLINE,
  IOS_SMOKE_FLOW_SETTINGS,
  IOS_SMOKE_FLOW_REPAIR,
  IOS_SMOKE_FLOW_FORGET,
] as const;

const expect = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

/**
 * Platform-safe echo command, copied from the desktop smoke seed so the workflows behave the
 * same way as the rest of the smoke fixtures. The mobile smoke runs on macOS/Linux hosts; the
 * Windows branch keeps the helper symmetric.
 */
const echoNode = (text: string) => (process.platform === 'win32'
  ? { command: 'cmd', args: ['/d', '/c', `echo ${text}`] }
  : { command: 'echo', args: [text] });

/** Long-running script node used by the cancel-from-phone flow. */
const sleepNode = () => (process.platform === 'win32'
  ? { command: 'powershell', args: ['-NoProfile', '-Command', 'Start-Sleep -Seconds 30'] }
  : { command: 'sleep', args: ['30'] });

const platformCopy = (platform: CompanionSmokePlatform) => (platform === 'ios'
  ? {
    prefix: 'iOS',
    projectId: IOS_SMOKE_PROJECT_ID,
    projectName: IOS_SMOKE_PROJECT_NAME,
    deviceLabel: IOS_SMOKE_DEVICE_LABEL,
    taskText: 'Hello from iOS',
  }
  : {
    prefix: 'Android',
    projectId: ANDROID_SMOKE_PROJECT_ID,
    projectName: ANDROID_SMOKE_PROJECT_NAME,
    deviceLabel: ANDROID_SMOKE_DEVICE_LABEL,
    taskText: 'Hello from Android',
  });

/**
 * Deterministic workflows for the mobile companion smoke. The phone starts the echo workflow
 * from the Workflows tab (run-input sheets with text, choice, multi-choice and file hints), the
 * cancel workflow (cancel + confirmation from the phone), and the approval workflow (pauses on a
 * typed form approval whose answers and showWhen toggles are submitted from the phone).
 */
export function buildCompanionSmokeProject(cwd: string, platform: CompanionSmokePlatform = 'ios'): ProjectRecord {
  const copy = platformCopy(platform);
  const echoWorkflow = {
    schemaVersion: 1,
    id: COMPANION_SMOKE_ECHO_WORKFLOW_ID,
    name: `${copy.prefix} smoke echo`,
    description: 'Echoes inputs started from the phone.',
    cwd,
    nodes: [
      {
        id: 'start',
        name: 'Phone input',
        type: 'start',
        position: { x: 0, y: 160 },
        config: {
          text: 'TASK={{ask:Task}} ENV={{chooseOne[env]:Environment|staging=Staging,prod=Production}} CHECKS={{chooseMany[checks]:Checks|unit=Unit tests,e2e=End-to-end}} SPEC={{fileRead:Spec}} NOTES={{filePath:Notes}}',
        },
        ui: { icon: 'play', color: 'teal' },
      },
      {
        id: 'echo',
        name: 'Echo from phone',
        type: 'script',
        position: { x: 300, y: 160 },
        config: echoNode('{{start}}'),
        ui: { icon: 'terminal', color: 'blue' },
      },
      {
        id: 'end',
        name: 'Complete',
        type: 'end',
        position: { x: 600, y: 160 },
        ui: { icon: 'flag', color: 'slate' },
      },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'echo' },
      { id: 'b', source: 'echo', target: 'end' },
    ],
  };

  const approvalWorkflow = {
    schemaVersion: 1,
    id: COMPANION_SMOKE_APPROVAL_WORKFLOW_ID,
    name: `${copy.prefix} smoke approval`,
    description: 'Waits for a phone approval before publishing.',
    cwd,
    nodes: [
      {
        id: 'start',
        name: 'Release brief',
        type: 'start',
        position: { x: 0, y: 160 },
        config: { text: `Release notes from ${copy.prefix} smoke` },
        ui: { icon: 'play', color: 'teal' },
      },
      {
        id: 'signoff',
        name: 'Phone sign-off',
        type: 'approval',
        position: { x: 300, y: 160 },
        config: {
          message: 'Approve release: {{input}}',
          form: {
            title: 'Phone approval',
            fields: [
              { key: 'channel', label: 'Channel', type: 'enum', options: ['stable', 'beta'], required: true },
              { key: 'checks', label: 'Checks', type: 'multiselect', options: ['unit', 'e2e'] },
              { key: 'notify', label: 'Notify team', type: 'boolean' },
              { key: 'topic', label: 'Notification topic', type: 'enum', options: ['general', 'release'], showWhen: { key: 'notify', equals: true } },
              { key: 'hint', label: 'Hint', type: 'note', description: 'No answer needed.' },
            ],
          },
        },
        ui: { icon: 'shield', color: 'amber' },
      },
      {
        id: 'publish',
        name: 'Publish notes',
        type: 'script',
        position: { x: 600, y: 160 },
        config: echoNode('Published: {{input}}'),
        ui: { icon: 'terminal', color: 'blue' },
      },
      {
        id: 'end',
        name: 'Complete',
        type: 'end',
        position: { x: 900, y: 160 },
        ui: { icon: 'flag', color: 'slate' },
      },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'signoff' },
      { id: 'b', source: 'signoff', target: 'publish', sourceHandle: 'approve' },
      { id: 'c', source: 'signoff', target: 'end', sourceHandle: 'reject' },
      { id: 'd', source: 'publish', target: 'end' },
    ],
  };

  const cancelWorkflow = {
    schemaVersion: 1,
    id: COMPANION_SMOKE_CANCEL_WORKFLOW_ID,
    name: `${copy.prefix} smoke cancel`,
    description: 'Stays running long enough to be canceled from the phone.',
    cwd,
    nodes: [
      {
        id: 'start',
        name: 'Kickoff',
        type: 'start',
        position: { x: 0, y: 160 },
        config: { text: 'Long run for cancel' },
        ui: { icon: 'play', color: 'teal' },
      },
      {
        id: 'wait',
        name: 'Wait for cancel',
        type: 'script',
        position: { x: 300, y: 160 },
        config: sleepNode(),
        ui: { icon: 'terminal', color: 'blue' },
      },
      {
        id: 'end',
        name: 'Complete',
        type: 'end',
        position: { x: 600, y: 160 },
        ui: { icon: 'flag', color: 'slate' },
      },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'wait' },
      { id: 'b', source: 'wait', target: 'end' },
    ],
  };

  return Project.parse({
    id: copy.projectId,
    name: copy.projectName,
    cwd,
    workflows: [echoWorkflow, approvalWorkflow, cancelWorkflow],
  });
}

export function buildIosSmokeProject(cwd: string): ProjectRecord {
  return buildCompanionSmokeProject(cwd, 'ios');
}

export function buildAndroidSmokeProject(cwd: string): ProjectRecord {
  return buildCompanionSmokeProject(cwd, 'android');
}

function smokeDeviceId(platform: CompanionSmokePlatform): string {
  const id = platform === 'ios'
    ? process.env.ORC_IOS_SIM_UDID?.trim()
    : process.env.ORC_ANDROID_SERIAL?.trim();
  if (!id) {
    throw new Error(platform === 'ios'
      ? 'ORC_IOS_SIM_UDID is required for the iOS companion smoke. Run `npm run smoke:ios`.'
      : 'ORC_ANDROID_SERIAL is required for the Android companion smoke. Run `npm run smoke:android`.');
  }
  return id;
}

function pairLinkFrom(status: CompanionStatus): { pairLink: string; hostPort: string } {
  const pairing = status.pairing;
  expect(pairing, 'companion status has a pairing payload');
  const payload = { v: 1 as const, host: pairing!.host, port: pairing!.port, code: pairing!.code };
  return {
    pairLink: `orc://pair?payload=${encodeURIComponent(JSON.stringify(payload))}`,
    hostPort: `${pairing!.host}:${pairing!.port}`,
  };
}

/**
 * Run one Maestro flow asynchronously. This must never use spawnSync: the companion HTTP server
 * runs in this same Electron main process, so blocking the event loop would make the phone
 * unable to pair, poll runs or submit the approval while the flow is waiting for those responses.
 */
function runMaestroFlow(platform: CompanionSmokePlatform, flowFile: string, params: Record<string, string>): Promise<void> {
  const flowDir = process.env.ORC_MOBILE_SMOKE_FLOWS_DIR?.trim()
    || process.env.ORC_IOS_SMOKE_FLOWS_DIR?.trim()
    || path.join(process.cwd(), 'mobile', 'e2e');
  const flowPath = path.join(flowDir, flowFile);
  const deviceId = smokeDeviceId(platform);
  const maestro = process.env.MAESTRO_BIN?.trim() || 'maestro';
  const args = ['test', '--udid', deviceId];
  for (const [key, value] of Object.entries(params)) args.push('-e', `${key}=${value}`);
  args.push(flowPath);

  return new Promise((resolve, reject) => {
    console.log(`smoke: running Maestro flow ${flowFile} on ${platform} (${deviceId})`);
    const child = spawn(maestro, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        MAESTRO_CLI_NO_ANALYTICS: '1',
        MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
      },
    });
    let output = '';
    const collect = (chunk: Buffer) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-20_000);
      process.stdout.write(text);
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', (error) => {
      reject(new Error(`Could not start Maestro (${maestro}): ${error.message}. Install Maestro or set MAESTRO_BIN.`));
    });
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`Maestro flow ${flowFile} failed (${signal ?? `exit ${code}`}):\n${output}`));
    });
  });
}

async function runMobileCompanion(env: SmokeEnv, platform: CompanionSmokePlatform) {
  const { js, wait, check, click, press } = env;
  const copy = platformCopy(platform);
  const deviceLabel = copy.deviceLabel;
  const flow = (file: string, params: Record<string, string>) => runMaestroFlow(platform, file, params);

  // Add the phone-drivable fixtures to an existing project folder so the phone knows the cwd.
  const demo = await js<{ cwd: string } | null>(`const projects = await window.orc.listProjects(); return projects.find((project) => project.name === 'Orc demo') ?? null;`);
  expect(demo, `${platform} companion smoke needs the seeded Orc demo project`);
  const smokeProject = buildCompanionSmokeProject(demo!.cwd, platform);
  await js(`await window.orc.saveProject(${JSON.stringify(smokeProject)})`);
  await wait(
    `(await window.orc.listProjects()).some(project => project.id === ${JSON.stringify(smokeProject.id)} && project.workflows.length === 3)`,
    `${platform} smoke project is saved with its three workflows`,
  );

  await click('[aria-label="Preferences"]');
  await wait(`document.querySelector('[data-testid="preferences-dialog"][data-open]')`, `${platform} smoke preferences dialog opens`);
  await press('#preferences-companion-tab');
  await wait(`document.querySelector('#preferences-companion-tab')?.getAttribute('aria-selected') === 'true'`, `${platform} smoke Companion preferences tab opens`);
  await wait(`document.querySelector('#preferences-companion [data-testid="companion-section"]')`, `companion settings section renders for the ${platform} smoke`);
  const initial = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
  if (!initial.hostCandidates.length) {
    throw new Error(`${platform} companion smoke needs a LAN IPv4 address for the phone to reach the desktop`);
  }

  let serverTouched = false;
  const disable = async () => {
    await js(`await window.orc.setCompanionEnabled(false)`);
    await wait(`!(await window.orc.companionStatus()).listening`, `companion listener stopped after ${platform} smoke`);
    serverTouched = false;
  };
  const enable = async () => {
    await js(`await window.orc.setCompanionEnabled(true)`);
    serverTouched = true;
    const status = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(status.listening, `companion listener is ready for the ${platform} smoke`);
    return status;
  };

  try {
    if (initial.enabled) {
      await disable();
      await wait(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'false'`, `companion toggle shows off before the ${platform} smoke`);
    }

    await click('[data-testid="companion-enabled"]');
    serverTouched = true;
    await wait(
      `(await window.orc.companionStatus()).listening && !!(await window.orc.companionStatus()).pairing?.code`,
      'companion listener is ready with a pairing payload for the phone',
    );
    const status = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    const { pairLink, hostPort } = pairLinkFrom(status);

    // ── Flow 1: pair, start echo + cancel from the phone, approve the form, verify on desktop ──
    await flow(IOS_SMOKE_FLOW_RUNS, {
      ORC_PAIR_LINK: pairLink,
      ORC_DEVICE_LABEL: deviceLabel,
      ORC_TASK_TEXT: copy.taskText,
      ORC_ECHO_NAME: `${copy.prefix} smoke echo`,
      ORC_APPROVAL_NAME: `${copy.prefix} smoke approval`,
      ORC_CANCEL_NAME: `${copy.prefix} smoke cancel`,
    });

    await wait(
      `(await window.orc.listCompanionDevices()).some(device => device.label === ${JSON.stringify(deviceLabel)})`,
      `paired ${platform} device appears in the desktop companion device list`,
    );
    const devices = await js<Record<string, unknown>[]>(`return await window.orc.listCompanionDevices()`);
    expect(!JSON.stringify(devices).includes('tokenHash'), `${platform} smoke device summaries expose no token hashes`);
    await wait(
      `[...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes(${JSON.stringify(deviceLabel)}))`,
      `paired ${platform} device renders in the desktop Preferences device list`,
    );
    const afterPair = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(afterPair.enabled && afterPair.listening && !afterPair.pairing, `pairing the ${platform} device consumes the single-use desktop QR code`);

    await wait(
      `(await window.orc.listRuns(${JSON.stringify(COMPANION_SMOKE_ECHO_WORKFLOW_ID)})).some(run => run.status === 'succeeded')`,
      `echo workflow started from the ${platform} device succeeds on the desktop`,
    );
    const echoRun = await js<{ run: RunRecord }>(`const runs = await window.orc.listRuns(${JSON.stringify(COMPANION_SMOKE_ECHO_WORKFLOW_ID)}); const run = runs.find(item => item.status === 'succeeded'); if (!run) throw new Error('missing succeeded echo run'); return await window.orc.getRun(run.id);`);
    const echoInputs = echoRun.run.snapshot.runInputs ?? {};
    expect(echoInputs.Task === copy.taskText, 'phone text answer reaches the desktop run snapshot');
    expect(echoInputs.Environment === 'prod', 'phone single-choice answer reaches the desktop run snapshot');
    expect(echoInputs.Checks === 'e2e', 'phone multi-choice answer reaches the desktop run snapshot');
    const echoText = echoRun.run.nodes.echo?.outputs?.text ?? '';
    expect(echoText.includes(`TASK=${copy.taskText}`) && echoText.includes('ENV=prod') && echoText.includes('CHECKS=e2e'), 'echo node output reflects the phone answers');

    await wait(
      `(await window.orc.listRuns(${JSON.stringify(COMPANION_SMOKE_CANCEL_WORKFLOW_ID)})).some(run => run.status === 'cancelled')`,
      `run canceled from the ${platform} device is canceled on the desktop`,
    );

    await wait(
      `(await window.orc.listRuns(${JSON.stringify(COMPANION_SMOKE_APPROVAL_WORKFLOW_ID)})).some(run => run.status === 'succeeded')`,
      `approval workflow approved from the ${platform} device succeeds on the desktop`,
    );
    const approvalRun = await js<{ run: RunRecord }>(`const runs = await window.orc.listRuns(${JSON.stringify(COMPANION_SMOKE_APPROVAL_WORKFLOW_ID)}); const run = runs.find(item => item.status === 'succeeded'); if (!run) throw new Error('missing succeeded approval run'); return await window.orc.getRun(run.id);`);
    const signoff = approvalRun.run.nodes.signoff;
    expect(signoff?.exit === 'approve', 'phone approval advances the approval node through its approve exit');
    expect(signoff?.outputs?.decision === 'approved', 'approval node records the approved decision');
    const submittedForm = JSON.parse(signoff?.outputs?.form ?? '{}') as Record<string, unknown>;
    expect(submittedForm.channel === 'beta', 'phone enum answer reaches the approval outputs');
    expect(JSON.stringify(submittedForm.checks) === JSON.stringify(['e2e']), 'phone multiselect answer reaches the approval outputs');
    expect(submittedForm.notify === true, 'phone boolean answer reaches the approval outputs');
    expect(submittedForm.topic === 'release', 'phone showWhen enum answer reaches the approval outputs');
    expect(!('hint' in submittedForm), 'note fields are never submitted as approval answers');
    expect(approvalRun.run.nodes.publish?.outputs?.text === `Published: Release notes from ${copy.prefix} smoke`, 'approved phone run flows into the next desktop node');

    // ── Flow 2: with the desktop companion off, Runs shows the disconnected banner while retrying ──
    await disable();
    await flow(IOS_SMOKE_FLOW_OFFLINE, { ORC_HOST_PORT: hostPort });

    // Re-enabling keeps the sleeping session valid and issues the pairing payload used later.
    const reenabled = await enable();
    const { hostPort: hostPortAfterReconnect } = pairLinkFrom(reenabled);

    // ── Flow 3: Settings verifies connection, toggles notifications, pairs a different desktop ──
    await flow(IOS_SMOKE_FLOW_SETTINGS, {
      ORC_HOST_PORT: hostPortAfterReconnect,
      ORC_DEVICE_LABEL: deviceLabel,
    });
    await wait(
      `!(await window.orc.listCompanionDevices()).some(device => device.label === ${JSON.stringify(deviceLabel)})`,
      'pairing a different desktop revokes the old phone session on the desktop',
    );
    await wait(
      `![...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes(${JSON.stringify(deviceLabel)}))`,
      'revoked phone disappears from the desktop device list after choosing a different desktop',
    );
    const afterSwitch = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(afterSwitch.enabled && afterSwitch.listening, 'companion stays enabled while the phone chooses a different desktop');

    // Regenerate a fresh single-use code just as the user would from the desktop panel.
    const regenerated = await js<CompanionStatus>(`return await window.orc.regenerateCompanionCode()`);
    const { pairLink: freshPairLink, hostPort: freshHostPort } = pairLinkFrom(regenerated);

    // ── Flow 4: pair again with the fresh code and verify the replaced session in Settings ──
    await flow(IOS_SMOKE_FLOW_REPAIR, {
      ORC_PAIR_LINK: freshPairLink,
      ORC_DEVICE_LABEL: deviceLabel,
      ORC_HOST_PORT: freshHostPort,
    });
    await wait(
      `(await window.orc.listCompanionDevices()).some(device => device.label === ${JSON.stringify(deviceLabel)})`,
      `re-paired ${platform} device appears in the desktop companion device list`,
    );
    const afterRepair = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(!afterRepair.pairing, 're-pairing consumes the fresh desktop QR code');

    // ── Flow 5: Forget revokes the re-paired device and returns to Pair ──
    await flow(IOS_SMOKE_FLOW_FORGET, { ORC_HOST_PORT: freshHostPort });
    await wait(
      `!(await window.orc.listCompanionDevices()).some(device => device.label === ${JSON.stringify(deviceLabel)})`,
      'forgetting the device on the phone revokes it on the desktop',
    );
    await wait(
      `![...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes(${JSON.stringify(deviceLabel)}))`,
      'forgotten device disappears from the desktop device list',
    );
    await check(
      `(await window.orc.listCompanionDevices()).some(device => device.label === 'Smoke tablet')`,
      'forgetting the device leaves other paired devices untouched',
    );
    const afterForget = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(afterForget.enabled && afterForget.listening, 'companion stays enabled after the phone forgets itself');
    await disable();
    const finalStatus = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(!finalStatus.enabled && !finalStatus.listening && !finalStatus.pairing, `companion mode is fully off at the end of the ${platform} smoke`);
    await click('[aria-label="Close preferences"]');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, `${platform} smoke preferences dialog closes`);
    await wait(`document.activeElement?.getAttribute('aria-label') === 'Preferences'`, `${platform} smoke preferences focus returns to its trigger`);
  } finally {
    if (serverTouched) {
      await js(`await window.orc.setCompanionEnabled(false)`).catch(() => {});
      await wait(`!(await window.orc.companionStatus()).listening`, `companion listener stopped in ${platform} smoke cleanup`, 50).catch(() => {});
    }
  }
}

export async function runIosCompanion(env: SmokeEnv) {
  await runMobileCompanion(env, 'ios');
}

export async function runAndroidCompanion(env: SmokeEnv) {
  await runMobileCompanion(env, 'android');
}
