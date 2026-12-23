import type { SmokeEnv } from './utils.ts';

/** Whether the canvas is centred on the wait node at zoom 1. */
const WAIT_NODE_CENTERED = `(() => {
  const vp = document.querySelector('.react-flow__viewport');
  const node = document.querySelector('[data-node-id="wait"]');
  const canvas = document.querySelector('[data-testid="canvas-drop"]');
  if (!vp || !node || !canvas) return false;
  const m = new DOMMatrixReadOnly(getComputedStyle(vp).transform);
  if (Math.abs(m.m11 - 1) > 0.02) return false;
  const n = node.getBoundingClientRect();
  const c = canvas.getBoundingClientRect();
  return Math.abs((n.left + n.right) / 2 - (c.left + c.right) / 2) < 40 && Math.abs((n.top + n.bottom) / 2 - (c.top + c.bottom) / 2) < 40;
})()`;

/** Drag the empty canvas with real mouse input, like a user panning. */
async function panCanvas(env: SmokeEnv, dx: number, dy: number) {
  const start = await env.js<{ x: number; y: number } | null>(`
    const pane = document.querySelector('.react-flow__pane');
    if (!pane) return null;
    const bounds = pane.getBoundingClientRect();
    const blockers = [...document.querySelectorAll('.react-flow__node, .react-flow__edge, .react-flow__controls, .react-flow__minimap')]
      .map((el) => el.getBoundingClientRect());
    const blocked = (x, y) => blockers.some((r) =>
      x >= r.left - 12 && x <= r.right + 12 && y >= r.top - 12 && y <= r.bottom + 12);
    for (let fy = 0.08; fy <= 0.92; fy += 0.07) {
      for (let fx = 0.08; fx <= 0.92; fx += 0.07) {
        const x = bounds.x + bounds.width * fx;
        const y = bounds.y + bounds.height * fy;
        if (!blocked(x, y) && !blocked(x + ${dx}, y + ${dy})) return { x, y };
      }
    }
    return null;
  `);
  if (!start) throw new Error('No empty canvas area to pan from');

  // sendInputEvent coordinates are window-relative (including the traffic-light area on macOS),
  // while getBoundingClientRect is viewport-relative; subtract the title bar height.
  const titleBarHeight = await env.js<number>(`return Math.round((window.outerHeight - window.innerHeight) / (window.devicePixelRatio || 1));`);
  const wc = env.win.webContents;
  wc.sendInputEvent({ type: 'mouseMove', x: start.x, y: start.y - titleBarHeight });
  wc.sendInputEvent({ type: 'mouseDown', x: start.x, y: start.y - titleBarHeight, button: 'left', clickCount: 1 });
  for (let step = 1; step <= 8; step++) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    wc.sendInputEvent({ type: 'mouseMove', x: start.x + (dx * step) / 8, y: start.y - titleBarHeight + (dy * step) / 8 });
  }
  await new Promise((resolve) => setTimeout(resolve, 16));
  wc.sendInputEvent({ type: 'mouseUp', x: start.x + dx, y: start.y - titleBarHeight + dy, button: 'left', clickCount: 1 });
}

/** Wait until the canvas stops moving (the initial fitView or a control animation). */
async function settleViewport(env: SmokeEnv) {
  let last = '';
  let stable = 0;
  for (let i = 0; i < 60; i++) {
    const transform = await env.js<string>(`return getComputedStyle(document.querySelector('.react-flow__viewport')).transform`);
    if (transform === last) {
      if (++stable >= 3) return;
    } else {
      last = transform;
      stable = 0;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error('Canvas viewport never settled');
}

/**
 * The "Follow running node" preference pans/zooms the canvas to a newly running node, the
 * extra canvas control button focuses the running node on demand while a run is active, and selecting a running
 * node swaps the floating bar's Delete for Stop (then Start again).
 * Uses the seeded Background wait workflow: a single `wait` script node sleeping ~5s, so the
 * running window is long enough to assert the viewport and the stop flow deterministically.
 */
export async function runRunningNodeFocus(env: SmokeEnv) {
  const { js, wait, check, click, pressText, snap } = env;

  /** Whether a run started by this scenario has a node matching the predicate. */
  const newRunMatches = (predicate: string) => `(await (async () => {
    const before = window.__focusRunIds ?? [];
    for (const summary of await window.orc.listRuns()) {
      if (before.includes(summary.id)) continue;
      const { run } = await window.orc.getRun(summary.id);
      if (${predicate}) return true;
    }
    return false;
  })())`;

  // Follow running node defaults off; enable it and confirm it persists across reopening.
  await click('[aria-label="Preferences"]');
  await wait(`document.querySelector('[data-testid="preferences-dialog"][data-open]')`, 'preferences open for follow-running-node');
  await click('#preferences-interface-tab');
  await wait(`document.querySelector('#preferences-interface-tab').getAttribute('aria-selected')==='true'`, 'Interface section opens for follow-running-node');
  await wait(`document.querySelector('[data-testid="interface-focus-running-node"]')?.getAttribute('aria-checked')==='false'`, 'follow running node defaults off');
  await click('[data-testid="interface-focus-running-node"]');
  await wait(`document.querySelector('[data-testid="interface-focus-running-node"]').getAttribute('aria-checked')==='true'`, 'follow running node can be enabled');
  await click('[aria-label="Close preferences"]');
  await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences close after enabling follow');
  await click('[aria-label="Preferences"]');
  await click('#preferences-interface-tab');
  await wait(`(await window.orc.getInterfacePreferences()).focusRunningNode===true && document.querySelector('[data-testid="interface-focus-running-node"]').getAttribute('aria-checked')==='true'`, 'follow running node persists across reopening preferences');
  await click('[aria-label="Close preferences"]');
  await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences close before starting the follow run');

  // Add a fresh Background wait copy and run it; the wait node sleeps ~5s.
  await click('[data-testid="new-workflow-tab"]');
  await wait(`document.querySelector('[data-testid="workflow-picker"][data-open]')`, 'follow-running-node workflow picker');
  await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el => el.textContent.includes('Background wait')).querySelector('[data-testid="add-workflow"]').click()`);
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim().startsWith('Background wait')`, 'follow-running-node Background wait open');
  // Adding a template also opens Workflow settings; a modal blocks the canvas pan below.
  await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'follow-running-node settings dialog');
  await pressText('[data-testid="dialog"] button', 'Cancel');
  await wait(`!document.querySelector('[data-testid="dialog"][data-open]')`, 'follow-running-node settings dialog closes');
  await wait(`!!document.querySelector('[data-node-id="wait"]')`, 'follow-running-node wait node rendered');
  // The focus control is absent while the workflow is idle; only the three standard controls show.
  await wait(`!document.querySelector('[aria-label="Focus running node"]')`, 'focus-running control is hidden when idle');
  await check(`(() => {
    const buttons = [...document.querySelectorAll('.react-flow__controls-button')];
    return buttons.length === 3 && buttons.every((button) => button.getAttribute('aria-label') !== 'Focus running node');
  })()`, 'idle controls show only zoom and fit');

  // The automatic fit centres the middle node (wait) already, so pan the canvas away first:
  // only the follow behaviour can bring it back to the middle.
  await settleViewport(env);
  await panCanvas(env, 320, 120);
  await wait(`!(${WAIT_NODE_CENTERED})`, 'canvas pan moves the wait node off-centre');

  // The preceding preferences scenario starts a Background-wait run too; wait for the project
  // to be idle before starting our own (main refuses overlapping runs in one folder).
  await wait(`(await (async () => {
    const name = document.querySelector('[data-testid="project-name"]');
    if (!name?.dataset.projectId) return false;
    const project = await window.orc.getProject(name.dataset.projectId);
    const ids = new Set(project.workflows.map((workflow) => workflow.id));
    const runs = await window.orc.listRuns();
    return runs.every((run) => !ids.has(run.workflowId) || run.status !== 'running');
  })())`, 'the preceding project run has finished');
  await js(`window.__focusRunIds = (await window.orc.listRuns()).map((run) => run.id)`);
  await wait(`!!document.querySelector('[data-testid="run-button"]') && !document.querySelector('[data-testid="run-button"]').disabled`, 'follow-running-node run button is enabled');
  // Click on each poll until the dialog exists: a click can land while busy flips true for a tick.
  await wait(`(() => {
    if (document.querySelector('[data-testid="run-dialog"][data-open]')) return true;
    const button = document.querySelector('[data-testid="run-button"]');
    if (!button || button.disabled) return false;
    button.click();
    return false;
  })()`, 'follow-running-node run setup');
  await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
  await wait(newRunMatches(`run.nodes.wait?.status === 'running'`), 'wait node is running');
  await wait(`!!document.querySelector('[aria-label="Focus running node"]') && !document.querySelector('[aria-label="Focus running node"]').disabled`, 'focus-running control enables while a node runs');
  await check(`(() => {
    const buttons = [...document.querySelectorAll('.react-flow__controls-button')];
    return buttons.length === 4 && buttons[3].getAttribute('aria-label') === 'Focus running node';
  })()`, 'the focus control is the fourth canvas control button while the workflow runs');

  // Auto-focus centres the running node at zoom 1 without selecting it.
  await wait(WAIT_NODE_CENTERED, 'follow running node pans and zooms to the newly running wait node');
  await check(`!document.querySelector('[data-testid="canvas-node"][data-selected="true"]')`, 'auto-focus does not select the running node');
  await snap('-follow-running-node');

  // A re-render while the same turn is running must not re-focus: zoom away, then select the node.
  await click('.react-flow__controls-zoomout');
  await click('.react-flow__controls-zoomout');
  await wait(`(() => { const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform); return Math.abs(m.m11 - 1) > 0.02; })()`, 'zoom-out moves the viewport away from zoom 1');
  await click('[data-node-id="wait"]');
  await wait(`document.querySelector('[data-testid="canvas-node"][data-selected="true"]')?.getAttribute('data-node-id') === 'wait'`, 'running wait node is selected');
  await check(`(() => { const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')).transform); return Math.abs(m.m11 - 1) > 0.02; })()`, 'selecting the running node does not trigger another auto-focus');

  // Selecting the running node swaps Delete for Stop in the floating bar.
  await wait(`!!document.querySelector('[aria-label="Stop running node"]') && !document.querySelector('[aria-label="Delete selected node"]')`, 'running node shows Stop instead of Delete');
  await check(`!!document.querySelector('[aria-label="Duplicate selected node"]')`, 'Duplicate stays visible for a running node');

  // Stop pauses only this node; the same bar then offers Start again.
  await click('[aria-label="Stop running node"]');
  await wait(newRunMatches(`run.nodes.wait?.waiting?.kind === 'stopped'`), 'stop pauses the wait node in place');
  await wait(`!!document.querySelector('[aria-label="Start again"]') && !document.querySelector('[aria-label="Stop running node"]')`, 'stopped node shows Start again instead of Stop');

  // Start again resumes only this node, then the fourth control centres it on demand.
  await click('[aria-label="Start again"]');
  await wait(newRunMatches(`run.nodes.wait?.status === 'running'`), 'start again resumes the wait node');
  await wait(`!!document.querySelector('[aria-label="Stop running node"]') && !document.querySelector('[aria-label="Start again"]')`, 'the resumed node shows Stop again');
  await click('[aria-label="Focus running node"]');
  await wait(WAIT_NODE_CENTERED, 'the fourth control pans and zooms to the running node at zoom 1');
  await wait(newRunMatches(`run.status === 'succeeded' && run.nodes.wait?.status === 'succeeded'`), 'resumed run completes', 150);
  await wait(`!document.querySelector('[aria-label="Focus running node"]')`, 'focus-running control hides when the workflow finishes');
  await check(`document.querySelectorAll('.react-flow__controls-button').length === 3`, 'finished controls show only zoom and fit');

  // Restore the default so later scenarios see follow-running-node off.
  await click('[aria-label="Preferences"]');
  await click('#preferences-interface-tab');
  await wait(`document.querySelector('[data-testid="interface-focus-running-node"]').getAttribute('aria-checked')==='true'`, 'follow running node still on before restoring default');
  await click('[data-testid="interface-focus-running-node"]');
  await click('[aria-label="Close preferences"]');
  await wait(`!(await window.orc.getInterfacePreferences()).focusRunningNode`, 'follow running node restored to off');
}
