import { BUILTIN_SKILLS, WORKFLOW_TEMPLATES } from '../core/catalogs.ts';
import { BUILTIN_LIBRARY, NODE_ICONS } from '../core/library.ts';
import fs from 'node:fs';
import os from 'node:os';
import { app, dialog, nativeTheme, type BrowserWindow } from 'electron';
import { createProject, instantiateWorkflow } from '../core/projects.ts';
import { BUILTIN_PROVIDERS, NODE_COLORS, Workflow } from '../core/schema.ts';
import type { Store } from '../core/store.ts';

const APPROVAL_TEXT = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}: release note detail`).join('\n');

export function seedSmoke(store: Store) {
  const project = createProject(os.tmpdir()); project.name = 'Orc demo';
  project.workflows.push(instantiateWorkflow(WORKFLOW_TEMPLATES[0], project));
  store.saveProject(project);
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-echo', name: 'Smoke echo', description: 'A local command workflow for UI verification.', nodes: [
    { id: 'start', name: 'Task brief', type: 'start', position: { x: 0, y: 160 }, config: { text: '{{ask:Task}}' }, ui: { icon: 'play', color: 'teal' } },
    { id: 'echo', name: 'Echo task', type: 'script', position: { x: 300, y: 160 }, config: { command: 'echo', args: ['{{start}}'] }, ui: { icon: 'terminal', color: 'blue' } },
    { id: 'end', name: 'Complete', type: 'end', position: { x: 600, y: 160 }, ui: { icon: 'flag', color: 'slate' } },
  ], edges: [{ id: 'a', source: 'start', target: 'echo' }, { id: 'b', source: 'echo', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-background', name: 'Background wait', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 } },
    { id: 'wait', name: 'Wait in background', type: 'script', position: { x: 300, y: 160 }, config: { command: '/bin/sleep', args: ['5'] } },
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
    { id: 'publish', name: 'Publish notes', type: 'script', position: { x: 600, y: 160 }, config: { command: 'echo', args: ['Published: {{input}}'] } },
    { id: 'end', type: 'end', position: { x: 900, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'signoff' }, { id: 'b', source: 'signoff', target: 'publish', sourceHandle: 'approve' }, { id: 'c', source: 'signoff', target: 'end', sourceHandle: 'reject' }, { id: 'd', source: 'publish', target: 'end' }] }));
  store.saveWorkflow(Workflow.parse({ schemaVersion: 1, id: 'smoke-failure', name: 'Failure example', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { provider: 'custom', command: 'cat', text: 'Saved retry task' } },
    { id: 'collect', name: 'Collect context', type: 'script', position: { x: 300, y: 160 }, config: { command: 'echo', args: ['Saved research for {{start}}'] } },
    { id: 'fail', name: 'Failing command', type: 'script', position: { x: 600, y: 160 }, config: { command: 'orc-no-such-command', args: ['{{input}}'] } },
    { id: 'comments', name: 'PR comments', type: 'agent', position: { x: 900, y: 160 }, config: { provider: 'custom', command: 'orc-stale-comments-command', prompt: '{{input}}' } },
    { id: 'end', type: 'end', position: { x: 1200, y: 160 } },
  ], edges: [{ id: 'a', source: 'start', target: 'collect' }, { id: 'b', source: 'collect', target: 'fail' }, { id: 'c', source: 'fail', target: 'comments' }, { id: 'd', source: 'comments', target: 'end' }] }));
}

export async function runSmoke(win: BrowserWindow, screenshot: string) {
  const errors: string[] = [];
  win.webContents.on('console-message', (event) => {
    // Sonner measures toast heights with a ResizeObserver; Chromium reports that benign loop as a console error.
    if (event.level === 'error' && event.message !== 'ResizeObserver loop completed with undelivered notifications.') errors.push(`${step}: ${event.message}`);
  });
  const js = <T = unknown>(body: string): Promise<T> => win.webContents.executeJavaScript(`(async () => { ${body} })()`);
  let step = 'start';
  const wait = async (condition: string, label: string, attempts = 100) => {
    step = label;
    for (let i = 0; i < attempts; i++) {
      if (await js<boolean>(`return !!(${condition})`)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out: ${label}`);
  };
  const check = async (condition: string, label: string) => {
    if (!await js<boolean>(`return !!(${condition})`)) throw new Error(label);
    step = label;
    console.log(`smoke: ${label}`);
  };
  const click = (selector: string) => js(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Missing '+${JSON.stringify(selector)}); el.focus(); el.click();`);
  const textClick = (selector: string, text: string) => js(`const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.includes(${JSON.stringify(text)})); if (!el) throw new Error('Missing '+${JSON.stringify(text)}); el.focus(); el.click();`);
  const fill = (selector: string, value: string) => js(`const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true }));`);
  /** Fill the input/textarea of a field found by its exact label text. */
  const combobox = (scope: string, label: string) => `[...document.querySelectorAll('${scope} [data-testid="field"]')].find(el=>{ const text=el.querySelector('label')?.textContent ?? ''; return ${JSON.stringify(label)}.endsWith('*') ? text.startsWith(${JSON.stringify(label)}.slice(0,-1)) : text===${JSON.stringify(label)}; })?.querySelector('[role="combobox"]')`;
  /** Open a shadcn Select found by field label and click the option with this text. */
  const selectField = async (scope: string, label: string, option: string) => {
    await js(`const trigger=${combobox(scope, label)}; if(!trigger) throw new Error('Missing select field '+${JSON.stringify(label)}); trigger.focus(); trigger.click();`);
    await wait(`document.querySelector('[role="listbox"]')`, `options for ${label}`);
    await js(`const option=[...document.querySelectorAll('[role="option"]')].find(el=>el.textContent.trim()===${JSON.stringify(option)}); if(!option) throw new Error('Missing option '+${JSON.stringify(option)}); option.click();`);
    await wait(`!document.querySelector('[role="listbox"]')`, `select closes for ${label}`);
  };
  /** Option values of a shadcn Select, read from an open listbox. */
  const selectOptions = async (scope: string, label: string) => {
    await js(`const trigger=${combobox(scope, label)}; if(!trigger) throw new Error('Missing select field '+${JSON.stringify(label)}); trigger.focus(); trigger.click();`);
    await wait(`document.querySelector('[role="listbox"]')`, `options for ${label}`);
    const values = await js<string[]>(`return [...document.querySelectorAll('[role="option"]')].map(el=>el.getAttribute('data-value'))`);
    await js(`document.querySelector('[role="listbox"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
    await wait(`!document.querySelector('[role="listbox"]')`, `select closes for ${label}`);
    return values;
  };
  const acceptConfirm = async () => {
    await wait(`document.querySelector('[role="alertdialog"][data-state="open"]')`, 'confirmation dialog');
    await click('[data-testid="confirm-accept"]');
    await wait(`!document.querySelector('[role="alertdialog"][data-state="open"]')`, 'confirmation accepted');
  };
  const cancelConfirm = async () => {
    await wait(`document.querySelector('[role="alertdialog"][data-state="open"]')`, 'confirmation dialog');
    await textClick('[role="alertdialog"][data-state="open"] button', 'Cancel');
    await wait(`!document.querySelector('[role="alertdialog"][data-state="open"]')`, 'confirmation cancelled');
  };
  /** Focus a control and wait until the renderer agrees, so key events land where intended. */
  const focusWidget = async (selector: string) => {
    for (let i = 0; i < 40; i++) {
      if (await js<boolean>(`const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return false; el.focus(); return document.activeElement===el;`)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Could not focus ${selector}`);
  };
  const press = (selector: string) => js(`const el=document.querySelector(${JSON.stringify(selector)}); if(!el) throw new Error('Missing '+${JSON.stringify(selector)}); el.focus(); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.click();`);
  const pressText = (selector: string, text: string) => js(`const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent.includes(${JSON.stringify(text)})); if(!el) throw new Error('Missing '+${JSON.stringify(text)}); el.focus(); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.click();`);
  const snap = async (suffix: string) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.writeFileSync(screenshot.replace(/\.png$/, `${suffix}.png`), (await win.webContents.capturePage()).toPNG());
  };
  // Workflow renaming happens in the Workflow settings dialog; it marks the project dirty.
  const renameViaSettings = async (name: string) => {
    await click('[aria-label="Workflow settings"]');
    await wait(`document.querySelector('[role="dialog"][data-state="open"]')`, 'workflow settings dialog');
    await fill('input[aria-label="Workflow name"]', name);
    await textClick('[role="dialog"][data-state="open"] [data-testid="dialog-footer"] button', 'Save changes');
    await wait(`!document.querySelector('[role="dialog"][data-state="open"]')`, 'workflow settings saved');
  };
  try {
    await wait(`document.querySelector('[data-testid="workflow-title"]') && document.querySelector('[data-testid="workflow-title"]').textContent.trim()`, 'workspace initial load');
    await check(`(await window.orc.getBuiltinCatalog()).nodes.length===${BUILTIN_LIBRARY.length} && (await window.orc.getBuiltinCatalog()).skills.length===${BUILTIN_SKILLS.length} && (await window.orc.getBuiltinCatalog()).workflows.length===${WORKFLOW_TEMPLATES.length}`, 'built-in JSON catalogs and Markdown skill instructions load through the main process');
    await snap('');
    await check(`document.querySelector('[data-testid="running-workflows-trigger"]').textContent.includes('0 running workflows') && !document.querySelector('.local-indicator') && !document.querySelector('[data-testid="titlebar"] [aria-label="Manage providers"]')`, 'header shows the global running-workflows button');
    await check(`(() => { const label = document.querySelector('[data-testid="running-workflows-label"]'); const style = getComputedStyle(label); return label.textContent.includes('0 running workflows') && style.opacity === '0' && label.getBoundingClientRect().width === 0; })()`, 'running count label stays collapsed in the idle state');
    await click('[data-testid="running-workflows-trigger"]');
    await wait(`document.querySelector('[data-testid="running-workflows-popover"][data-state="open"]')`, 'running workflow popover');
    await wait(`(() => { const label = document.querySelector('[data-testid="running-workflows-label"]'); return label.getBoundingClientRect().width > 0 && getComputedStyle(label).opacity === '1'; })()`, 'running count label reveals with the open popover');
    await check(`document.querySelector('[data-testid="running-workflows-empty"]').textContent.includes('No workflows running')`, 'empty running-workflows state');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    await wait(`document.querySelector('[data-testid="running-workflows-trigger"]').getAttribute('aria-expanded')==='false'`, 'Escape closes running popover');
    await wait(`document.activeElement.classList.contains('running-workflows-trigger')`, 'running popover restores trigger focus');
    await check(`document.querySelector('[data-testid="brand-symbol"] img').complete && document.querySelector('[data-testid="brand-symbol"] img').naturalWidth > 0`, 'app icon renders in the titlebar');
    await check(`document.querySelectorAll('[data-testid="library-node"]').length === ${BUILTIN_LIBRARY.length}`, 'instruction and control nodes render separately from skills');
    await check(`document.querySelectorAll('[data-testid="library-node"] svg').length >= ${BUILTIN_LIBRARY.length}`, 'SVG icons render');
    await check(`[...document.querySelectorAll('[data-testid="edge-path"]')].every(path=>!/[C]/.test(path.getAttribute('d')) && path.getAttribute('marker-end')) && [...document.querySelectorAll('[data-testid="edge-path"][data-loop="true"]')].some(path=>/Q/.test(path.getAttribute('d')))`, 'connections use rounded orthogonal paths and directional arrowheads');
    await check(`[...document.querySelectorAll('[data-testid="edge-path"]')].every(path=>getComputedStyle(path).vectorEffect==='non-scaling-stroke')`, 'connections retain visible stroke widths when zoomed out');
    // Loop edges carry an editable maximum-rounds control.
    await check(`document.querySelector('input[aria-label="Maximum loop rounds"]')`, 'loop edges expose a maximum-rounds control');
    await fill('input[aria-label="Maximum loop rounds"]', '5');
    await textClick('[data-testid="canvas-toolbar"] button', 'Save');
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Saved'`, 'loop round change saved');
    await check(`(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.some(workflow=>workflow.edges.some(edge=>edge.loop && edge.loop.maxCycles===5))`, 'maximum loop rounds persist on the connection');
    // A folder selection returns a temporary directory only in smoke mode.
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await textClick('[data-testid="library-footer"] button', 'New project');
    await wait(`document.querySelector('[data-testid="project-dialog"][data-state="open"]')`, 'named project creation dialog');
    await snap('-project-dialog');
    await fill('[data-testid="project-dialog"] input', 'Named smoke project');
    await click('[data-testid="project-dialog"] [data-testid="folder-picker"]');
    await wait(`document.querySelector('[data-testid="project-dialog"] [data-testid="primary-action"]:not(:disabled)')`, 'project folder selected');
    await click('[data-testid="project-dialog"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="workspace-empty"] h1')?.textContent === 'Build your first workflow'`, 'folder project creation');
    await check(`document.querySelector('[data-testid="project-name"]').textContent === 'Named smoke project'`, 'project uses the supplied name');
    await check(`!document.querySelector('[aria-label="Project workflows"]') && !document.querySelector('[data-testid="new-workflow-tab"]')`, 'a project without workflows shows no empty workflow tab strip');
    await check(`(() => { const empty = document.querySelector('[data-testid="workspace-empty"]'); const canvas = document.querySelector('[data-testid="canvas-drop"]'); if (!empty || !canvas) return false; const a = empty.getBoundingClientRect(); const b = canvas.getBoundingClientRect(); return Math.abs(a.left - b.left) <= 1 && Math.abs(a.width - b.width) <= 1; })()`, 'the empty workspace state fills and centers in the canvas');
    // Help is a searchable guide rendered from Markdown, not a separate documentation window.
    await click('[data-testid="nav-rail"] [aria-label="Help and docs"]');
    await wait(`document.querySelector('[data-testid="help-dialog"][data-state="open"]')`, 'help dialog opens');
    await check(`document.querySelectorAll('[data-testid="help-dialog"] nav[aria-label="Documentation sections"] button').length >= 12`, 'help lists the guide sections in a table of contents');
    await textClick('[data-testid="help-dialog"] nav[aria-label="Documentation sections"] button', 'Node settings');
    await check(`document.querySelector('[data-testid="markdown-body"]')?.innerHTML.includes('<code>')`, 'help renders Markdown as HTML');
    await snap('-help');
    await fill('[data-testid="help-dialog"] input[type="search"]', 'output port');
    await wait(`document.querySelector('[data-testid="help-dialog"] [role="status"]')?.textContent.includes('matching')`, 'help search filters sections');
    await wait(`document.querySelector('[data-testid="markdown-body"] mark[data-help-hit]')`, 'help search highlights the matching text');
    await check(`document.querySelector('[data-testid="markdown-body"]')?.textContent.toLowerCase().includes('output ports')`, 'help search opens the matching section');
    await snap('-help-search');
    await fill('[data-testid="help-dialog"] input[type="search"]', 'zzzz');
    await check(`document.querySelector('[data-testid="help-dialog"]')?.textContent.includes('No sections match')`, 'help search reports no matches');
    await check(`(() => { const p = [...document.querySelectorAll('[data-testid="help-dialog"] p')].find((el) => el.textContent.includes('No sections match')); return !!p && p.getBoundingClientRect().height < 100; })()`, 'no-match message renders as one compact paragraph');
    await snap('-help-no-match');
    await fill('[data-testid="help-dialog"] input[type="search"]', '');
    await textClick('[data-testid="help-dialog"] nav[aria-label="Documentation sections"] button', 'Troubleshooting');
    await check(`document.querySelector('[data-testid="markdown-body"]')?.textContent.includes('Validate reports a port problem')`, 'help table of contents opens the selected section');
    await click('[data-testid="help-dialog"] [aria-label="Close dialog"]');
    await wait(`!document.querySelector('[data-testid="help-dialog"]')`, 'help dialog closes');
    await click('[data-testid="workspace-empty"] [data-testid="empty-cta"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'workflow picker');
    await snap('-workflows');
    await js(`const card = [...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Smoke echo')); card.querySelector('[data-testid="add-workflow"]').click();`);
    await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'new template opens workflow settings');
    await check(`document.querySelector('[data-workflow-tab="general"]')?.getAttribute('aria-selected')==='true' && !!document.querySelector('[aria-label="Default node timeout seconds"]')`, 'General has title, description and timeout');
    await press('[data-workflow-tab="provider"]');
    await check(`!!document.querySelector('[aria-label="Default provider"]') && !!document.querySelector('[aria-label="Default model"]') && !!document.querySelector('[aria-label="Default thinking"]')`, 'Provider has default provider, model and thinking');
    await press('[data-workflow-tab="schedule"]');
    await wait(`document.querySelector('[data-testid="schedule-empty"]')`, 'Schedule offers to add a schedule');
    await check(`document.querySelector('[data-workflow-tab="schedule"]')?.getAttribute('aria-selected')==='true' && document.querySelector('[data-testid="schedule-empty"]')?.textContent.includes('while the app is running')`, 'Schedule tab explains in-app scheduling');
    await js(`document.querySelector('[aria-label="More workflow actions"]').focus()`);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    await wait(`document.querySelector('[role="menu"]')`, 'workflow actions menu opens');
    await check(`['Duplicate in project','Save to workflow library','Export workflow'].every((name)=>[...document.querySelectorAll('[role="menuitem"]')].some((item)=>item.textContent?.trim()===name))`, 'workflow footer menu has the three exact action names');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await pressText('button', 'Save changes');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Smoke echo'`, 'first workflow instance');
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'reopen picker');
    await js(`const card = [...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Smoke echo')); card.querySelector('[data-testid="add-workflow"]').click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Smoke echo (2)'`, 'second instance');
    // Adding a template also opens its settings (onWorkflowAdded); the instance was already committed on add,
    // so Cancel is safe. Close it or its modal focus scope keeps stealing focus from the canvas below.
    await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'second instance opens workflow settings');
    await pressText('[data-testid="dialog"] button', 'Cancel');
    await wait(`!document.querySelector('[data-testid="dialog"][data-state="open"]')`, 'workflow settings closes after cancel');
    await check(`document.querySelectorAll('[data-testid="workflow-tab"]').length === 2`, 'same workflow added twice');
    await check(`(() => { const list = document.querySelector('[aria-label="Project workflows"]'); const strip = list.parentElement; const add = document.querySelector('[data-testid="new-workflow-tab"]'); const style = getComputedStyle(strip); return style.overflowX === 'auto' && style.overflowY === 'hidden' && Math.abs(strip.clientHeight - list.getBoundingClientRect().height) <= 1 && !strip.contains(add); })()`, 'workflow tabs scroll horizontally only, keep their content height, and Add workflow stays pinned');
    await check(`(() => { const tab = document.querySelector('[data-testid="workflow-tab"][aria-selected="true"]'); const panel = tab && document.getElementById(tab.getAttribute('aria-controls') ?? ''); return !!panel && panel.getAttribute('role') === 'tabpanel' && panel.getAttribute('aria-labelledby') === tab.id && !!panel.querySelector('[data-testid="canvas-drop"]'); })()`, 'the selected workflow tab controls the canvas tab panel');
    await check(`(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.map(w=>w.id).filter((id,i,a)=>a.indexOf(id)===i).length === 2`, 'workflow instance IDs are independent');
    // Drag-to-reorder the workflow tab strip: reordering must persist in the project, and a drop onto the
    // dragged tab's own slot must be a no-op.
    const stripOrder = `[...document.querySelectorAll('[data-testid="workflow-tab"]')].map(tab => tab.id.split('-trigger-').pop()).join(',')`;
    const projectOrder = `(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.map(w => w.id).join(',')`;
    const [firstId, secondId] = await js<string[]>(`return (await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.map(w => w.id);`);
    // Drop a tab on a point of the target, given as a fraction across the target tab (past midpoint = drop on the second half).
    const dragTab = (sourceIndex: number, targetIndex: number, fraction: number) => js(`
      const tabs = [...document.querySelectorAll('[data-testid="workflow-tab"]')];
      const src = tabs[${sourceIndex}];
      const dst = tabs[${targetIndex}];
      if (!src || !dst) throw new Error('missing workflow tabs');
      const transfer = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      const rect = dst.getBoundingClientRect();
      const x = rect.left + rect.width * ${fraction};
      const y = rect.top + rect.height / 2;
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x, clientY: y }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x, clientY: y }));
    `);
    // Reorder persists in the project; a drop onto the dragged tab's own slot is a no-op.
    await dragTab(0, 1, 0.75);
    await wait(`${stripOrder}==='${secondId},${firstId}'`, 'dragging the first tab under the second reorders the strip');
    await check(`${projectOrder}==='${secondId},${firstId}'`, 'the reordered strip order persists in the project');
    await dragTab(0, 0, 0.75);
    await check(`${stripOrder}==='${secondId},${firstId}'`, 'dropping onto its own slot leaves the order unchanged');
    await check(`${projectOrder}==='${secondId},${firstId}'`, 'the no-op drag does not rewrite the persisted order');
    // Restore the original order for the steps below.
    await dragTab(0, 1, 0.75);
    await wait(`${stripOrder}==='${firstId},${secondId}'`, 'dragging the tab back restores the original order');
    await check(`${projectOrder}==='${firstId},${secondId}'`, 'the original order is restored in the project');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'run dialog');
    await wait(`document.querySelectorAll('[data-testid="run-inputs"] textarea').length === 1`, 'ask shows one run input');
    await fill('[data-testid="run-inputs"] textarea', 'workflow input');
    await snap('-run-inputs');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`!document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'launch completed');
    await wait(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 1`, 'run completes');
    await wait(`[...document.querySelectorAll('[data-sonner-toast][data-type="success"]')].filter(n=>n.textContent.includes('completed')).length === 1`, 'completion notification');
    await check(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 1`, 'workflow instance ran successfully through IPC');
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.snapshot.cwd === ${JSON.stringify(os.tmpdir())} && run.nodes.echo.outputs.text.includes('workflow input'))`, 'run uses the project folder and its run input');
    await snap('-success');
    await pressText('[data-testid="activity-tabs"] button', 'Files');
    await wait(`document.querySelector('[data-testid="activity-panel"] [aria-label="Run artifacts"] [data-testid="run-artifact"]')`, 'Files tab lists run artifacts');
    await check(`['manifest.json', 'echo.md', 'start.md'].every((name) => document.querySelector('[data-testid="activity-panel"] [aria-label="Run artifacts"]').textContent.includes(name))`, 'artifacts include the manifest, the task and each producing node');
    await snap('-artifacts');
    await pressText('[data-testid="activity-tabs"] button', 'Run history');
    await check(`document.querySelectorAll('[data-testid="run-history-item"]').length === 1`, 'project run history contains the instance');
    // Library edits are modal drafts; cancelling cannot mutate the library.
    await click('[data-testid="nav-rail"] [aria-label="Nodes library"]');
    await check(`document.querySelector('[data-testid="library-heading"] h2').textContent === 'Nodes' && !document.querySelector('.library-mode')`, 'Nodes has its own sidebar destination');
    await textClick('[data-testid="lib-item"]', 'Reviewer');
    await wait(`document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'library node modal');
    await check(`[...document.querySelectorAll('[data-testid="node-editor"] [data-node-tab]')].every((tab)=>tab.textContent?.trim()==='' && !!tab.querySelector('svg') && !!tab.getAttribute('aria-label'))`, 'main node tabs use icons with accessible names and tooltips');
    await fill('[data-testid="node-editor"] [data-testid="field"] input', 'Cancelled reviewer');
    await press('[data-testid="node-editor"] [data-node-tab="prompting"]');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Prompt sections"] [data-state="active"]')?.textContent==='Prompt' && document.querySelector('[data-testid="node-editor"] [data-testid="prompt-textarea"]')`, 'prompt group sits in Prompting and defaults to the prompt section');
    await check(`[...document.querySelectorAll('[data-testid="node-editor"] [aria-label="Prompt sections"] button')].map(el=>el.textContent).join(',')==='Prompt,Reply & ports'`, 'prompt sections are the prompt and the reply with its ports');
    await press('[data-testid="node-editor"] [data-node-tab="execution"]');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Provider"]')?.textContent?.includes('Workflow default')`, 'provider choices use Workflow defaults');
    await check(`!document.querySelector('[data-testid="node-editor"]')?.textContent?.includes('Executable override') && !document.querySelector('[data-testid="node-editor"]')?.textContent?.includes('CLI arguments · one per line')`, 'node editor omits executable and CLI argument overrides');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Timeout seconds"]')?.getAttribute('placeholder')==='1800'`, 'timeout has the actual workflow default');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Retries"]')?.closest('[data-testid="field"]')?.textContent?.includes('Automatic retries')`, 'retries are documented');
    await check(`!document.querySelector('[data-testid="node-editor"] [aria-label="Execution sections"]') && document.querySelector('[data-testid="node-editor"] label[for="reuse-session"]')`, 'execution and session reuse share one tab without subtabs');
    await focusWidget('[data-testid="node-editor"] [data-testid="dialog-footer"] button[aria-label="More node actions"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    await wait(`document.querySelector('[data-slot="dropdown-menu-content"]')`, 'node modal footer menu opens');
    await check(`(() => { const content = document.querySelector('[data-slot="dropdown-menu-content"]'); return !!content && ['Export', 'Duplicate', 'Reset defaults'].every(item => content.textContent.includes(item)); })()`, 'node modal footer menu groups export, duplicate and reset defaults');
    await focusWidget('[data-slot="dropdown-menu-content"] [role="menuitem"]');
    await wait(`(() => { const item = document.activeElement; const content = document.querySelector('[data-slot="dropdown-menu-content"]'); return item?.getAttribute('role')==='menuitem' && !!item.closest('[data-slot="dropdown-menu-content"]') && getComputedStyle(item).backgroundColor !== getComputedStyle(content).backgroundColor; })()`, 'menu items highlight on hover and focus');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-slot="dropdown-menu-content"]')`, 'Escape closes the node modal footer menu');
    // Shrink the window so the prompt tab overflows the modal body; the footer must stay pinned.
    win.setSize(1440, 520);
    await wait(`(() => { const d = document.querySelector('[data-testid="node-editor"]'); const body = d.querySelector('[data-testid="modal-body"]'); const footer = d.querySelector('[data-testid="dialog-footer"]'); return body.scrollHeight > body.clientHeight && footer.getBoundingClientRect().bottom <= d.getBoundingClientRect().bottom + 1 && footer.getBoundingClientRect().bottom <= innerHeight; })()`, 'tall modal content scrolls and keeps the footer on screen');
    win.setSize(1440, 900);
    await wait(`innerHeight >= 890`, 'window height restored');
    await textClick('[data-testid="node-editor"] [data-testid="dialog-footer"] button', 'Cancel');
    await acceptConfirm();
    await check(`!(await window.orc.getLibrary()).some(n=>n.name==='Cancelled reviewer')`, 'cancelled node draft is discarded');
    await wait(`!document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'node modal closes after cancel');
    // Keyboard resizing updates and persists both splitters. The shadcn Resizable handles report
    // percentage progress; the pixel contract lives in the on-screen width and localStorage keys.
    // Keyboard events need the window to own OS focus; the smoke can run while another app is frontmost.
    app.focus({ steal: true });
    win.focus();
    await focusWidget('[aria-label="Resize library panel"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width - 320) <= 2`, 'keyboard resize');
    await check(`localStorage.getItem('orc-library-width') === '320'`, 'panel resize persists');
    await focusWidget('[aria-label="Resize activity panel"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Up' });
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-activity-panel"]').getBoundingClientRect().height - 240) <= 2`, 'activity panel resizes with the keyboard');
    await check(`localStorage.getItem('orc-activity-height') === '240'`, 'activity height persists under orc-activity-height');
    // The titlebar sidebar toggle collapses the library panel without unmounting the canvas:
    // the workflow viewport (zoom and pan) must not move across the toggle round trip.
    await js(`window.__vpBeforeToggle = document.querySelector('.react-flow__viewport').style.transform`);
    await click('[data-testid="library-toggle"]');
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width) < 1 && !document.querySelector('[data-testid="library-resize"]')`, 'titlebar toggle collapses the library pane');
    await check(`!!document.querySelector('[data-testid="canvas-drop"]') && document.querySelector('[data-testid="canvas-drop"]').isConnected && document.querySelector('.react-flow__viewport').style.transform === window.__vpBeforeToggle`, 'collapsing the library keeps the canvas mounted with its viewport unchanged');
    await click('[data-testid="library-toggle"]');
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width - 320) <= 2`, 'titlebar toggle restores the library pane at its persisted width');
    // With the sidebar closed, clicking Node/Workflows/Skill must reopen it.
    for (const label of ['Workflows', 'Skills library', 'Nodes library']) {
      await click('[data-testid="library-toggle"]');
      await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width) < 1`, `collapse library before ${label}`);
      await click(`[data-testid="nav-rail"] [aria-label="${label}"]`);
      await wait(`document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width > 1`, `${label} reopens the sidebar from the nav rail`);
    }
    // With the sidebar closed, the active sidebar item stays shown.
    const activeBefore = await js<string | null>(`const el = document.querySelector('[data-testid="nav-rail"] button[aria-pressed="true"]'); return el ? el.getAttribute('aria-label') : null;`);
    if (!activeBefore) throw new Error('expected an active sidebar item before collapsing');
    await click('[data-testid="library-toggle"]');
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width) < 1`, 'collapse library for the active-item pin');
    await check(`document.querySelector('[data-testid="nav-rail"] button[aria-pressed="true"]')?.getAttribute('aria-label') === ${JSON.stringify(activeBefore)}`, `${activeBefore} stays active while the sidebar is closed`);
    await click('[data-testid="library-toggle"]');
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width - 320) <= 2`, 'sidebar restored after the active-item pin');
    // Dragging inserts the node immediately: selected, dirty, and with no editor modal.
    const dropLibraryNode = (entryId: string) => js(`const transfer = new DataTransfer(); transfer.setData('application/orc-lib',${JSON.stringify(entryId)}); const canvas=document.querySelector('[data-testid="canvas-drop"]'), r=canvas.getBoundingClientRect(); canvas.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:r.x+200,clientY:r.y+200}));`);
    await dropLibraryNode('project-tests');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 4`, 'drag inserts a node immediately');
    await check(`!document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'drag does not open the node editor');
    await check(`document.querySelector('[data-testid="node-inspector"]') && [...document.querySelectorAll('[data-testid="canvas-node"]')].some(node=>node.getAttribute('data-selected')==='true')`, 'dropped node is selected and opens the inspector');
    await check(`(() => { const shadowFree = (v) => v === 'none' || v.split(/,(?![^(]*\\))/).every(seg => /rgba\\(0, 0, 0, 0\\)/.test(seg) || seg.includes('#0000')); const cards = [...document.querySelectorAll('[data-testid="canvas-node"]:not([data-selected="true"])')]; return cards.length > 0 && cards.every(n => shadowFree(getComputedStyle(n).boxShadow)); })()`, 'canvas nodes render without a box shadow');
    await check(`(() => { const sel=document.querySelector('[data-testid="canvas-node"][data-selected="true"]'); if(!sel) return false; const cs=getComputedStyle(sel); const dark=document.documentElement.classList.contains('dark'); return cs.getPropertyValue('--node-selection').trim()===(dark ? '#a1a1a1' : '#737373') && cs.borderColor !== 'rgb(0, 0, 0)' && cs.borderColor !== 'rgb(10, 10, 10)'; })()`, 'selected node border uses the theme-appropriate gray selection token, not black');
    await check(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Save'`, 'dropped node marks the workflow dirty');
    await dropLibraryNode('project-tests');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 5`, 'a second drag inserts another node');
    await check(`(() => { const ids=[...document.querySelectorAll('[data-testid="canvas-node"]')].map(node=>node.getAttribute('data-node-id')); return ids.length===5 && new Set(ids).size===5; })()`, 'repeated drops create independent node ids');
    await check(`(await window.orc.getLibrary()).length === ${BUILTIN_LIBRARY.length} && !!(await window.orc.getLibrary()).find(entry=>entry.id==='project-tests')`, 'dropping never mutates the library');
    await click('[aria-label="Close node inspector"]');
    await click('[data-testid="nav-rail"] [aria-label="Skills library"]');
    await check(`document.querySelectorAll('[data-testid="library-skill"]').length === ${BUILTIN_SKILLS.length}`, `${BUILTIN_SKILLS.length} independent skills render in their own library`);
    await textClick('[data-testid="lib-item"]', 'Frontend UI engineering');
    await wait(`document.querySelector('[data-testid="skill-editor"][data-state="open"]')`, 'skill editor');
    await snap('-skill-editor');
    await check(`document.querySelector('[data-testid="skill-editor"] [data-testid="prompt-textarea"]').value.includes('# Frontend UI Engineering') && !document.querySelector('[data-testid="skill-editor"] [aria-label="Model"]')`, 'skill editor contains instructions without execution settings');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-testid="skill-editor"][data-state="open"]')`, 'escape closes skill editor');
    await check(`document.activeElement?.classList.contains('lib-item')`, 'dialog restores focus to library item');
    const dropSkill = (target: string, id: string) => js(`const transfer=new DataTransfer(); transfer.setData('application/orc-skill',${JSON.stringify(id)}); const el=document.querySelector(${JSON.stringify(target)}); el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));`);
    await dropSkill('[data-testid="canvas-drop"]', 'skill-frontend-ui-engineering');
    await check(`document.querySelectorAll('[data-testid="canvas-node"]').length === 5 && !document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'dropping a skill on empty canvas creates no node');
    await dropSkill('[data-node-id="echo"]', 'skill-frontend-ui-engineering');
    await wait(`!!([...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].find(el=>el.textContent.includes('skills cannot be attached')))`, 'script skill drop is rejected');
    await check(`document.querySelectorAll('[data-node-id="echo"] [data-testid="skill-chip"]').length === 0`, 'script node stays unchanged after rejected skill drop');
    await js(`const notice=[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].find(el=>el.textContent.includes('skills cannot be attached')); notice.querySelector('[data-close-button]').click();`);
    await dropLibraryNode('planner');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 6`, 'planner node added for skill drops');
    await dropSkill('[aria-label^="agent node Planner"][data-testid="canvas-node"]', 'skill-frontend-ui-engineering');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'skill drop attaches to an agent node');
    await dropSkill('[aria-label^="agent node Planner"][data-testid="canvas-node"]', 'skill-frontend-ui-engineering');
    await check(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'duplicate skill drop is ignored');
    await dropSkill('[aria-label^="agent node Planner"][data-testid="canvas-node"]', 'skill-code-review-and-quality');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 2`, 'multiple skills attach to one node');
    await check(`!document.querySelector('[aria-label^="agent node Planner"] [data-testid="skill-reference-label"]')`, 'node skills are active instructions');
    await click('[aria-label^="agent node Planner"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="skill-attachments"]')`, 'inspector attachment controls');
    await click('[data-testid="node-inspector"] [aria-label="Move Code review and quality earlier"]');
    await wait(`document.querySelector('[data-testid="attached-skill-name"]').textContent.includes('Code review')`, 'skills can be reordered');
    await click('[data-testid="node-inspector"] [aria-label="Detach Frontend UI engineering"]');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'skill removal affects only the selected node');
    await click('[data-testid="nav-rail"] [aria-label="Skills library"]');
    await textClick('[data-testid="library-footer"] button', 'Create skill');
    await wait(`document.querySelector('[data-testid="skill-editor"][data-state="open"]')`, 'custom skill creation');
    await fill('[data-testid="skill-editor"] [data-testid="field"] input', 'Smoke custom skill');
    await fill('[data-testid="skill-editor"] [data-testid="prompt-textarea"]', 'Original smoke instructions');
    await click('[data-testid="skill-editor"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`[...document.querySelectorAll('[data-testid="library-skill"]')].some(el=>el.textContent.includes('Smoke custom skill'))`, 'custom skill saved');
    await js(`const item=[...document.querySelectorAll('[data-testid="library-skill"]')].find(el=>el.textContent.includes('Smoke custom skill')); item.querySelector('[data-testid="icon-button"]').click();`);
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 2`, 'keyboard-accessible attach button uses selected node');
    await textClick('[data-testid="library-skill"] [data-testid="lib-item"]', 'Smoke custom skill');
    await fill('[data-testid="skill-editor"] [data-testid="field"] input', 'Updated smoke skill');
    await fill('[data-testid="skill-editor"] [data-testid="prompt-textarea"]', 'Updated smoke instructions');
    await click('[data-testid="skill-editor"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[aria-label^="agent node Planner"]').textContent.includes('Updated smoke skill')`, 'library edits update existing attachment labels');
    await snap('-attachments');
    await textClick('[data-testid="canvas-toolbar"] button', 'Save');
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'failure workflow picker');
    await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Failure example')).querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'failure workflow selected');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'failure run dialog');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-sonner-toast][data-type="error"]')`, 'failure notification');
    await check(`document.querySelector('[data-sonner-toast][data-type="error"]').textContent.includes('Failing command')`, 'workflow error is actionable');
    await snap('-failure');
    // Save-before-switch and persistence, including drag-created nodes.
    await pressText('[data-testid="workflow-tab"]', 'Smoke echo (2)');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Smoke echo (2)'`, 'switch workflow');
    await check(`document.querySelectorAll('[data-testid="canvas-node"]').length === 6`, 'workflow edits persist across tab changes');
    // Run a long workflow, switch projects, then run another workflow concurrently.
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'background workflow picker');
    await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Background wait')).querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Background wait'`, 'background workflow added');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'background run setup');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`(await window.orc.listRuns()).some(r=>r.status==='running')`, 'background agent running');
    // The single-node inspector shows how long the running node has been going.
    await click('[data-node-id="wait"]');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await wait(`(() => { const label=document.querySelector('[data-testid="node-inspector"] [data-testid="status-label"]'); const text=label && label.textContent.trim(); return text.startsWith('running ') && /\\d+(h \\d+m|m \\d+s|s)$/.test(text); })()`, 'running node shows the time since it started');
    await click('[aria-label="Close node inspector"]');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await wait(`document.querySelector('[data-testid="library-heading"] h2')?.textContent === 'Projects'`, 'projects sidebar');
    await check(`document.querySelectorAll('[data-testid="project-card"]').length === 2`, 'projects list shows named projects with their workflows');
    await snap('-projects');
    await js(`const button=[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')); button.focus(); button.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'project switching');
    await check(`(await window.orc.listRuns()).some(r=>r.status==='running')`, 'running agent continues after switching projects');
    await wait(`document.querySelector('[data-testid="running-workflows-trigger"]').textContent.includes('1 running workflow')`, 'global running count follows background project');
    await click('[data-testid="running-workflows-trigger"]');
    await check(`document.querySelector('[data-testid="running-workflow-item"]').textContent.includes('Named smoke project') && document.querySelector('[data-testid="running-workflow-item"]').textContent.includes('Background wait')`, 'running item identifies its project and workflow');
    await snap('-running-workflows');
    await click('[data-testid="running-workflow-item"]');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Background wait' && document.querySelector('[data-testid="status-label"][data-status="running"]')`, 'running item opens the background workflow and its live monitor');
    await check(`!document.querySelector('[data-testid="running-workflows-popover"][data-state="open"]')`, 'running popover closes after navigation');
    await js(`[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')).click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'return after running workflow navigation');

    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'second project workflow picker');
    await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Smoke echo')).querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Smoke echo'`, 'second project workflow added');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'second project run setup');
    await fill('[data-testid="run-inputs"] textarea', 'other project input');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 2`, 'second project run completes');
    await check(`(await window.orc.listRuns()).some(r=>r.status==='running')`, 'workflows in different projects run in parallel');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await check(`document.querySelector('[data-testid="project-card"] [data-testid="project-running"]')`, 'background project shows live running status');
    await js(`const button=[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Named smoke project')); button.focus(); button.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Smoke echo'`, 'return to original project');
    await pressText('[data-testid="workflow-tab"]', 'Background wait');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Background wait'`, 'return to running workflow');
    await wait(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 3`, 'background workflow completes after project switching');
    await check(`document.querySelector('[data-testid="status-label"][data-status="succeeded"]')`, 'run monitor reattaches after switching back');
    await wait(`document.querySelector('[data-testid="running-workflows-trigger"]').textContent.includes('0 running workflows')`, 'global running count clears on completion');
    await js(`const button=[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')); button.focus(); button.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'return to demonstration workflow');
    await click('[data-testid="nav-rail"] [aria-label="Workflows"]');
    await check(`document.querySelector('[data-testid="library-heading"] h2').textContent === 'Workflows' && !document.querySelector('.library-mode')`, 'Workflows has its own sidebar destination');
    await snap('-projects-parallel');
    // A single click opens a workflow-scoped inspector; edits survive navigation.
    await js(`[...document.querySelectorAll('[data-testid="workflow-card"]')].find(el=>el.querySelector('h3').textContent==='Plan & build').querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build (2)'`, 'independent editable workflow copy');
    await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'library workflow addition also opens settings');
    await click('[data-testid="dialog"] [aria-label="Close dialog"]');
    await click('[data-node-id="step-1"]');
    await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'single click opens the right inspector');
    await js(`await new Promise((resolve) => setTimeout(resolve, 1500));`);
    await check(`!document.querySelector('[role="dialog"][data-state="open"]')`, 'workflow editing uses a sidebar');
    await check(`(() => { const body=document.querySelector('[data-testid="workspace-body"]').getBoundingClientRect(); const inspector=document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect(); const content=document.querySelector('[data-testid="workspace-content"]').getBoundingClientRect(); return Math.abs(inspector.top-body.top)<=1 && Math.abs(inspector.bottom-body.bottom)<=1 && content.right<=inspector.left+1 && inspector.width>=320; })()`, 'inspector spans the workspace height and the content pane stops at its edge');
    const inspectorWidth = () => js<number>(`return Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width)`);
    const pressInspector = async (keyCode: 'Left' | 'Right' | 'Home' | 'End') => {
      await js(`document.querySelector('[aria-label="Resize node inspector"]').focus()`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    };
    // A previous run's inspector width outlives it in localStorage, so step from the pane's own
    // minimum (320px) instead of assuming the default width. Right can only shrink while the panel
    // is above its minimum, which makes the baseline independent of run order.
    for (let guard = 0; guard < 20 && await inspectorWidth() > 322; guard++) {
      const before = await inspectorWidth();
      await pressInspector('Right');
      await wait(`Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width) < ${before} || Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width) <= 322`, 'inspector shrinks toward its minimum', 2);
    }
    await check(`Math.abs(${await inspectorWidth()} - 320) <= 2`, 'inspector rests at its 320px minimum');
    await pressInspector('Left');
    await wait(`Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width - 340) <= 2`, 'inspector width 340 after Left', 2);
    await check(`localStorage.getItem('orc-inspector-width') === '340' && Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width-340)<=2`, 'inspector width persists under orc-inspector-width');
    await pressInspector('Right');
    await wait(`Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width - 320) <= 2`, 'inspector width 320 after Right', 2);
    // Home/End jump the tracked panel to its stored pixel bounds, capped by the panel's share of the group.
    await pressInspector('End');
    await wait(`Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width) > 340`, 'inspector widens to its maximum after End', 2);
    const atMax = await inspectorWidth();
    // The panel's maximum is a percentage of the group, so the stored pixel size rounds by up to 1px.
    await check(`Math.abs(Number(localStorage.getItem('orc-inspector-width')) - ${atMax}) <= 1`, 'End persists the inspector width');
    await pressInspector('End');
    await check(`Math.abs(${await inspectorWidth()} - ${atMax}) <= 2`, 'End holds the inspector at its maximum');
    await pressInspector('Home');
    await wait(`Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width - 320) <= 2`, 'inspector width 320 after Home', 2);
    await check(`!document.querySelector('[data-testid="node-inspector"] > footer')`, 'inspector omits the redundant edits footer');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await focusWidget('[data-testid="node-inspector"] [data-node-tab="configure"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-node-tab="output"]') && document.activeElement?.getAttribute('data-node-tab')==='output'`, 'End moves focus to the last node tab');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-node-tab="output"]')?.getAttribute('aria-selected')==='true'`, 'keyboard opens the node Output tab');
    await check(`document.querySelector('[data-testid="node-inspector"] [role="tabpanel"]').textContent.includes('No output for this node') && !document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'Output tab shows an empty state for a workflow without runs');
    await press('[data-testid="node-inspector"] [data-node-tab="input"]');
    await check(`document.querySelector('[data-testid="node-inspector"] [role="tabpanel"]').textContent.includes('No input for this node') && document.querySelector('[data-testid="node-inspector"] [data-node-tab="configure"]')?.getAttribute('aria-label')==='Config'`, 'Input tab shows an empty state for a workflow without runs and Config is the first tab');
    await focusWidget('[data-testid="node-inspector"] [data-node-tab="output"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Home' });
    await wait(`document.activeElement?.getAttribute('data-node-tab')==='configure'`, 'Home moves focus back to the first node tab');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'keyboard returns to node prompting');
    await press('[data-testid="node-inspector"] [data-node-tab="appearance"]');
    await check(`document.querySelectorAll('[data-testid="node-inspector"] [aria-label^="Icon "]').length === ${NODE_ICONS.length} && document.querySelectorAll('[data-testid="node-inspector"] [data-testid="swatch"]').length === ${NODE_COLORS.length} && [...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="swatch"]')].every((el) => (el.getAttribute('class') || '').includes('rounded-full'))`, 'appearance tab lays out every icon and circular colour on the grid');
    await snap('-node-appearance');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] input[aria-label="Node ID"]')`, 'configuration returns after the appearance tab');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await js(`const help=[...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Prompt')?.querySelector('[aria-label="About Prompt"]'); if (!help) throw new Error('Missing prompt help'); help.click();`);
    await wait(`document.querySelector('[data-slot="popover-content"]')`, 'prompt help opens');
    await check(`document.querySelector('[data-slot="popover-content"]')?.textContent.includes('{{nodes.<id>.output}}')`, 'prompt help keeps the placeholder reference one click away');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-slot="popover-content"]')`, 'Escape closes the prompt help');
    await check(`!!document.querySelector('[data-testid="node-inspector"]') && !!document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'Escape closes the help without closing the node inspector');
    // The node settings header copies a node straight onto the canvas.
    const canvasNodes = await js<number>(`return document.querySelectorAll('[data-testid="canvas-node"]').length`);
    await focusWidget('[data-testid="node-inspector"] button[aria-label="More node actions"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    await wait(`document.querySelector('[data-slot="dropdown-menu-content"]')`, 'node settings header menu opens in the inspector');
    await check(`(() => { const content = document.querySelector('[data-slot="dropdown-menu-content"]'); return !!content && ['Export', 'Duplicate'].every(item => content.textContent.includes(item)) && !content.textContent.includes('Reset defaults'); })()`, 'inspector header menu holds export and duplicate');
    await textClick('[data-slot="dropdown-menu-content"] [role="menuitem"]', 'Duplicate');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${canvasNodes + 1} && document.querySelectorAll('[data-testid="canvas-node"][data-selected="true"]').length === 1`, 'duplicate adds the same node to the canvas');
    await check(`[...document.querySelectorAll('[data-testid="canvas-node"]')].some(node => node.textContent.includes('(copy)')) && document.querySelector('[data-node-id="start"]')`, 'duplicate keeps the original node and names the copy');
    await click('[aria-label="Delete selected node"]');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${canvasNodes}`, 'duplicate copy removed for the rest of the sweep');
    await click('[data-node-id="start"]');
    await check(`!document.querySelector('[data-testid="node-inspector"] [aria-label="Provider"]')`, 'Start has no workflow provider picker');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [aria-label="About Task prompt"]')`, 'start node offers its guidance as help');
    await check(`!document.querySelector('[data-testid="node-inspector"] [aria-label="Skills"]') && !document.querySelector('#error-exit')`, 'Start has no skill picker or failure checkbox');
    await check(`!document.querySelector('[data-testid="node-inspector"] [data-testid="notice"][data-tone="info"]')`, 'start node guidance no longer takes an inline alert block');
    await js(`document.querySelector('[data-testid="node-inspector"] [aria-label="About Task prompt"]').click();`);
    await wait(`document.querySelector('[data-slot="popover-content"]')`, 'start node help opens');
    await check(`document.querySelector('[data-slot="popover-content"]').textContent.includes('no AI runs here')`, 'start node help keeps the task text guidance');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-slot="popover-content"]')`, 'start node help closes');
    await click('[data-node-id="step-1"]');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'planner node selected again');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] [data-testid="field"] input', 'Workflow-only planner');
    await fill('[data-testid="node-inspector"] input[placeholder="What does this node do?"]', 'Only for this workflow');
    await check(`!!document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]') && !document.querySelector('.node-description') && ![...document.querySelectorAll('[data-testid="node-footer"]')].some(el=>/Click to configure|Task & inputs/.test(el.textContent))`, 'the header info button carries the description instead of a body block');
    await js(`document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))`);
    await wait(`document.querySelector('[data-slot="tooltip-content"]')?.textContent.includes('Only for this workflow')`, 'node info shows the description on hover');
    await fill('[data-testid="node-inspector"] input[placeholder="What does this node do?"]', '');
    await wait(`!document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]')`, 'node info hides without a description');
    await fill('[data-testid="node-inspector"] input[placeholder="What does this node do?"]', 'Only for this workflow');
    await wait(`!!document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]')`, 'node info returns with a description');
    await check(`getComputedStyle(document.querySelector('[data-node-id="step-1"]')).paddingBottom === '8px' && !document.querySelector('[data-node-id="step-1"] [data-testid="node-footer"]') && getComputedStyle(document.querySelector('[data-node-id="review-1"]')).paddingBottom === '0px'`, 'a node without a footer keeps the footer bottom padding');
    const socketRow = (text: string) => `[...document.querySelectorAll('[data-node-id="step-1"] [data-testid="node-socket"]')].find(el=>el.textContent.trim()===${JSON.stringify(text)})`;
    const hoverSocket = (text: string, type: string) => js(`const row=${socketRow(text)}; if (!row) throw new Error('Missing socket '+${JSON.stringify(text)}); const handle=row.querySelector('[data-testid="node-handle"]'); if (!handle) throw new Error('Missing handle for '+${JSON.stringify(text)}); handle.dispatchEvent(new PointerEvent('${type}', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }));`);
    await hoverSocket('in', 'pointerover');
    await hoverSocket('in', 'pointermove');
    await wait(`document.querySelector('[data-slot="tooltip-content"]')?.textContent.includes('{{input}}')`, 'hovering the input dot explains what it hands over');
    await hoverSocket('in', 'pointerout');
    await wait(`!(document.querySelector('[data-slot="tooltip-content"]')?.dataset.state === 'open')`, 'the socket tooltip closes on leave');
    await hoverSocket('plan', 'pointerover');
    // Radix tooltips open on pointermove, not pointerover; port hints have rendered as tooltips (not popovers) since 4fbbfa7.
    await hoverSocket('plan', 'pointermove');
    await wait(`[...document.querySelectorAll('[data-slot="tooltip-content"]')].some(el=>el.textContent.includes('{{in.plan}}'))`, 'hovering an output port explains the reference that reads it');
    await hoverSocket('plan', 'pointerout');
    await wait(`!(document.querySelector('[data-slot="tooltip-content"]')?.dataset.state === 'open')`, 'the port tooltip closes on leave');
    // The three prompt-shaping settings read as layers and rows, not as JSON or key=value text.
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await check(`[...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Prompt hints')?.textContent.includes('Added after the prompt')`, 'prompt hints sits with the prompt and names its layer');
    await pressText('[data-testid="node-inspector"] [aria-label="Prompt sections"] button', 'Reply & ports');
    await wait(`document.querySelector('[data-testid="node-inspector"] [aria-label="Output ports name 1"]')`, 'output ports render as editable rows');
    await check(`document.querySelector('[data-testid="node-inspector"] [aria-label="Output ports name 1"]').value==='plan' && [...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Output ports')?.textContent.includes('{{in.plan}}')`, 'an output port shows its name and the reference the next node reads');
    await js(`[...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Output ports')?.scrollIntoView({block:'center'})`);
    await snap('-node-output-ports');
    await pressText('[data-testid="node-inspector"] [aria-label="Prompt sections"] button', 'Prompt');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'prompt section returns after the output rows');
    await wait(`document.querySelector('[data-testid="mode-toggle"]')?.textContent?.replace(/\\s/g,'').startsWith('Modedirectives1')`, 'mode directive count settles beside its label');
    await check(`parseFloat(getComputedStyle(document.querySelector('[data-testid="mode-toggle"]')?.nextElementSibling).paddingBottom)>=12`, 'mode directive content has bottom padding');
    await textClick('[data-testid="node-inspector"] button', 'Mode directives');
    await wait(`document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]')`, 'mode directives render as editable rows');
    await check(`document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]').value==='revise' && document.querySelector('[data-testid="node-inspector"]').textContent.includes('Only a loop round uses this')`, 'a mode directive shows its name and when it applies');
    await js(`document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]')?.scrollIntoView({block:'center'})`);
    await snap('-node-mode-directives');
    await textClick('[data-testid="node-inspector"] button', 'Mode directives');
    await wait(`!document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]')`, 'mode directives collapse again');
    await click('[data-testid="node-inspector"] [aria-label="Help with node settings"]');
    await wait(`document.querySelector('[data-testid="help-dialog"][data-state="open"]')`, 'node settings help opens');
    await check(`document.querySelector('[data-testid="help-dialog"] section h2')?.textContent === 'Node settings'`, 'node settings help opens the matching guide section');
    await click('[data-testid="help-dialog"] [aria-label="Close dialog"]');
    await wait(`!document.querySelector('[data-testid="help-dialog"]')`, 'node settings help closes');
    await fill('[data-testid="node-inspector"] [data-testid="prompt-textarea"]', 'Custom prompt for this workflow');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] input[aria-label="Node ID"]', 'end');
    await textClick('[data-testid="node-inspector"] button', 'Rename');
    await check(`document.querySelector('[data-testid="node-inspector"] [role="alert"]')?.textContent.includes('unique')`, 'duplicate node ID is rejected');
    await check(`(() => { const input = document.querySelector('[data-testid="node-inspector"] input[aria-label="Node ID"]'); const button = [...document.querySelectorAll('[data-testid="node-inspector"] button')].find(b => b.textContent.trim() === 'Rename'); return input && button && input.getBoundingClientRect().height === button.getBoundingClientRect().height; })()`, 'node ID input and Rename button have equal heights');
    await fill('[data-testid="node-inspector"] input[aria-label="Node ID"]', 'custom-planner');
    await textClick('[data-testid="node-inspector"] button', 'Rename');
    await wait(`document.querySelector('[data-node-id="custom-planner"]')`, 'node ID renamed');
    await press('[data-testid="node-inspector"] [data-node-tab="execution"]');
    await selectField('[data-testid="node-inspector"]', 'Thinking', 'high');
    await selectField('[data-testid="node-inspector"]', 'Model', 'sonnet');
    await selectField('[data-testid="node-inspector"]', 'Provider', 'Codex');
    await click('[data-testid="validate-button"]');
    await wait(`!document.querySelector('[data-testid="issues-banner"]')`, 'preflight passes for a workflow whose agent nodes carry no incompatible flags');
    await snap('-provider-compatibility');
      const nodePermissionValues = await selectOptions('[data-testid="node-inspector"]', 'Sandbox');
  const codexPermissionValues = await js<string[]>(`return (await window.orc.listProviders()).find(provider=>provider.id==='codex').permissions`);
  await check(`JSON.stringify(${JSON.stringify(nodePermissionValues.slice(1))})===JSON.stringify(${JSON.stringify(codexPermissionValues)})`, 'node permission choices come from the selected provider catalog');
    await selectField('[data-testid="node-inspector"]', 'Provider', 'Workflow default (Claude Code)');
    // Switching provider clears the model (its ids belong to the previous CLI), so the model is chosen after the switch.
    await selectField('[data-testid="node-inspector"]', 'Model', 'sonnet');
    await js(`document.querySelector('[data-testid="inspector-body"]').scrollTop=0;`);
    await js(`document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button=>button.click());`);
    await snap('-inspector');
    await textClick('[data-testid="canvas-toolbar"] button', 'Save');
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Saved'`, 'workflow edits saved before reading the project');
    console.log('DUMP', await js<string>(`const p = await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId); return JSON.stringify(p.workflows.map(w=>({name:w.name,nodes:w.nodes.map(n=>({id:n.id,name:n.name,description:n.description,model:n.config.model,effort:n.config.effort,prompt:n.config.prompt}))})))`));
    await check(`(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.some(w=>w.name==='Plan & build (2)' && w.nodes.some(n=>n.id==='custom-planner' && n.name==='Workflow-only planner' && n.description==='Only for this workflow' && n.config.model==='sonnet' && n.config.effort==='high' && n.config.prompt==='Custom prompt for this workflow'))`, 'workflow-specific title, info, ID, prompt, model and thinking persist');
    await check(`(await window.orc.getLibrary()).find(n=>n.id==='planner').config.prompt !== 'Custom prompt for this workflow'`, 'inspector does not change library defaults');
    await js(`const tab=[...document.querySelectorAll('[data-testid="workflow-tab"]')].find(el=>el.querySelector('span')?.textContent==='Plan & build'); tab.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); tab.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'original workflow selected');
    await click('[data-node-id="step-1"]');
    await check(`document.querySelector('[data-testid="node-inspector"] [data-testid="field"] input').value === 'Planner'`, 'other workflow instances keep original settings');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await check(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]').value !== 'Custom prompt for this workflow'`, 'other workflow keeps its original prompt');
    await click('[aria-label="Close node inspector"]');
    await click('[aria-label="Preferences"]');
    await wait(`document.querySelector('[data-testid="preferences-dialog"][data-state="open"]')`, 'preferences open');
    await check(`document.querySelector('#preferences-general-tab').getAttribute('aria-selected')==='true' && document.querySelector('#preferences-appearance').hidden && document.querySelector('#preferences-providers').hidden && document.querySelector('#preferences-support').hidden`, 'General is the default preferences section');
    await press('#preferences-general-tab');
    await focusWidget('#preferences-general-tab');
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    await wait(`document.activeElement?.id==='preferences-appearance-tab'`, 'ArrowRight moves focus to the Appearance tab');
    await press('#preferences-providers-tab');
    await wait(`document.querySelector('#preferences-providers-tab').getAttribute('aria-selected')==='true'`, 'Providers section opens');
    await check(`document.querySelector('#preferences-general').hidden && !document.querySelector('#preferences-providers').hidden`, 'only selected preferences panel is visible');
    await press('#preferences-support-tab');
    await wait(`document.querySelector('#preferences-support-tab').getAttribute('aria-selected')==='true'`, 'Support section opens');
    await check(`(() => { const panel = document.querySelector('#preferences-support'); const img = panel?.querySelector('img'); const card = img?.parentElement; if (!panel || !img || !card) return false; const r = img.getBoundingClientRect(), p = panel.getBoundingClientRect(), c = card.getBoundingClientRect(); return Math.round(r.width) === 100 && Math.round(r.height) === 100 && Math.abs((c.left + c.right) / 2 - (p.left + p.right) / 2) < 12 && Math.abs((c.top + c.bottom) / 2 - (p.top + p.bottom) / 2) < 12; })()`, 'Support page is centered with a 100px logo');
    await snap('-support');
    await press('#preferences-appearance-tab');
    await wait(`document.querySelector('#preferences-appearance-tab').getAttribute('aria-selected')==='true'`, 'Appearance section opens');
    await check(`document.querySelectorAll('[data-testid^="light-theme-"]').length===10 && document.querySelectorAll('[data-testid^="dark-theme-"]').length===10`, 'Appearance offers ten light and ten dark themes');
    await check(`getComputedStyle(document.querySelector('[data-testid="preview-light-sage"]')).backgroundColor==='rgb(244, 248, 243)' && getComputedStyle(document.querySelector('[data-testid="preview-dark-forest"]')).backgroundColor==='rgb(7, 18, 12)'`, 'previews render each palette inside their own subtree');
    await click('[data-testid="mode-dark"]');
    await check(`document.documentElement.dataset.theme==='neutral' && document.documentElement.classList.contains('dark') && JSON.parse(localStorage.getItem('orc-theme')).mode==='dark'`, 'dark mode applies and persists immediately');
    await check(`getComputedStyle(document.body).backgroundColor==='rgb(10, 10, 10)'`, 'shadcn dark tokens apply alongside the theme attribute');
    await click('[data-testid="light-theme-sage"]');
    await click('[data-testid="dark-theme-forest"]');
    await click('[data-testid="mode-light"]');
    await check(`document.documentElement.dataset.theme==='sage' && !document.documentElement.classList.contains('dark') && document.querySelector('[data-testid="light-theme-sage"]').getAttribute('data-state')==='checked' && getComputedStyle(document.body).backgroundColor==='rgb(244, 248, 243)'`, 'light mode uses the selected light theme');
    await snap('-preferences-light');
    await click('[data-testid="mode-dark"]');
    await check(`document.documentElement.dataset.theme==='forest' && document.documentElement.classList.contains('dark') && document.querySelector('[data-testid="dark-theme-forest"]').getAttribute('data-state')==='checked' && getComputedStyle(document.body).backgroundColor==='rgb(7, 18, 12)'`, 'dark mode uses the selected dark theme');
    await snap('-preferences-dark');
    await press('#preferences-general-tab');
    await check(`document.querySelector('[data-testid="update-actions"] button').textContent==='Check for updates'`, 'update controls render in General preferences');
    await wait(`document.querySelector('[data-testid="auto-update"]')?.getAttribute('aria-checked')==='true'`, 'automatic updates default on');
    await click('[data-testid="auto-update"]');
    await wait(`document.querySelector('[data-testid="auto-update"]').getAttribute('aria-checked')==='false'`, 'automatic updates can be disabled from General preferences');
    await click('[data-testid="update-actions"] button');
    await wait(`document.querySelector('[data-testid="update-status"]').textContent.includes('packaged builds')`, 'manual update check reports development/smoke mode without network access');
    await check(`document.querySelector('[data-testid="update-notice"]').textContent.includes('packaged builds')`, 'update state reaches the notification through the preload bridge');
    await click('[aria-label="Dismiss update notification"]');
    await wait(`!document.querySelector('[data-testid="update-notice"]')`, 'update notification can be dismissed');
    await check(`!(await window.orc.getUpdateState()).visible`, 'update dismissal persists in the main process');
    await press('#preferences-providers-tab');
    await wait(`document.querySelector('#preferences-providers-tab').getAttribute('aria-selected')==='true'`, 'Providers section opens');
    await check(`new Set([...document.querySelectorAll('[data-testid="providers-body"] nav [data-testid="pname"]')].map(el=>Math.round(el.getBoundingClientRect().left))).size===1`, 'provider names have consistent left alignment');
      await pressText('[data-testid="provider-tabs"] button', 'Models');
      const providerPermissionValues = await selectOptions('[data-testid="providers-body"]', 'Default *');
  const catalogPermissionValues = await js<string[]>(`return (await window.orc.listProviders())[0].permissions`);
  await check(`JSON.stringify(${JSON.stringify(providerPermissionValues.slice(1))})===JSON.stringify(${JSON.stringify(catalogPermissionValues)})`, 'provider permission choices come from the JSON catalog');
    await pressText('[data-testid="provider-tabs"] button', 'ACP');
    await check(`!!document.querySelector('[data-testid="provider-acp"]')`, 'ACP settings live in their own tab');
    await check(`[...document.querySelectorAll('[data-testid="provider-acp"] button')].some((button) => button.textContent.includes('Install ACP adapter'))`, 'ACP adapter install action is available');
    await snap('-provider-acp');
    await pressText('[data-testid="provider-tabs"] button', 'Execution');
    const providerTabScroll = await js<{ has: boolean; moved: boolean; top: number; after: number }>(`return (() => {
      const tabs = document.querySelector('[data-testid="provider-tabs"]');
      const list = tabs?.querySelector('[data-slot="tabs-list"]');
      const viewport = tabs?.querySelector('[data-slot="tabs-content"] [data-slot="scroll-area-viewport"]');
      if (!tabs || !list || !viewport) return { has: false, moved: false, top: 0, after: 0 };
      const top = list.getBoundingClientRect().top;
      viewport.scrollTop = 240;
      const after = list.getBoundingClientRect().top;
      const moved = viewport.scrollTop > 0;
      viewport.scrollTop = 0;
      return { has: true, moved, top, after };
    })()`);
    await check(`(() => { const r = ${JSON.stringify(providerTabScroll)}; return r.has && Math.abs(r.after - r.top) < 1; })()`, 'provider tab content has its own scroller and the tab strip stays fixed');
    await snap('-provider-execution');
    await check(`document.querySelector('#use-cli-skills').getAttribute('aria-checked')!=='true'`, 'automatic CLI skill loading is off by default');
    await click('#use-cli-skills');
    await press('#preferences-general-tab');
    await press('#preferences-providers-tab');
    await check(`document.querySelector('#use-cli-skills').getAttribute('aria-checked')==='true'`, 'CLI skill opt-in survives preferences tab switching');
    await click('#use-cli-skills');
    await pressText('[data-testid="provider-tabs"] button', 'General');
    const originalProviderName = await js<string>(`return document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input').value`);
    await fill('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input', 'Unsaved provider draft');
    await press('#preferences-general-tab');
    await press('#preferences-providers-tab');
    await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input').value==='Unsaved provider draft'`, 'provider drafts survive tab switching');
    await fill('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input', originalProviderName);
    await snap('-providers');
    await press('#preferences-appearance-tab');
    const previousSystemTheme = nativeTheme.themeSource;
    try {
      await click('[data-testid="mode-auto"]');
      nativeTheme.themeSource = 'dark';
      await wait(`document.documentElement.dataset.theme==='forest' && document.documentElement.classList.contains('dark')`, 'Auto follows system dark appearance with the dark theme');
      nativeTheme.themeSource = 'light';
      await wait(`document.documentElement.dataset.theme==='sage' && !document.documentElement.classList.contains('dark')`, 'Auto follows system light appearance with the light theme');
      await click('[data-testid="dark-theme-neutral"]');
      await click('[data-testid="light-theme-neutral"]');
      await click('[data-testid="mode-dark"]');
      await check(`document.documentElement.dataset.theme==='neutral' && document.documentElement.classList.contains('dark')`, 'explicit dark mode restores the neutral workspace theme');
    } finally { nativeTheme.themeSource = previousSystemTheme; }
    await click('[aria-label="Close preferences"]');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences close');
    await snap('-workspace-dark');
    await check(`(() => { const tab = document.querySelector('[data-testid="workflow-tab"][aria-selected="true"]'); const list = tab && tab.closest('[data-slot="tabs-list"]'); if (!tab || !list) return false; const ctx = document.createElement('canvas').getContext('2d'); const rgba = (value) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; }; const over = (fg, bg) => [0, 1, 2].map((i) => Math.round(fg[i] * (fg[3] / 255) + bg[i] * (1 - fg[3] / 255))); const lum = ([r, g, b]) => { const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); }; const page = over(rgba(getComputedStyle(document.body).backgroundColor), [255, 255, 255]); const listBg = over(rgba(getComputedStyle(list).backgroundColor), page); const tabBg = over(rgba(getComputedStyle(tab).backgroundColor), listBg); const [hi, lo] = [lum(tabBg), lum(listBg)].sort((a, b) => b - a); return (hi + 0.05) / (lo + 0.05) >= 1.25; })()`, 'the selected workflow tab keeps its own surface against the dark tab strip');
    await click('[aria-label="Preferences"]');
    await press('#preferences-appearance-tab');
    await check(`document.querySelector('[data-testid="mode-dark"]').getAttribute('aria-checked')==='true'`, 'appearance selection survives reopening preferences');
    await click('[data-testid="mode-light"]');
    await click('[aria-label="Close preferences"]');
    // Remove through the UI and real IPC without touching the linked folder.
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await textClick('[data-testid="library-footer"] button', 'New project');
    await wait(`document.querySelector('[data-testid="project-dialog"][data-state="open"]')`, 'removable project dialog');
    await fill('[data-testid="project-dialog"] input', 'Removable project');
    await click('[data-testid="project-dialog"] [data-testid="folder-picker"]');
    await wait(`document.querySelector('[data-testid="project-dialog"] [data-testid="primary-action"]:not(:disabled)')`, 'removal folder picked');
    await click('[data-testid="project-dialog"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="project-name"]').textContent === 'Removable project'`, 'removable project selected');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await click('[aria-label="Remove Removable project"]');
    await wait(`document.querySelector('[role="dialog"][data-state="open"] [data-variant="destructive"]')`, 'project removal confirmation');
    await check(`document.querySelector('[role="dialog"][data-state="open"]').textContent.includes('files will be kept')`, 'project removal explains folder preservation');
    await textClick('[role="dialog"][data-state="open"] [data-testid="dialog-footer"] button', 'Cancel');
    await check(`(await window.orc.listProjects()).some(p=>p.name==='Removable project')`, 'cancel preserves the project');
    await click('[aria-label="Remove Removable project"]');
    await click('[role="dialog"][data-state="open"] [data-variant="destructive"]');
    await wait(`!(await window.orc.listProjects()).some(p=>p.name==='Removable project')`, 'project removal reaches persistent store');
    await wait(`document.querySelector('[data-testid="project-name"]') && document.querySelector('[data-testid="project-name"]').textContent !== 'Removable project'`, 'removing current project selects a remaining project');
    await js(`[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')).click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'restored demo after removal');
    await click('[data-testid="nav-rail"] [aria-label="Workflows"]');

    await click('[data-testid="nav-rail"] [aria-label="Nodes library"]');
    await pressText('[data-testid="activity-tabs"] button', 'Output');
    await js(`document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button=>button.click()); document.querySelector('[data-testid="library-scroll"]').scrollTop=0;`);
    await snap('-workspace');
    win.setMinimumSize(768, 500);
    for (const width of [1440, 1024, 768]) {
      win.setContentSize(width, 850);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await check(`document.documentElement.scrollWidth <= window.innerWidth`, `no document overflow at ${width}px`);
      await snap(`-${width}`);
      await click('[aria-label="Preferences"]');
      await check(`document.querySelector('[data-testid="preferences-dialog"]').getBoundingClientRect().right <= innerWidth && document.querySelector('[data-testid="preferences-dialog"]').scrollWidth <= document.querySelector('[data-testid="preferences-dialog"]').clientWidth`, `preferences fit at ${width}px`);
      await press('#preferences-providers-tab');
      await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').getBoundingClientRect().right <= innerWidth`, `provider editor fits at ${width}px`);
      await check(`[...document.querySelectorAll('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="provider-row"] button')].every(button=>button.getBoundingClientRect().width>=80 && button.getBoundingClientRect().height>=36 && button.scrollWidth<=button.clientWidth)`, `provider buttons retain readable sizing at ${width}px`);
      await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').scrollWidth<=document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').clientWidth`, `provider controls do not overflow at ${width}px`);
      await js(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-row-actions"]').scrollIntoView({block:'center'})`);
      await snap(`-provider-actions-${width}`);
      await snap(`-preferences-${width}`);
      await click('[aria-label="Close preferences"]');
      await click('[data-node-id="step-1"]');
      await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'inspector opens at responsive size');
      await check(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().right <= innerWidth`, `inspector fits at ${width}px`);
      await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
      await js(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]').scrollIntoView({block:'center'})`);
      await snap(`-inspector-${width}`);
      await click('[aria-label="Close node inspector"]');
      await click('[data-testid="running-workflows-trigger"]');
      await check(`document.querySelector('[data-testid="running-workflows-popover"]').getBoundingClientRect().right <= innerWidth && document.querySelector('[data-testid="running-workflows-popover"]').getBoundingClientRect().left >= 0`, `running popover fits at ${width}px`);
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
      await wait(`!document.querySelector('[data-testid="running-workflows-popover"][data-state="open"]')`, 'responsive popover closed');
    }
    if (errors.length) throw new Error(`Renderer errors: ${errors.join('\n')}`);
    win.setContentSize(1440, 850);
    // The sweep's intermediate layout can auto-collapse or auto-expand the library; make sure it is shown for the final views.
    await wait(`document.querySelector('[data-testid="library-toggle"]')`, 'library toggle present after the resize');
    await js(`const toggle=document.querySelector('[data-testid="library-toggle"]'); if (toggle.getAttribute('aria-label')==='Show library') toggle.click();`);
    await snap('-final');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await js(`[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Named smoke project')).click()`);
    await wait(`[...document.querySelectorAll('[data-testid="workflow-tab"]')].some(el=>el.textContent.includes('Failure example'))`, 'failed workflow tabs loaded');
    await pressText('[data-testid="workflow-tab"]', 'Failure example');
    await wait(`document.querySelector('[data-testid="status-label"][data-status="failed"]')`, 'saved failed run restored for retry');
    const failedRunId = await js<string>(`return (await window.orc.listRuns()).find(r=>r.status==='failed').id`);
    await click('[data-node-id="collect"]');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await check(`document.querySelector('[data-testid="node-output-text"]')?.textContent==='Saved research for Saved retry task'`, 'node sidebar displays persisted output from a previous run');
    app.focus({ steal: true });
    win.show();
    win.focus();
    win.webContents.focus();
    await wait(`document.hasFocus()`, 'window focused for clipboard access');
    await wait(`[...document.querySelectorAll('[data-testid="node-inspector"] button')].some(el=>el.textContent.includes('Copy output'))`, 'copy output action available');
    await textClick('[data-testid="node-inspector"] button', 'Copy output');
    await wait(`[...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('Copied to clipboard'))`, 'saved node output can be copied');
    await pressText('[data-testid="activity-tabs"] button', 'Output');
    const logsFile = screenshot.replace(/\.png$/, '-run.log');
    const originalLogsDialog = dialog.showSaveDialog;
    try {
      dialog.showSaveDialog = (async (_window: unknown, options: Electron.SaveDialogOptions) => {
        if (options.filters?.[0].extensions.join() !== 'log,txt') throw new Error('Run output export must offer a log file');
        return { canceled: false, filePath: logsFile };
      }) as typeof dialog.showSaveDialog;
      await wait(`document.querySelector('[aria-label="Save output to file"]')`, 'save output action available');
      await click('[aria-label="Save output to file"]');
      await wait(`[...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('Logs saved'))`, 'run output saved to a file');
      if (!fs.readFileSync(logsFile, 'utf8').trim()) throw new Error('Exported run output was empty');
    } finally {
      dialog.showSaveDialog = originalLogsDialog;
      fs.rmSync(logsFile, { force: true });
    }
    await press('[data-testid="node-inspector"] [data-node-tab="input"]');
    await check(`document.querySelector('[data-testid="node-input-text"]')?.textContent.includes('Saved research for Saved retry task')`, 'Input tab shows the resolved input of the persisted run');
    await click('[data-node-id="comments"]');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await check(`document.querySelector('[data-testid="inspector-output"]')?.textContent.includes('This node was skipped.') && document.querySelector('[data-testid="node-output-toolbar"] button').disabled`, 'skipped nodes show a clear output state');
    await click('[data-node-id="fail"]');
    await check(`document.querySelector('[data-testid="node-retry"]') && document.querySelector('[aria-label="Retry failed node"]')`, 'failed run exposes node and activity Retry buttons');
    await click('[aria-label="Retry node Failing command"]');
    await wait(`(await window.orc.listRuns()).filter(r=>r.status==='failed').length===2`, 'failed retry creates its own run');
    const failedRetryId = await js<string>(`return (await window.orc.listRuns()).find(r=>r.status==='failed').id`);
    await check(`(await window.orc.getRun(${JSON.stringify(failedRetryId)})).run.retryOf.runId===${JSON.stringify(failedRunId)}`, 'repeated failure keeps source history');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] input[placeholder="npm"]', '/bin/echo');
    await check(`document.querySelector('[data-node-id="fail"]')`, 'editing a failed command preserves the graph');
    await click('[data-node-id="comments"]');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] input[placeholder="/path/to/agent"]', '/bin/cat');
    await check(`document.querySelector('[data-node-id="fail"]')`, 'editing downstream settings preserves the graph');
    await click('[data-node-id="fail"]');
    await pressText('[data-testid="activity-tabs"] button', 'Node details');
    await check(`document.querySelector('[data-testid="retry-node-details"]')?.textContent.includes('saved outputs')`, 'node details explain saved-context retry');
    await check(`document.querySelector('[data-node-id="fail"]')`, 'node details preserve the graph');
    await click('[aria-label="Close node inspector"]');
    await click('[aria-label="Retry failed node"]');
    await wait(`document.querySelector('[data-testid="node-reused"]') && document.querySelector('[data-testid="status-label"][data-status="succeeded"]')`, 'retry continues to workflow success with saved nodes');
    const retriedId = await js<string>(`const source=await window.orc.getRun(${JSON.stringify(failedRetryId)}); return (await window.orc.listRuns()).find(r=>r.workflowId===source.run.workflowId && r.status==='succeeded').id`);
    await check(`(await window.orc.getRun(${JSON.stringify(retriedId)})).run.nodes.fail.outputs.text==='Saved research for Saved retry task'`, 'retry gets persisted upstream context');
    await check(`(await window.orc.getRun(${JSON.stringify(retriedId)})).run.nodes.comments.outputs.text==='Saved research for Saved retry task' && (await window.orc.getRun(${JSON.stringify(failedRunId)})).run.snapshot.nodes.find(n=>n.id==='comments').config.command==='orc-stale-comments-command'`, 'retry applies downstream repairs while preserving the original snapshot');
    await check(`(await window.orc.getRun(${JSON.stringify(retriedId)})).run.nodes.collect.pid===(await window.orc.getRun(${JSON.stringify(failedRunId)})).run.nodes.collect.pid`, 'completed collection process is not spawned again');
    await check(`(await window.orc.getRun(${JSON.stringify(failedRunId)})).run.status==='failed' && (await window.orc.getRun(${JSON.stringify(failedRunId)})).run.snapshot.nodes.find(n=>n.id==='fail').config.command==='orc-no-such-command'`, 'retry preserves original failure and configuration');
    await check(`document.querySelectorAll('[data-testid="node-reused"]').length===2 && !document.querySelector('[data-testid="node-retry"]')`, 'successful cached nodes are labelled and Retry clears on success');
    await click('[data-node-id="comments"]');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await check(`document.querySelector('[data-testid="node-output-text"]')?.textContent==='Saved research for Saved retry task' && document.querySelector('[data-testid="inspector-output"] [data-testid="status-label"][data-status="succeeded"]')`, 'Output tab follows the selected successful run');
    await snap('-retried');
    // Approval nodes open a window with the full text; deciding passes the edited payload on.
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'approval workflow picker');
    await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Approval check')).querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Approval check'`, 'approval workflow added');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'approval run setup');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'approval window opens automatically');
    await check(`document.querySelector('[data-testid="approval-message"]').textContent.includes('Line 40: release note detail')`, 'approval window shows the full text');
    await check(`(() => { const el = document.querySelector('[data-testid="approval-message"]'); el.scrollTop = 40; return el.scrollTop > 0 && el.scrollHeight > el.clientHeight; })()`, 'long approval text scrolls instead of clipping');
    await check(`!document.querySelector('[data-node-id="signoff"]').textContent.includes('Line 40')`, 'the node card no longer inlines the approval text');
    await check(`document.querySelectorAll('[data-testid="approval-dialog"] [data-testid="approval-fields"] [data-testid="field"]').length >= 7`, 'approval form renders the richer field set');
    await check(`!!document.querySelector('[data-testid="approval-dialog"] input[type="range"]') && !!document.querySelector('[data-testid="approval-dialog"] input[type="date"]') && document.querySelectorAll('[data-testid="approval-dialog"] [role="group"] [role="checkbox"]').length === 2 && document.querySelector('[data-testid="approval-dialog"]').textContent.includes('No answer needed.')`, 'slider, date, multiselect and note fields render');
    await check(`![...document.querySelectorAll('[data-testid="approval-dialog"] [data-testid="field"] [data-testid="field-heading"] label')].some((label) => label.textContent === 'Channel')`, 'showWhen hides a field until its trigger matches');
    await js(`document.querySelector('[data-testid="approval-dialog"] #approval-notify')?.click()`);
    await wait(`[...document.querySelectorAll('[data-testid="approval-dialog"] [data-testid="field"] [data-testid="field-heading"] label')].some((label) => label.textContent === 'Channel')`, 'showWhen reveals the dependent field');

    await textClick('[data-testid="approval-dialog"] [data-testid="dialog-footer"] button', 'Decide later');
    await wait(`!document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'approval window can be postponed');
    await check(`(await window.orc.listRuns()).some(r=>r.status==='running') && !!document.querySelector('[data-node-id="signoff"] [data-testid="approval-waiting"]')`, 'postponing keeps the run waiting with a Review approval button');
    await check(`(() => { const node=document.querySelector('[data-node-id="signoff"]'); const bar=node.querySelector('[data-testid="approval-waiting"]'); if (!bar) return false; const n=node.getBoundingClientRect(), b=bar.getBoundingClientRect(); return getComputedStyle(node).display!=='none' && b.left>=n.left-1 && b.right<=n.right+1 && b.top>=n.top; })()`, 'approval waiting bar stays inside the node card');
    await snap('-approval-waiting');
    await click('[aria-label="Review approval for Approve release"]');
    await wait(`document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'Review approval reopens the window');
    await fill('[data-testid="approval-dialog"] textarea[aria-label="Approval response"]', 'Release notes approved with edits');
    await snap('-approval');
    await click('[data-testid="approval-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`!document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'approval window closes after deciding');
    const approvalWorkflowId = await js<string>(`const project=await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId); return project.workflows.find(w=>w.name==='Approval check').id;`);
    await wait(`(await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})).some(r=>r.status==='succeeded')`, 'approved run completes');
    const approvedRunId = await js<string>(`return (await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})).find(r=>r.status==='succeeded').id;`);
    await check(`(await window.orc.getRun(${JSON.stringify(approvedRunId)})).run.nodes.signoff.outputs.text==='Release notes approved with edits' && (await window.orc.getRun(${JSON.stringify(approvedRunId)})).run.nodes.signoff.exit==='approve'`, 'approving saves the edited text on the approval node');
    await check(`(await window.orc.getRun(${JSON.stringify(approvedRunId)})).run.nodes.publish.outputs.text==='Published: Release notes approved with edits'`, 'edited approval text reaches the next node');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'second approval run setup');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'second approval window');
    await fill('[data-testid="approval-dialog"] textarea[aria-label="Approval response"]', 'Needs a shorter summary');
    await textClick('[data-testid="approval-dialog"] [data-testid="dialog-footer"] button', 'Reject');
    await wait(`!document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'reject closes the approval window');
    await wait(`(await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})).filter(r=>r.status==='succeeded').length>=2`, 'rejected run completes through its reject exit');
    const rejectedRunId = await js<string>(`for (const summary of await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})) { const { run } = await window.orc.getRun(summary.id); if (run.nodes.signoff?.exit==='reject') return run.id; } throw new Error('No rejected approval run');`);
    await check(`(await window.orc.getRun(${JSON.stringify(rejectedRunId)})).run.nodes.signoff.outputs.note==='Needs a shorter summary'`, 'reject keeps the note with the approval output');
    await check(`(await window.orc.getRun(${JSON.stringify(rejectedRunId)})).run.nodes.signoff.outputs.text.includes('Line 40') && (await window.orc.getRun(${JSON.stringify(rejectedRunId)})).run.nodes.publish.status==='skipped'`, 'reject passes the default payload on and skips the approve branch');
    await pressText('[data-testid="workflow-tab"]', 'Failure example');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'return to the failed workflow after approval checks');
    await click('[data-node-id="comments"]');
    await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'node inspector restored after approval checks');
    await js(`const skill=(await window.orc.getSkills()).find(s=>s.name==='Updated smoke skill');
      window.__skillRunId=await window.orc.startRun({schemaVersion:1,id:'smoke-skills-runtime',name:'Skill execution',skills:[{...skill,instructions:'Stale embedded instructions'}],nodes:[
        {id:'start',type:'start',position:{x:0,y:0},config:{provider:'custom',command:'/bin/cat',text:''},skillIds:[skill.id]},
        {id:'skill-agent',type:'agent',position:{x:150,y:0},config:{provider:'custom',command:'/bin/cat',prompt:'Run'},skillIds:[skill.id]},
        {id:'end',type:'end',position:{x:300,y:0},skillIds:[skill.id]}
      ],edges:[{id:'lead',source:'start',target:'skill-agent'},{id:'finish',source:'skill-agent',target:'end'}]});`);
    await wait(`(await window.orc.getRun(window.__skillRunId)).run.status==='succeeded'`, 'run with attached skill executes through IPC');
    await check(`(await window.orc.getRun(window.__skillRunId)).run.nodes['skill-agent'].outputs.text.includes('Updated smoke instructions') && !(await window.orc.getRun(window.__skillRunId)).run.nodes['skill-agent'].outputs.text.includes('Stale embedded instructions')`, 'desktop runs resolve current library definitions instead of stale embedded copies');

    const markdownFile = screenshot.replace(/\.png$/, '-skill.md');
    const originalSaveDialog = dialog.showSaveDialog;
    const originalOpenDialog = dialog.showOpenDialog;
    try {
      dialog.showSaveDialog = (async (_window: unknown, options: Electron.SaveDialogOptions) => {
        if (options.defaultPath !== 'updated-smoke-skill.md' || options.filters?.[0].extensions.join() !== 'md') throw new Error('Skill export must offer a named Markdown file');
        return { canceled: false, filePath: markdownFile };
      }) as typeof dialog.showSaveDialog;
      dialog.showOpenDialog = (async (_window: unknown, options: Electron.OpenDialogOptions) => {
        if (options.filters?.[0].extensions.join() !== 'md') throw new Error('Skill import must accept Markdown');
        return { canceled: false, filePaths: [markdownFile] };
      }) as typeof dialog.showOpenDialog;
      await check(`await window.orc.exportSkill((await window.orc.getSkills()).find(s=>s.name==='Updated smoke skill'))`, 'skill export writes a named Markdown file through IPC');
      if (!fs.readFileSync(markdownFile, 'utf8').includes('Updated smoke instructions')) throw new Error('Exported Markdown lost skill instructions');
      await check(`(await window.orc.importSkill()).instructions===(await window.orc.getSkills()).find(s=>s.name==='Updated smoke skill').instructions`, 'Markdown skill import round-trips literal instructions through IPC');
      fs.writeFileSync(markdownFile, '# Plain Markdown\nFollow {{input}} literally.\n');
      await check(`(await window.orc.importSkill()).instructions==='# Plain Markdown\\nFollow {{input}} literally.\\n'`, 'plain Markdown skill imports through IPC');
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = (async () => ({ canceled: true, filePath: '' })) as typeof dialog.showSaveDialog;
      await check(`await window.orc.importSkill()===null && await window.orc.exportSkill((await window.orc.getSkills())[0])===false`, 'cancelling Markdown skill dialogs preserves the library');
    } finally {
      dialog.showSaveDialog = originalSaveDialog;
      dialog.showOpenDialog = originalOpenDialog;
      fs.rmSync(markdownFile, { force: true });
    }
    // Ports are inspectable: the run records the named values a node read, and both inspector tabs list them.
    const portDoc = {
      schemaVersion: 1, id: 'smoke-port-runtime', name: 'Port runtime', skills: [],
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'Say hello to the dummy port demo.' } },
        { id: 'plan-src', type: 'script', position: { x: 300, y: 160 }, config: { command: '/usr/bin/printf', args: ['plan=THE PLAN\n'], outputs: ['plan', 'extra'] } },
        { id: 'reader', type: 'text', position: { x: 600, y: 160 }, config: { template: '{{in.plan}}' } },
        { id: 'end', type: 'end', position: { x: 900, y: 160 }, config: {} },
      ],
      edges: [
        { id: 'a', source: 'start', target: 'plan-src' },
        { id: 'b', source: 'plan-src', target: 'reader', targetPort: 'plan' },
        { id: 'c', source: 'reader', target: 'end' },
      ],
    };
    await js(`window.__portRunId = await window.orc.startRun(${JSON.stringify(portDoc)});`);
    await wait(`(await window.orc.getRun(window.__portRunId)).run.status === 'succeeded'`, 'port workflow runs through IPC');
    await check(`(await window.orc.getRun(window.__portRunId)).run.nodes.reader.ports.plan === 'THE PLAN'`, 'the run records the named value the node read');
    const portFile = screenshot.replace(/\.png$/, '-port.json');
    fs.writeFileSync(portFile, JSON.stringify({ ...portDoc, id: 'port-inspection', name: 'Port inspection' }, null, 2));
    const originalPortDialog = dialog.showOpenDialog;
    try {
      dialog.showOpenDialog = (async (_window: unknown, options: Electron.OpenDialogOptions) => {
        if (options.filters?.[0].extensions.join() !== 'json') throw new Error('Workflow import must accept JSON');
        return { canceled: false, filePaths: [portFile] };
      }) as typeof dialog.showOpenDialog;
      await click('[data-testid="nav-rail"] [aria-label="Workflows"]');
      await textClick('[data-panel-id="orc-library"] button', 'Import');
      await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Port inspection'`, 'imported port workflow opens');
    } finally {
      dialog.showOpenDialog = originalPortDialog;
      fs.rmSync(portFile, { force: true });
    }
    const succeededBefore = await js<number>(`return (await window.orc.listRuns()).filter((run) => run.status === 'succeeded').length`);
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'run dialog for the imported port workflow');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`!document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'port workflow launched');
    await wait(`(await window.orc.listRuns()).filter((run) => run.status === 'succeeded').length === ${succeededBefore + 1}`, 'imported port workflow completes');
    await click('[data-node-id="reader"]');
    await press('[data-testid="node-inspector"] [data-node-tab="input"]');
    await wait(`document.querySelector('[data-testid="node-ports-input"] [data-testid="node-port-value"]')?.textContent === 'THE PLAN'`, 'the Input tab lists the named value the node read');
    await check(`document.querySelector('[data-testid="node-ports-input"] [data-testid="node-port-name"]')?.textContent === 'plan' && document.querySelector('[data-testid="node-ports-input"]')?.textContent.includes('from plan-src')`, 'the named input names its port and source');
    await click('[data-node-id="plan-src"]');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await wait(`[...document.querySelectorAll('[data-testid="node-port"]')].some((row) => row.querySelector('[data-testid="node-port-name"]')?.textContent === 'plan' && row.querySelector('[data-testid="node-port-value"]')?.textContent === 'THE PLAN')`, 'the Output tab lists the named value the node published');
    await check(`[...document.querySelectorAll('[data-testid="node-port"]')].some((row) => row.querySelector('[data-testid="node-port-name"]')?.textContent === 'extra' && /published no value/.test(row.textContent ?? ''))`, 'a declared port with no value says so');
    await snap('-port-tabs');
    // Back to the workflow the provider checks below expect, with an agent node selected.
    await pressText('[data-testid="workflow-tab"]', 'Failure example');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'return to the failed workflow after port checks');
    await click('[data-node-id="comments"]');
    await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'node inspector restored after port checks');
    // Provider management uses the real preferences UI and persistent IPC store.
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await textClick('[data-testid="providers-body"] nav button', 'Pi');
    await click('#provider-enabled');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'disabled provider saved');
    await check(`(await window.orc.listProviders()).find(p=>p.id==='pi').enabled===false && (await window.orc.detectProviders()).find(p=>p.id==='pi').version==='Disabled'`, 'disabled provider persists and skips CLI detection');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await press('[data-testid="node-inspector"] [data-node-tab="execution"]');
    const providerChoices = await selectOptions('[data-testid="node-inspector"]', 'Provider');
    await check(`!${JSON.stringify(providerChoices)}.includes('pi')`, 'disabled provider is absent from node choices');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await textClick('[data-testid="providers-body"] nav button', 'Pi');
    await check(`document.querySelector('#provider-enabled').getAttribute('aria-checked')!=='true' && document.querySelector('[data-testid="providers-body"] nav [aria-current="true"]').textContent.includes('Disabled')`, 'disabled provider can still be managed');
    await snap('-provider-disabled');
    await click('#provider-enabled');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'provider re-enabled');
    await check(`(await window.orc.listProviders()).find(p=>p.id==='pi').enabled===true`, 'provider re-enables without recreation');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await textClick('[data-testid="providers-body"] nav button', 'Pi');
    await textClick('[data-testid="providers-body"] [data-testid="provider-pane"] button', 'Remove provider');
    await cancelConfirm();
    await check(`document.querySelector('[data-testid="providers-body"] nav [aria-current="true"]').textContent.includes('Pi')`, 'cancelling provider removal preserves it');
    await textClick('[data-testid="providers-body"] [data-testid="provider-pane"] button', 'Remove provider');
    await acceptConfirm();
    await check(`document.querySelector('[data-testid="providers-body"] nav [aria-current="true"]')`, 'removing provider selects a remaining provider');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'removed provider saved');
    await check(`!(await window.orc.listProviders()).some(p=>p.id==='pi')`, 'removed built-in stays removed after reading the store');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    for (let remaining = BUILTIN_PROVIDERS.length - 1; remaining > 0; remaining--) { await textClick('[data-testid="providers-body"] [data-testid="provider-pane"] button', 'Remove provider'); await acceptConfirm(); }
    await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').textContent.includes('No providers configured')`, 'removing the last provider shows a usable empty state');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'empty provider list saved');
    await check(`(await window.orc.listProviders()).length===0`, 'all providers can be removed');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    const offeredBuiltins = BUILTIN_PROVIDERS.filter((builtin) => builtin.id !== 'custom').length;
    for (const name of ['Claude Code', 'Codex', 'Pi', 'OMP', 'Hermes', 'OpenCode']) {
      await textClick('[data-testid="providers-body"] nav button', '+ Add provider');
      await wait(`!!document.querySelector('[data-testid="providers-add-popover"]')`, `add provider popover opens for ${name}`);
      await click(`[data-testid="providers-add-popover"] button[aria-label="Add ${name}"]`);
    }
    await check(`document.querySelectorAll('[data-testid="providers-body"] nav [data-testid="pname"]').length===${offeredBuiltins}`, 'built-in providers can be added back');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'restored providers saved');
    await check(`(await window.orc.listProviders()).length===${offeredBuiltins}`, 'added provider definitions persist');
    // Dragging reorders the provider list; the saved order drives the default; disabling the first demotes it.
    const dragProvider = (source: string, target: string, below: boolean) => js(`
      const rows = [...document.querySelectorAll('[data-testid="providers-body"] nav li')];
      const src = rows.find((r) => r.textContent.includes(${JSON.stringify(source)}));
      const dst = rows.find((r) => r.textContent.includes(${JSON.stringify(target)}));
      if (!src || !dst) throw new Error('missing provider rows');
      const transfer = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      const rect = dst.getBoundingClientRect();
      const y = rect.top + rect.height * ${below ? '0.75' : '0.25'};
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: y }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: y }));
    `);
    const saveProvidersClick = () => js(`const button=[...document.querySelectorAll('[data-testid="preferences-footer"] button')].find((b) => b.textContent.includes('Save providers')); if (!button) throw new Error('missing Save providers button'); button.click();`);
    const rowOrder = `[...document.querySelectorAll('[data-testid="providers-body"] nav li [data-testid="pname"] > span')].map((el) => el.textContent?.trim() ?? '').join(',')`;
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await dragProvider('Codex', 'Codex', true);
    await check(`[...document.querySelectorAll('[data-testid="preferences-footer"] button')].find((b) => b.textContent.includes('Save providers')).disabled===true`, 'dragging a provider onto its own slot leaves Save disabled');
    await dragProvider('Claude Code', 'Codex', true);
    await wait(`document.querySelector('[data-testid="providers-body"] nav li [data-testid="pname"] > span')?.textContent.trim()==='Codex'`, 'dragging the first provider under the second reorders the list');
    await check(`${rowOrder}==='Codex,Claude Code,Pi,OMP,Hermes,OpenCode'`, 'the reordered provider list keeps every other row in place');
    await saveProvidersClick();
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'reordered providers saved');
    await check(`(await window.orc.listProviders()).map((p) => p.id).join(',')==='codex,claude,pi,omp,hermes,opencode'`, 'the dragged provider order persists in the store');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await check(`${rowOrder}.startsWith('Codex,Claude Code')`, 'the persisted order is shown again after reopening');
    await textClick('[data-testid="providers-body"] nav li button', 'Codex');
    await click('#provider-enabled');
    await wait(`${rowOrder}==='Claude Code,Pi,OMP,Hermes,OpenCode,Codex'`, 'disabling the first provider demotes it under the last enabled one');
    await saveProvidersClick();
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'demoted provider order saved');
    await check(`(await window.orc.listProviders()).map((p) => p.id).join(',')==='claude,pi,omp,hermes,opencode,codex' && (await window.orc.listProviders()).find((p) => p.id==='codex').enabled===false`, 'the demoted provider persists under the last enabled one');
    await check(`!document.querySelector('dialog, [popover]') && !document.querySelector('[popover-open]')`, 'no native dialog or popover elements remain');
    // The provider sections above end on the failure workflow; the selection below needs an agent node.
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await js(`const button=[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')); button.focus(); button.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'keyboard checks start on the demonstration workflow');
    // Workflow settings edits persist immediately, so dirty state comes from a real canvas edit.
    await renameViaSettings('Keyboard shortcuts');
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Saved'`, 'editing the workflow name persists the project');
    await click('[data-node-id="step-1"]');
    await press('[data-testid="node-inspector"] [data-node-tab="execution"]');
    await selectField('[data-testid="node-inspector"]', 'Thinking', 'medium');
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Save'`, 'editing a node marks the project unsaved');
    // Keyboard shortcuts save and launch; an open dialog suppresses them.
    await click('[aria-label="Preferences"]');
    await wait(`document.querySelector('[data-testid="preferences-dialog"][data-state="open"]')`, 'preferences open for the shortcut guard');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['meta'] });
    await new Promise((resolve) => setTimeout(resolve, 400));
    await check(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Save'`, 'Cmd+S is suppressed while a dialog is open');
    await click('[aria-label="Close preferences"]');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences closed for the shortcut test');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['meta'] });
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Saved'`, 'Cmd+S saves the project');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter', modifiers: ['meta'] });
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'Cmd+Enter opens the run dialog');
    await textClick('[data-testid="run-dialog"] [data-testid="dialog-footer"] button', 'Cancel');
    await wait(`!document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'run dialog closes without launching');
    // Global hotkeys: comma opens preferences, b toggles the sidebar, digits pick sidebar modes.
    await check(`!!document.querySelector('[data-testid="library-resize"]')`, 'sidebar starts open before the hotkey checks');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ',', modifiers: ['meta'] });
    await wait(`document.querySelector('[data-testid="preferences-dialog"][data-state="open"]')`, 'Meta+, opens preferences');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await check(`!!document.querySelector('[data-testid="library-resize"]')`, 'Meta+b is suppressed while a dialog is open');
    await click('[aria-label="Close preferences"]');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences closed for the hotkey test');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    await wait(`!document.querySelector('[data-testid="library-resize"]')`, 'Meta+b collapses the sidebar');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    await wait(`!!document.querySelector('[data-testid="library-resize"]')`, 'Meta+b reopens the sidebar');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '2', modifiers: ['meta'] });
    await wait(`document.querySelector('[data-testid="nav-automations"]')?.getAttribute('data-state') === 'active'`, 'Meta+2 activates Automations');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '3', modifiers: ['meta'] });
    await wait(`document.querySelector('[data-testid="nav-nodes"]')?.getAttribute('data-state') === 'active'`, 'Meta+3 activates Nodes');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await renameViaSettings('Plan & build');
    await js(`window.orc.setDirty(false)`);
    console.log('smoke: all project, modal, run, notification, keyboard and desktop layout checks passed');
  } catch (error) { await snap('-failed'); console.error(`smoke renderer errors after "${step}":`, errors); throw error; }
}
