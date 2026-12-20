import type { SmokeEnv } from './utils.ts';


export async function runRuns(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, press, pressText, snap,
  } = env;


    await textClick('[data-testid="canvas-toolbar"] button', 'Save');
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'failure workflow picker');
    await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Failure example')).querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'failure workflow selected');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'failure run dialog');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    // Error toasts stay until dismissed (duration Infinity), so assert about this workflow's toast
    // by its text rather than about whichever error toast happens to be first.
    const failureToast = `[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].some(el=>el.textContent.includes('Failing command'))`;
    await wait(failureToast, 'failure notification');
    await check(failureToast, 'workflow error is actionable');
    await check(`(async()=>{const failed=(await window.orc.listRuns()).find(r=>r.status==='failed');
      const record=await window.orc.getRunRecord(failed.id);
      return record.id===failed.id && record.status==='failed' && !('events' in record);
    })()`, 'performance history reads a failed run without loading logs');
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
    await wait(`(await window.orc.listRuns()).filter(r=>r.status==='succeeded').length === 3`, 'background workflow completes after project switching', 400);
    await check(`document.querySelector('[data-testid="status-label"][data-status="succeeded"]')`, 'run monitor reattaches after switching back');
    await wait(`document.querySelector('[data-testid="running-workflows-trigger"]').textContent.includes('0 running workflows')`, 'global running count clears on completion');
    await js(`const button=[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')); button.focus(); button.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'return to demonstration workflow');
    await click('[data-testid="nav-rail"] [aria-label="Workflows"]');
    await check(`document.querySelector('[data-testid="library-heading"] h2').textContent === 'Workflows' && !document.querySelector('.library-mode')`, 'Workflows has its own sidebar destination');
    await snap('-projects-parallel');
}





export async function runRetryChecks(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, press, pressText, snap, fs, dialog, app, win, screenshot,
  } = env;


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
    // Bare `echo` is a shell builtin, not a Windows binary; on Windows the repair goes through
    // `cmd /d /c "echo {{input}}"` (spawn quotes the single argument, cmd strips the outer quotes).
    await fill('[data-testid="node-inspector"] input[placeholder="npm"]', process.platform === 'win32' ? 'cmd' : '/bin/echo');
    if (process.platform === 'win32') await fill('[data-testid="node-inspector"] textarea', '/d\n/c\necho {{input}}');
    await check(`document.querySelector('[data-node-id="fail"]')`, 'editing a failed command preserves the graph');
    await click('[data-node-id="comments"]');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    // `more` echoes its stdin like `cat`, and ships in System32 on every Windows install.
    await fill('[data-testid="node-inspector"] input[placeholder="/path/to/agent"]', process.platform === 'win32' ? 'more' : '/bin/cat');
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
}

export async function runSerialChecks(env: SmokeEnv) {
  const { js, wait, check, click, snap } = env;

  // The Serial node runs its direct children one after another (never overlapping) and Merge
  // joins them afterwards — exercised end to end through the picker, Run dialog and run record.
  await click('[data-testid="new-workflow-tab"]');
  await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'serial workflow picker');
  await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Serial check')).querySelector('[data-testid="add-workflow"]').click()`);
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Serial check'`, 'serial workflow selected');
  await check(`document.querySelector('[data-node-id="fan"]')?.textContent.includes('Serial')`, 'serial node renders on the canvas with its Serial label');
  // Adding from the picker instantiates the workflow under a fresh id, so identify this run as
  // the succeeded run that was not there before the run started.
  await js(`window.__serialRunIds = (await window.orc.listRuns()).map(r=>r.id)`);
  await click('[data-testid="run-button"]');
  await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'serial run dialog');
  await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
  await wait(`(await window.orc.listRuns()).some(r=>r.status==='succeeded' && !window.__serialRunIds.includes(r.id))`, 'serial workflow run succeeds');
  await check(`(async () => { const id=(await window.orc.listRuns()).find(r=>r.status==='succeeded' && !window.__serialRunIds.includes(r.id)).id; const { run } = await window.orc.getRun(id); const { a, b, join } = run.nodes; return Date.parse(b.startedAt) >= Date.parse(a.finishedAt) && join.outputs.text.includes('## From Alpha wait') && join.outputs.text.includes('## From Beta wait') && join.outputs.text.includes('serial smoke'); })()`, 'serial children did not overlap and merge joined both branches');
  await snap('-serial');
}


