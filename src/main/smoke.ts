import { WORKFLOW_TEMPLATES } from '../core/catalogs.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import { createProject, instantiateWorkflow } from '../core/projects.ts';
import { Workflow } from '../core/schema.ts';
import type { Store } from '../core/store.ts';
import {
  createSmokeEnv,
  runWorkspace, runResponsiveSweep,
  runProjectCreate, runProjectRemove,
  runHelp, runChangelogNotice, runChangelogMenu, runWorkflows, runLibrary, runSidebar, runCanvas, runViewport,
  runSkills, runSkillIpc, runCommunity, runRuns, runSerialChecks, runRetryChecks, runInspector,
  runPreferences, runRunningNodeFocus, runApproval, runPorts, runProviders, runHotkeys, runUndo, runTranscripts, runCompanion,
  runIosCompanion, runAndroidCompanion,
} from '../../e2e/index.ts';

const APPROVAL_TEXT = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}: release note detail`).join('\n');

/**
 * `echo` is a shell builtin, not a Windows binary: bare `echo` only resolves where a POSIX-like
 * tool set (Git for Windows) is on PATH. On Windows the same text goes through `cmd /d /c` with
 * the whole command as one argument — Node quotes it, and cmd strips the outer quotes.
 */
const echoNode = (text: string) => (process.platform === 'win32'
  ? { command: 'cmd', args: ['/d', '/c', `echo ${text}`] }
  : { command: 'echo', args: [text] });

export function seedSmoke(store: Store) {
  const project = createProject(fs.mkdtempSync(path.join(os.tmpdir(), 'orc-smoke-demo-'))); project.name = 'Orc demo';
  // The viewport smoke opens this project's "Plan & build" workflow by name. Pick the template by
  // id, not by position: inserting a template elsewhere in the catalog must not silently change
  // which workflow the demo project carries.
  project.workflows.push(instantiateWorkflow(WORKFLOW_TEMPLATES.find((w) => w.id === 'template-build')!, project));
  store.saveProject(project);
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-echo', name: 'Smoke echo', description: 'A local command workflow for UI verification.', nodes: [
    { id: 'start', name: 'Task brief', type: 'start', position: { x: 0, y: 160 }, config: { text: '{{ask:Task}} {{fileRead:Spec}} {{filePath:Notes}} {{chooseOne[stack]:Stack|ts=TypeScript,py=Python,go=Go}} {{chooseOne[lang]:Language|ts,py,go=Golang,java,rust,rb}} {{chooseMany[tests]:Tests|unit=Unit tests,e2e=End-to-end}}' }, ui: { icon: 'play', color: 'teal' } },
    { id: 'echo', name: 'Echo task', type: 'script', position: { x: 300, y: 160 }, config: echoNode('{{start}}'), ui: { icon: 'terminal', color: 'blue' } },
    { id: 'end', name: 'Complete', type: 'end', position: { x: 600, y: 160 }, ui: { icon: 'flag', color: 'slate' } },
  ], edges: [{ id: 'a', source: 'start', target: 'echo' }, { id: 'b', source: 'echo', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-background', name: 'Background wait', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    // ~5s wait with a command that exists on every platform: /bin/sleep is POSIX-only and ping ships with Windows.
    { id: 'wait', name: 'Wait in background', type: 'script', position: { x: 300, y: 160 }, config: process.platform === 'win32' ? { command: 'ping', args: ['-n', '6', '127.0.0.1'] } : { command: '/bin/sleep', args: ['5'] } },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'wait' }, { id: 'b', source: 'wait', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-approval', name: 'Approval check', description: 'Waits for your sign-off in an approval window.', nodes: [
    { id: 'start', name: 'Release brief', type: 'start', position: { x: 0, y: 160 }, config: { text: APPROVAL_TEXT } },
    { id: 'signoff', name: 'Approve release', type: 'approval', position: { x: 300, y: 160 }, config: { message: '{{input}}', form: { title: 'Release form', fields: [
      { key: 'notes', label: 'Release notes', type: 'string', description: 'Optional release context.' },
      { key: 'platforms', label: 'Platforms', type: 'multiselect', options: ['macOS', 'Windows'] },
      { key: 'confidence', label: 'Confidence', type: 'slider', min: 1, max: 5 },
      { key: 'ship', label: 'Ship date', type: 'date' },
      { key: 'notify', label: 'Notify the team', type: 'boolean' },
      { key: 'channel', label: 'Channel', type: 'enum', options: ['stable', 'beta'], showWhen: { key: 'notify', equals: true } },
      { key: 'hint', label: 'Hint', type: 'note', description: 'No answer needed.' },
    ] } } },
    { id: 'publish', name: 'Publish notes', type: 'script', position: { x: 600, y: 160 }, config: echoNode('Published: {{input}}') },
    { id: 'end', type: 'end', position: { x: 900, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'signoff' }, { id: 'b', source: 'signoff', target: 'publish', sourceHandle: 'approve' }, { id: 'c', source: 'signoff', target: 'end', sourceHandle: 'reject' }, { id: 'd', source: 'publish', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-failure', name: 'Failure example', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { provider: 'custom', command: 'cat', text: 'Saved retry task' } },
    { id: 'collect', name: 'Collect context', type: 'script', position: { x: 300, y: 160 }, config: echoNode('Saved research for {{start}}') },
    { id: 'fail', name: 'Failing command', type: 'script', position: { x: 600, y: 160 }, config: { command: 'orc-no-such-command', args: ['{{input}}'] } },
    { id: 'comments', name: 'PR comments', type: 'agent', position: { x: 900, y: 160 }, config: { provider: 'custom', command: 'orc-stale-comments-command', prompt: '{{input}}' } },
    { id: 'end', type: 'end', position: { x: 1200, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'collect' }, { id: 'b', source: 'collect', target: 'fail' }, { id: 'c', source: 'fail', target: 'comments' }, { id: 'd', source: 'comments', target: 'end' }] }));
  // Deterministic long-running fixtures for the Output/Live/Raw follow contract: a single
  // node streaming 40 lines over ~8s, six delayed nodes producing six output cards, and a
  // node that writes stderr while still running and then fails.
  const nodeScript = (body: string) => ({ command: 'node', args: ['-e', body] });
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-transcript', name: 'Transcript stream', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    { id: 'stream', name: 'Streaming command', type: 'script', position: { x: 300, y: 160 }, config: nodeScript(`let i=0; const t=setInterval(()=>{ i++; console.log(JSON.stringify({type:'message_start', message:{id:'m'+i, role:'assistant', content:[{type:'text', text:'STREAM-LINE-'+i+' '+'x'.repeat(60)}]}})); if(i>=60) clearInterval(t); },200);`) },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'stream' }, { id: 'b', source: 'stream', target: 'end' }] }));
  const outputNodes = [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `step${n}`, name: `Step ${n}`, type: 'script', position: { x: 300 + n * 220, y: 160 },
    config: nodeScript(`setTimeout(()=>{ for(let i=1;i<=20;i++) console.log('NODE-${n}-LINE-'+i+' '+'x'.repeat(60)); },700);`),
  }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-output-stream', name: 'Output stream', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    ...outputNodes,
    { id: 'end', type: 'end', position: { x: 300 + 7 * 220, y: 160 } },
  ], edges: [
    { id: 'a', source: 'start', target: 'step1' },
    ...[1, 2, 3, 4, 5].map((n) => ({ id: `e${n}`, source: `step${n}`, target: `step${n + 1}` })),
    { id: 'last', source: 'step6', target: 'end' },
  ] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-raw-window', name: 'Raw window', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    { id: 'raw', name: 'Raw writer', type: 'script', position: { x: 300, y: 160 }, config: nodeScript(`setTimeout(() => { for (let i = 1; i <= 420; i++) console.log('RAW-LINE-' + i + ' ' + 'x'.repeat(60)); }, 500);`) },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'raw' }, { id: 'b', source: 'raw', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-live-tools-stream', name: 'Live tools stream', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    { id: 'tools', name: 'Tools stream', type: 'script', position: { x: 300, y: 160 }, config: nodeScript(`let i=0; const t=setInterval(()=>{ i++; console.log(JSON.stringify({type:'message_start', message:{id:'t'+i, role:'assistant', content:[{type:'text', text:'TOOLS-CTX-'+i}, {type:'tool_use', name:'read', input:{path:'f'+i}}, {type:'tool_use', name:'edit', input:{path:'g'+i}}]}})); if(i>=40) clearInterval(t); },250);`) },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'tools' }, { id: 'b', source: 'tools', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-live-deltas', name: 'Live deltas', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    { id: 'delta', name: 'Delta stream', type: 'script', position: { x: 300, y: 160 }, config: nodeScript(`const send = (type, text) => console.log(JSON.stringify({ type, message: { id: 'delta-live', role: 'assistant', content: [{ type: 'text', text }] } })); send('message_start', 'DELTA-ONE'); setTimeout(() => send('message_update', 'DELTA-ONE DELTA-TWO'), 500); setTimeout(() => send('message_update', 'DELTA-ONE DELTA-TWO DELTA-THREE'), 1000); setTimeout(() => {}, 2500);`) },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'delta' }, { id: 'b', source: 'delta', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-live-long-text', name: 'Live long text', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    { id: 'longtext', name: 'Long text stream', type: 'script', position: { x: 300, y: 160 }, config: nodeScript(`const bt = String.fromCharCode(96); const fence = bt.repeat(3); const LONG = 'LONG-' + 'x'.repeat(795); const LONG2 = 'LONG2-' + 'x'.repeat(794); const THINK = 'THINK-' + 'x'.repeat(795); const PLAIN = 'PLAIN-' + 'x'.repeat(795); const PREVIEW = 'PREVIEW-' + 'y'.repeat(795); console.log(JSON.stringify({type:'message_start', message:{id:'long-1', role:'assistant', content:[{type:'text', text: LONG}]}})); console.log(JSON.stringify({type:'message_start', message:{id:'long-2', role:'assistant', content:[{type:'text', text: bt + LONG2 + bt + '\\n' + fence + '\\n' + 'FENCE-' + 'x'.repeat(594) + '\\n' + fence}, {type:'tool_use', name:'read', input:{path:'TOOL-' + 'x'.repeat(795)}}]}})); console.log(JSON.stringify({type:'message_start', message:{id:'long-3', role:'assistant', content:[{type:'thinking', thinking: THINK}]}})); console.log(JSON.stringify({type:'message_start', message:{id:'long-4', role:'assistant', content:[{type:'tool_use', name:'read', input:{path: PREVIEW}}]}})); console.log(PLAIN); console.error(LONG); setTimeout(()=>process.exit(1),1200);`) },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'longtext' }, { id: 'b', source: 'longtext', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-failing-stream', name: 'Failing stream', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'go' } },
    { id: 'failstream', name: 'Failing stream', type: 'script', position: { x: 300, y: 160 }, config: nodeScript(`console.error('ERR-LINE-1 first error detail'); console.error('ERR-LINE-2 second error detail'); console.error('ERR-LINE-3 third error detail'); setTimeout(()=>process.exit(1),1200);`) },
    { id: 'end', type: 'end', position: { x: 600, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'failstream' }, { id: 'b', source: 'failstream', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-serial', name: 'Serial check', description: 'Runs its two waits one after another, then joins them.', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'serial smoke' } },
    { id: 'fan', name: 'Serial fan-out', type: 'serial', position: { x: 300, y: 160 } },
    { id: 'a', name: 'Alpha wait', type: 'wait', position: { x: 600, y: 60 }, config: { seconds: 1 } },
    { id: 'b', name: 'Beta wait', type: 'wait', position: { x: 600, y: 260 }, config: { seconds: 1 } },
    { id: 'join', name: 'Join', type: 'merge', position: { x: 900, y: 160 } },
    { id: 'end', type: 'end', position: { x: 1200, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'fan' }, { id: 'b', source: 'fan', target: 'a' }, { id: 'c', source: 'fan', target: 'b' }, { id: 'd', source: 'a', target: 'join' }, { id: 'e', source: 'b', target: 'join' }, { id: 'f', source: 'join', target: 'end' }] }));
}


/**
 * Write a throwaway community catalog fixture (same layout as the remote repo) and return its path.
 * The smoke suite points ORC_COMMUNITY_DIR at it so the whole fetch/validate/UI chain runs against
 * a controlled, offline source. Never touches the real feed or the user's data.
 */
export function seedCommunityFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-community-smoke-'));
  fs.mkdirSync(path.join(dir, 'skills'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, generatedAt: '2026-12-01T00:00:00Z', contentsSha: 'sha-1' }));
  fs.writeFileSync(path.join(dir, 'skills.json'), JSON.stringify([
    { id: 'skill-demo', name: 'Demo skill', description: 'A community demo skill', icon: 'braces', color: 'teal', builtin: false, instructionsFile: 'demo.md' },
  ]));
  fs.writeFileSync(path.join(dir, 'nodes.json'), JSON.stringify([
    { id: 'node-demo', name: 'Demo agent', type: 'agent', icon: 'bot', color: 'teal', description: 'A community demo agent', config: { prompt: 'Do the community task {{input}}', args: [], retries: 0 }, skillIds: ['skill-demo'], builtin: false },
  ]));
  fs.writeFileSync(path.join(dir, 'workflows.json'), JSON.stringify([
    { schemaVersion: 1, id: 'wf-demo', name: 'Demo community workflow', description: 'A community workflow', nodes: [
      { templateId: 'start', id: 'start', position: { x: 0, y: 0 } },
      { templateId: 'node-demo', id: 'demo', position: { x: 300, y: 0 }, name: 'Demo step' },
      { templateId: 'end', id: 'end', position: { x: 600, y: 0 } },
    ], edges: [
      { id: 'a', source: 'start', target: 'demo' },
      { id: 'b', source: 'demo', target: 'end' },
    ] },
  ]));
  fs.writeFileSync(path.join(dir, 'skills', 'demo.md'), '# Demo skill\n\nDemo community skill instructions.');
  return dir;
}

export async function runSmoke(win: BrowserWindow, screenshot: string) {
  const errors: string[] = [];
  const env = createSmokeEnv(win, screenshot, errors);
  win.webContents.on('console-message', (event) => {
    // Sonner measures toast heights with a ResizeObserver; Chromium reports that benign loop as a console error.
    if (event.level === 'error' && event.message !== 'ResizeObserver loop completed with undelivered notifications.') errors.push(`${env.getStep()}: ${event.message}`);
  });
  try {
    await runChangelogNotice(env);
    await runWorkspace(env);
    await runProjectCreate(env);
    await runHelp(env);
    await runWorkflows(env);
    await runLibrary(env);
    await runSidebar(env);
    await runCanvas(env);
    await runViewport(env);
    await runSkills(env);
    await runRuns(env);
    await runSerialChecks(env);
    await runInspector(env);
    await runPreferences(env);
    await runRunningNodeFocus(env);
    await runProjectRemove(env);
    await runResponsiveSweep(env);
    await runRetryChecks(env);
    await runApproval(env);
    await runSkillIpc(env);
    await runCommunity(env);
    await runPorts(env);
    await runProviders(env);
    await runHotkeys(env);
    await runUndo(env);
    await runTranscripts(env);
    await runCompanion(env);
    if (process.env.ORC_IOS_SMOKE === '1') await runIosCompanion(env);
    if (process.env.ORC_ANDROID_SMOKE === '1') await runAndroidCompanion(env);
    await runChangelogMenu(env);
    console.log('smoke: all project, modal, run, notification, keyboard and desktop layout checks passed');
  } catch (error) {
    await env.snap('-failed');
    console.error(`smoke renderer errors after "${env.getStep()}":`, errors);
    throw error;
  }
}
