import { spawn } from 'node:child_process';
import path from 'node:path';
import type { SmokeEnv } from './utils.ts';
import type { CompanionStatus } from '../src/core/companion-contract.ts';
import { Project, type Project as ProjectRecord } from '../src/core/projects.ts';
import type { RunRecord } from '../src/core/schema.ts';

/** Simulator label shown in Settings and on the desktop paired-device list. */
export const IOS_SMOKE_DEVICE_LABEL = 'iOS Smoke Phone';
export const IOS_SMOKE_PROJECT_ID = 'ios-smoke-project';
export const IOS_SMOKE_PROJECT_NAME = 'iOS smoke';
export const IOS_SMOKE_ECHO_WORKFLOW_ID = 'ios-smoke-echo';
export const IOS_SMOKE_APPROVAL_WORKFLOW_ID = 'ios-smoke-approval';
export const IOS_SMOKE_FLOW_RUNS = 'ios-companion-runs.yaml';
export const IOS_SMOKE_FLOW_SETTINGS = 'ios-companion-settings.yaml';

const expect = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

/**
 * Platform-safe echo command, copied from the desktop smoke seed so the workflows behave the
 * same way as the rest of the smoke fixtures. The iOS simulator runs on macOS only, but keeping
 * the helper symmetric avoids a surprise if the fixture is ever run elsewhere.
 */
const echoNode = (text: string) => (process.platform === 'win32'
  ? { command: 'cmd', args: ['/d', '/c', `echo ${text}`] }
  : { command: 'echo', args: [text] });

/**
 * Deterministic workflows for the iOS companion smoke. The phone starts both from the Workflows
 * tab: one exercises run-input sheets (text, choice, multi-choice and file hints) and the other
 * pauses on a form approval whose answers and showWhen toggles are submitted from the phone.
 */
export function buildIosSmokeProject(cwd: string): ProjectRecord {
  const echoWorkflow = {
    schemaVersion: 1,
    id: IOS_SMOKE_ECHO_WORKFLOW_ID,
    name: 'iOS smoke echo',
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
    id: IOS_SMOKE_APPROVAL_WORKFLOW_ID,
    name: 'iOS smoke approval',
    description: 'Waits for a phone approval before publishing.',
    cwd,
    nodes: [
      {
        id: 'start',
        name: 'Release brief',
        type: 'start',
        position: { x: 0, y: 160 },
        config: { text: 'Release notes from iOS smoke' },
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

  return Project.parse({
    id: IOS_SMOKE_PROJECT_ID,
    name: IOS_SMOKE_PROJECT_NAME,
    cwd,
    workflows: [echoWorkflow, approvalWorkflow],
  });
}

/**
 * Run one Maestro flow asynchronously. This must never use spawnSync: the companion HTTP server
 * runs in this same Electron main process, so blocking the event loop would make the simulator
 * unable to pair, poll runs or submit the approval while the flow is waiting for those responses.
 */
function runMaestroFlow(flowFile: string, params: Record<string, string>): Promise<void> {
  const flowDir = process.env.ORC_IOS_SMOKE_FLOWS_DIR?.trim() || path.join(process.cwd(), 'mobile', 'e2e');
  const flowPath = path.join(flowDir, flowFile);
  const udid = process.env.ORC_IOS_SIM_UDID?.trim();
  if (!udid) throw new Error('ORC_IOS_SIM_UDID is required for the iOS companion smoke. Run `npm run smoke:ios`.');
  const maestro = process.env.MAESTRO_BIN?.trim() || 'maestro';
  const args = ['test', '--udid', udid];
  for (const [key, value] of Object.entries(params)) args.push('-e', `${key}=${value}`);
  args.push(flowPath);

  return new Promise((resolve, reject) => {
    console.log(`smoke: running Maestro flow ${flowFile}`);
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

export async function runIosCompanion(env: SmokeEnv) {
  const { js, wait, check, click } = env;
  expect(process.env.ORC_IOS_SIM_UDID?.trim(), 'ORC_IOS_SIM_UDID is required for the iOS companion smoke');

  // Add the phone-drivable fixtures to an existing project folder so the simulator knows the cwd.
  const demo = await js<{ cwd: string } | null>(`const projects = await window.orc.listProjects(); return projects.find((project) => project.name === 'Orc demo') ?? null;`);
  expect(demo, 'iOS companion smoke needs the seeded Orc demo project');
  const iosProject = buildIosSmokeProject(demo!.cwd);
  await js(`await window.orc.saveProject(${JSON.stringify(iosProject)})`);
  await wait(
    `(await window.orc.listProjects()).some(project => project.id === ${JSON.stringify(IOS_SMOKE_PROJECT_ID)} && project.workflows.length === 2)`,
    'iOS smoke project is saved with its two workflows',
  );

  await click('[data-testid="nav-rail"] [aria-label="Automations"]');
  await wait(`document.querySelector('[data-testid="companion-section"]')`, 'companion settings section renders for the iOS smoke');
  const initial = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
  if (!initial.hostCandidates.length) {
    throw new Error('iOS companion smoke needs a LAN IPv4 address for the simulator to reach the desktop');
  }

  let serverTouched = false;
  const disable = async () => {
    await js(`await window.orc.setCompanionEnabled(false)`);
    await wait(`!(await window.orc.companionStatus()).listening`, 'companion listener stopped after iOS smoke');
    serverTouched = false;
  };

  try {
    if (initial.enabled) {
      await disable();
      await wait(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'false'`, 'companion toggle shows off before the iOS smoke');
    }

    await click('[data-testid="companion-enabled"]');
    serverTouched = true;
    await wait(
      `(await window.orc.companionStatus()).listening && !!(await window.orc.companionStatus()).pairing?.code`,
      'companion listener is ready with a pairing payload for the simulator',
    );
    const status = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    const pairing = status.pairing!;
    const payload = { v: 1 as const, host: pairing.host, port: pairing.port, code: pairing.code };
    const pairLink = `orc-companion://pair?payload=${encodeURIComponent(JSON.stringify(payload))}`;
    const hostPort = `${pairing.host}:${pairing.port}`;

    // ── Flow 1: pair, start echo from the phone, approve the form, verify on the desktop ──
    await runMaestroFlow(IOS_SMOKE_FLOW_RUNS, { ORC_PAIR_LINK: pairLink });

    await wait(
      `(await window.orc.listCompanionDevices()).some(device => device.label === ${JSON.stringify(IOS_SMOKE_DEVICE_LABEL)})`,
      'paired simulator appears in the desktop companion device list',
    );
    const devices = await js<Record<string, unknown>[]>(`return await window.orc.listCompanionDevices()`);
    expect(!JSON.stringify(devices).includes('tokenHash'), 'iOS smoke device summaries expose no token hashes');
    await wait(
      `[...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes(${JSON.stringify(IOS_SMOKE_DEVICE_LABEL)}))`,
      'paired simulator renders in the desktop Automations device list',
    );
    const afterPair = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(afterPair.enabled && afterPair.listening && !afterPair.pairing, 'pairing the simulator consumes the single-use desktop QR code');

    await wait(
      `(await window.orc.listRuns(${JSON.stringify(IOS_SMOKE_ECHO_WORKFLOW_ID)})).some(run => run.status === 'succeeded')`,
      'echo workflow started from the simulator succeeds on the desktop',
    );
    const echoRun = await js<{ run: RunRecord }>(`const runs = await window.orc.listRuns(${JSON.stringify(IOS_SMOKE_ECHO_WORKFLOW_ID)}); const run = runs.find(item => item.status === 'succeeded'); if (!run) throw new Error('missing succeeded echo run'); return await window.orc.getRun(run.id);`);
    const echoInputs = echoRun.run.snapshot.runInputs ?? {};
    expect(echoInputs.Task === 'Hello from iOS', 'phone text answer reaches the desktop run snapshot');
    expect(echoInputs.Environment === 'prod', 'phone single-choice answer reaches the desktop run snapshot');
    expect(echoInputs.Checks === 'e2e', 'phone multi-choice answer reaches the desktop run snapshot');
    const echoText = echoRun.run.nodes.echo?.outputs?.text ?? '';
    expect(echoText.includes('TASK=Hello from iOS') && echoText.includes('ENV=prod') && echoText.includes('CHECKS=e2e'), 'echo node output reflects the phone answers');

    await wait(
      `(await window.orc.listRuns(${JSON.stringify(IOS_SMOKE_APPROVAL_WORKFLOW_ID)})).some(run => run.status === 'succeeded')`,
      'approval workflow approved from the simulator succeeds on the desktop',
    );
    const approvalRun = await js<{ run: RunRecord }>(`const runs = await window.orc.listRuns(${JSON.stringify(IOS_SMOKE_APPROVAL_WORKFLOW_ID)}); const run = runs.find(item => item.status === 'succeeded'); if (!run) throw new Error('missing succeeded approval run'); return await window.orc.getRun(run.id);`);
    const signoff = approvalRun.run.nodes.signoff;
    expect(signoff?.exit === 'approve', 'phone approval advances the approval node through its approve exit');
    expect(signoff?.outputs?.decision === 'approved', 'approval node records the approved decision');
    const submittedForm = JSON.parse(signoff?.outputs?.form ?? '{}') as Record<string, unknown>;
    expect(submittedForm.channel === 'beta', 'phone enum answer reaches the approval outputs');
    expect(JSON.stringify(submittedForm.checks) === JSON.stringify(['e2e']), 'phone multiselect answer reaches the approval outputs');
    expect(submittedForm.notify === true, 'phone boolean answer reaches the approval outputs');
    expect(submittedForm.topic === 'release', 'phone showWhen enum answer reaches the approval outputs');
    expect(!('hint' in submittedForm), 'note fields are never submitted as approval answers');
    expect(approvalRun.run.nodes.publish?.outputs?.text === 'Published: Release notes from iOS smoke', 'approved phone run flows into the next desktop node');

    // ── Flow 2: Settings verifies the connection and Forget revokes the simulator on the desktop ──
    await runMaestroFlow(IOS_SMOKE_FLOW_SETTINGS, { ORC_HOST_PORT: hostPort });
    await wait(
      `!(await window.orc.listCompanionDevices()).some(device => device.label === ${JSON.stringify(IOS_SMOKE_DEVICE_LABEL)})`,
      'forgetting the device on the phone revokes it on the desktop',
    );
    await wait(
      `![...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes(${JSON.stringify(IOS_SMOKE_DEVICE_LABEL)}))`,
      'forgotten simulator disappears from the desktop device list',
    );
    await check(
      `(await window.orc.listCompanionDevices()).some(device => device.label === 'Smoke tablet')`,
      'forgetting the simulator leaves other paired devices untouched',
    );
    const afterForget = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(afterForget.enabled && afterForget.listening, 'companion stays enabled after the phone forgets itself');
    await disable();
    const finalStatus = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
    expect(!finalStatus.enabled && !finalStatus.listening && !finalStatus.pairing, 'companion mode is fully off at the end of the iOS smoke');
  } finally {
    if (serverTouched) {
      await js(`await window.orc.setCompanionEnabled(false)`).catch(() => {});
      await wait(`!(await window.orc.companionStatus()).listening`, 'companion listener stopped in iOS smoke cleanup', 50).catch(() => {});
    }
  }
}
