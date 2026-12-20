import path from 'node:path';
import type { SmokeEnv } from './utils.ts';


export async function runWorkflows(env: SmokeEnv) {
  const {
    js, wait, check, click, fill, press, pressText, snap, os, fs, dialog, win, selectField,
  } = env;


    await click('[data-testid="workspace-empty"] [data-testid="empty-cta"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'workflow picker');
    await snap('-workflows');
    // Inspect: the card's click target opens a read-only graph preview stacked over the picker.
    await js(`const card=[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Smoke echo')); window.__smokeNodeBadge=card.textContent.match(/\\d+ nodes/)?.[0]; card.querySelector('[data-testid="workflow-inspect"]').click();`);
    await wait(`document.querySelector('[data-testid="workflow-preview"][data-state="open"]')`, 'workflow preview opens over the picker');
    await check(`(() => { const p=document.querySelector('[data-testid="workflow-preview"]'); return !!p.querySelector('.react-flow') && p.querySelectorAll('.react-flow__node').length>0 && p.textContent.includes(window.__smokeNodeBadge) && p.textContent.includes('connections'); })()`, 'preview renders the template graph with a matching node count');
    await pressText('[data-testid="workflow-preview"] [data-testid="dialog-footer"] button', 'Close');
    await wait(`!document.querySelector('[data-testid="workflow-preview"][data-state="open"]')`, 'workflow preview closes');
    await js(`const card = [...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Smoke echo')); card.querySelector('[data-testid="add-workflow"]').click();`);
    await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'new template opens workflow settings');
    await check(`document.querySelector('[data-workflow-tab="general"]')?.getAttribute('aria-selected')==='true' && !!document.querySelector('[aria-label="Default node timeout seconds"]')`, 'General has title, description and timeout');
    await press('[data-workflow-tab="provider"]');
    await check(`!!document.querySelector('[aria-label="Default provider"]') && !!document.querySelector('[aria-label="Default model"]') && !!document.querySelector('[aria-label="Default thinking"]')`, 'Provider has default provider, model and thinking');
    await press('[data-workflow-tab="execution"]');
    await wait(`document.querySelector('[data-testid="execution-settings"]')`, 'execution controls visible');
    await click('[data-testid="isolate-worktree"]');
    await click('[data-testid="strict-budget"]');
    await fill('[aria-label="Token limit"]', '24000');
    await press('[data-workflow-tab="history"]');
    await wait(`document.querySelector('[data-testid="run-performance"]')`, 'run performance opens');
    await press('[data-workflow-tab="execution"]');
    await check(`document.querySelector('[aria-label="Token limit"]').value === '24000'`, 'run limit retained across tabs');
    for (const id of ['isolate-worktree','strict-budget']) {
      await check(`document.querySelector('[data-testid="${id}"]').checked`, id+' retained across tabs');
      await click(`[data-testid="${id}"]`);
    }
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
    await wait(`document.querySelectorAll('[data-testid="run-inputs"] textarea').length === 1 && document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]').length === 2`, 'the ask textarea and both file path inputs render');
    // {{fileRead:Spec}} and {{filePath:Notes}} both collect a path in the dialog; the run reads the
    // {{fileRead}} file's contents. Stub the native open dialog to pick the fixture file.
    const pickedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-pick-'));
    const pickedFile = path.join(pickedDir, 'spec.md');
    const pickedContents = 'SPEC FILE CONTENTS literal {{project.cwd}} and {{bogusRef}} and ${{ github.sha }} end';
    fs.writeFileSync(pickedFile, pickedContents);
    const originalOpen = dialog.showOpenDialog;
    // Type into the {{filePath}} input first: a cancelled or empty pick must never wipe a typed answer.
    const setFilePath = (index: number, value: string) => js(`const el=document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[${index}]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true}));`);
    // The stub resolves instantly, but the IPC round-trip and React state settle asynchronously; give the
    // picker handler time to act before asserting that a no-op pick changed nothing.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
    await setFilePath(1, 'typed notes path');
    try {
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
      await click('[data-testid="run-dialog"] [data-testid="pick-file-button"]');
      await settle();
      await check(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[1].value === 'typed notes path' && !document.querySelector('[data-testid="run-dialog"] p[role="alert"]')`, 'cancelling the picker preserves the typed path and shows no error');
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [] })) as typeof dialog.showOpenDialog;
      await click('[data-testid="run-dialog"] [data-testid="pick-file-button"]');
      await settle();
      await check(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[1].value === 'typed notes path'`, 'an empty pick preserves the typed path');
      await setFilePath(1, '');
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [pickedFile] })) as typeof dialog.showOpenDialog;
      await click('[data-testid="run-dialog"] [data-testid="pick-file-read-button"]');
      await wait(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[0]?.value === ${JSON.stringify(pickedFile)}`, 'file read fills its input with the picked path, not the contents');
      // Overwrite guard: picking again over a non-empty answer must confirm first; Cancel keeps the text.
      await click('[data-testid="run-dialog"] [data-testid="pick-file-read-button"]');
      await wait(`document.querySelector('[data-testid="confirm-dialog"]')`, 'the overwrite confirmation appears');
      await click('[data-testid="confirm-dialog"] button:not([data-testid="confirm-accept"])');
      await wait(`!document.querySelector('[data-testid="confirm-dialog"]') && document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[0]?.value === ${JSON.stringify(pickedFile)}`, 'cancel keeps the picked path');
      await click('[data-testid="run-dialog"] [data-testid="pick-file-button"]');
      await wait(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[1]?.value === ${JSON.stringify(pickedFile)}`, 'file path fills the run input');
    } finally {
      dialog.showOpenDialog = originalOpen;
    }
    await fill('[data-testid="run-inputs"] textarea', 'workflow input');
    // The choice inputs: {{chooseOne}} with up to five options renders as a radio group, longer lists
    // as a dropdown, and {{chooseMany}} as a checkbox list. Options show labels and store values —
    // drive them through the label, the way a person does.
    const clickOption = (testId: string, label: string) => js(`const el=[...document.querySelectorAll('[data-testid="run-dialog"] [data-testid="${testId}"] label')].find((item)=>item.textContent===${JSON.stringify(label)}); if(!el) throw new Error('missing option '+${JSON.stringify(label)}); document.getElementById(el.htmlFor).click();`);
    await check(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="choose-one"] [role="radio"]').length === 3 && document.querySelectorAll('[data-testid="run-dialog"] [data-testid="choose-one"] [role="combobox"]').length === 1 && document.querySelectorAll('[data-testid="run-dialog"] [data-testid="choose-many"] [role="checkbox"]').length === 2`, 'choice inputs render as a radio group, a dropdown and a checkbox list');
    await clickOption('choose-one', 'Python');
    await selectField('[data-testid="run-dialog"]', 'Language', 'Golang');
    await clickOption('choose-many', 'Unit tests');
    await clickOption('choose-many', 'End-to-end');
    await wait(`[...document.querySelectorAll('[data-testid="run-dialog"] [role="radio"]')].some((el)=>el.getAttribute('aria-checked')==='true') && [...document.querySelectorAll('[data-testid="run-dialog"] [data-testid="choose-many"] [role="checkbox"]')].filter((el)=>el.getAttribute('aria-checked')==='true').length === 2`, 'the picked options stay checked');
    await snap('-run-inputs');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`!document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'launch completed');
    await wait(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 1`, 'run completes');
    await wait(`[...document.querySelectorAll('[data-sonner-toast][data-type="success"]')].filter(n=>n.textContent.includes('completed')).length === 1`, 'completion notification');
    await check(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 1`, 'workflow instance ran successfully through IPC');
    await check(`(await (async()=>{const runs=await window.orc.listRuns(); const projects=await window.orc.listProjects(); return (await Promise.all(runs.map(async(r)=>{const {run}=await window.orc.getRun(r.id); const project=projects.find(p=>p.workflows.some(w=>w.id===run.workflowId)); return !!project && run.snapshot.cwd===project.cwd && run.nodes.echo.outputs.text.includes('workflow input');}))).every(Boolean);})())`, 'run uses the project folder and its run input');
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.nodes.echo.outputs.text.includes('SPEC FILE CONTENTS'))`, 'the read file contents reach the run');
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.nodes.echo.outputs.text.includes(${JSON.stringify(pickedContents)}))`, 'template-looking text inside the picked file reaches the run verbatim');
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.nodes.echo.outputs.text.includes(${JSON.stringify(pickedFile)}))`, 'the picked file path reaches the run');
    // Round-trip of the choice syntax: the dialog stored option VALUES (never labels), joined ", "
    // for the multi-choice, and the [var] segments saved them for the whole run.
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.snapshot.runInputs?.Stack==='py' && run.snapshot.runInputs?.Language==='go' && run.snapshot.runInputs?.Tests==='unit, e2e')`, 'choice answers store the option values, not the displayed labels');
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.snapshot.runVars?.stack==='py' && run.snapshot.runVars?.lang==='go' && run.snapshot.runVars?.tests==='unit, e2e')`, 'choice answers save as {{vars}} for the whole run');
    await check(`(await Promise.all((await window.orc.listRuns()).map(r=>window.orc.getRun(r.id)))).every(({run})=>run.nodes.echo.outputs.text.includes('unit, e2e') && !run.nodes.echo.outputs.text.includes('Golang'))`, 'the stored values reach the run and the labels do not');
    fs.rmSync(pickedDir, { recursive: true, force: true });
    await snap('-success');
    await pressText('[data-testid="activity-tabs"] button', 'Files');
    await wait(`document.querySelector('[data-testid="activity-panel"] [aria-label="Run artifacts"] [data-testid="run-artifact"]')`, 'Files tab lists run artifacts');
    await check(`['manifest.json', 'echo.md', 'start.md'].every((name) => document.querySelector('[data-testid="activity-panel"] [aria-label="Run artifacts"]').textContent.includes(name))`, 'artifacts include the manifest, the task and each producing node');
    await snap('-artifacts');
    await pressText('[data-testid="activity-tabs"] button', 'Run history');
    await check(`document.querySelectorAll('[data-testid="run-history-item"]').length === 1`, 'project run history contains the instance');
    // Collapsing the panel hides every tab highlight, expanding restores the selected tab, and a
    // tab click while collapsed both selects it and expands the panel.
    await click('[aria-label="Collapse activity panel"]');
    await check(`document.querySelectorAll('[data-testid="activity-tabs"] button[data-state="active"]').length === 0`, 'a collapsed activity panel highlights no tab');
    await click('[aria-label="Expand activity panel"]');
    await check(`document.querySelector('[data-testid="activity-tabs"] button[data-state="active"]')?.textContent.includes('Run history')`, 'expanding the panel restores the selected tab');
    await click('[aria-label="Collapse activity panel"]');
    await pressText('[data-testid="activity-tabs"] button', 'Files');
    await check(`document.querySelector('[aria-label="Collapse activity panel"]') !== null && document.querySelector('[data-testid="activity-tabs"] button[data-state="active"]')?.textContent.includes('Files')`, 'clicking a tab while collapsed selects it and expands the panel');
    // A {{fileRead}} answer that names no readable file fails at run start: the dialog shows the cause,
    // stripped of the Electron RPC envelope, and no answer changes. The failure happens before a run record
    // exists, so the run history stays at one.
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'the run dialog reopens for the failure case');
    await wait(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]').length === 2`, 'the reopened dialog renders the file inputs');
    await setFilePath(0, './definitely-missing.md');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="run-dialog"] p[role="alert"]')`, 'the read failure surfaces inside the dialog');
    await check(`(() => { const alerts=[...document.querySelectorAll('[data-testid="run-dialog"] p[role="alert"]')]; return alerts.some(a=>{ const t=a.textContent ?? ''; return t.includes('cannot find') && t.includes('Spec') && !t.includes('Error invoking remote method'); }); })()`, 'the alert names the missing file and strips the RPC envelope');
    await check(`document.querySelectorAll('[data-testid="run-dialog"] [data-testid="file-path"]')[0].value === './definitely-missing.md'`, 'the failed run changes no answer');
    await pressText('[data-testid="run-dialog"] [data-testid="dialog-footer"] button', 'Cancel');
    await wait(`!document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'the run dialog closes after the failure');
    // Blank workflow: the picker's Blank workflow button builds the start→end template in code
    // (regression: it used to look up the retired template-blank catalog entry and fail with a toast).
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'picker for the blank workflow');
    await pressText('[data-testid="workflow-picker"] button', 'Blank workflow');
    await wait(`!document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'blank workflow picker closes');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Blank workflow'`, 'blank workflow instance opens');
    await check(`document.querySelectorAll('[data-testid="workflow-tab"]').length === 3`, 'blank workflow adds a third tab');
    await wait(`document.querySelectorAll('[data-testid="canvas-drop"] .react-flow__node').length === 2`, 'blank workflow canvas shows the start and end nodes');
    // Return to the smoke echo workflow so later sections see the canvas they expect.
    await pressText('[data-testid="workflow-tab"]', 'Smoke echo (2)');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Smoke echo (2)'`, 'smoke echo workflow is open again');
}


