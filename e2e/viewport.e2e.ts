import type { SmokeEnv } from './utils.ts';

type Viewport = { x: number; y: number; zoom: number };

/** The canvas transform as React Flow currently renders it (the viewport div's matrix). */
async function readViewport(env: SmokeEnv): Promise<Viewport | null> {
  return env.js<Viewport | null>(`
    const el = document.querySelector('.react-flow__viewport');
    if (!el) return null;
    const transform = getComputedStyle(el).transform;
    if (!transform || transform === 'none') return { x: 0, y: 0, zoom: 1 };
    const m = new DOMMatrixReadOnly(transform);
    return { x: m.m41, y: m.m42, zoom: m.m11 };
  `);
}

/** Poll until the rendered transform stops changing, so fitView/restore has settled. */
async function stableViewport(env: SmokeEnv, label: string): Promise<Viewport> {
  let last = '';
  let streak = 0;
  for (let i = 0; i < 80; i++) {
    const vp = await readViewport(env);
    const key = vp ? [vp.x, vp.y, vp.zoom].map((n) => n.toFixed(2)).join(',') : 'none';
    if (vp && key === last) {
      streak += 1;
      if (streak >= 2) return vp;
    } else {
      streak = 0;
      last = key;
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new Error(`Canvas viewport never stabilized: ${label}`);
}

/** Whether two viewports are far enough apart to tell whose view is on screen. */
function viewportsDiffer(a: Viewport, b: Viewport): boolean {
  const movedFar = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 20;
  const zoomDiffers = Math.abs(a.zoom - b.zoom) > 0.001;

  return movedFar || zoomDiffers;
}

/** Poll until the canvas shows (close to) the expected viewport — the restore assertion itself. */
async function waitViewportNear(env: SmokeEnv, expected: Viewport, label: string): Promise<Viewport> {
  for (let i = 0; i < 40; i++) {
    const vp = await readViewport(env);

    const nearX = vp !== null && Math.abs(vp.x - expected.x) < 0.5;
    const nearY = vp !== null && Math.abs(vp.y - expected.y) < 0.5;
    const nearZoom = vp !== null && Math.abs(vp.zoom - expected.zoom) < 0.001;

    if (nearX && nearY && nearZoom) return vp;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const actual = await readViewport(env);
  throw new Error(`${label} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

/** Drag the empty canvas area with real mouse events, the way a user pans. */
async function panCanvas(env: SmokeEnv, dx: number, dy: number): Promise<void> {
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

  // sendInputEvent coordinates are window-relative (including the traffic-light
  // area on macOS), while getBoundingClientRect is viewport-relative; subtract
  // the title bar height so the drag lands on the intended pane point.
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

/** Click a workflow tab and wait until it is the selected one. */
async function openTab(env: SmokeEnv, index: number, name: string): Promise<void> {
  // Radix Tabs activates on pointer-down, so dispatch mousedown before click (the same
  // mechanism inspector.e2e.ts uses); a bare click() never reaches onValueChange.
  await env.js(`
    const tab = [...document.querySelectorAll('[data-testid="workflow-tab"]')][${index}];
    if (!tab) throw new Error('missing workflow tab');
    tab.focus();
    tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    tab.click();
  `);
  try {
    await env.wait(
      `document.querySelectorAll('[data-testid="workflow-tab"]')[${index}]?.getAttribute('aria-selected') === 'true'`,
      `${name} workflow tab active`,
    );
  } catch (error) {
    const dump = await env.js<string>(`
      JSON.stringify({
        tabs: [...document.querySelectorAll('[data-testid="workflow-tab"]')].map((t) => ({
          text: t.textContent.trim(),
          selected: t.getAttribute('aria-selected'),
          disabled: t.hasAttribute('disabled'),
        })),
        title: document.querySelector('[data-testid="workflow-title"]')?.textContent ?? null,
        dialog: !!document.querySelector('[role="alertdialog"], [role="dialog"][data-open]'),
      })
    `).catch(() => '(dump failed)');
    console.log(`smoke: openTab(${index}) diagnostics on failure: ${dump}`);
    throw error;
  }
}

/** Open a project straight at one of its workflows via its library card row. */
async function openProjectWorkflow(env: SmokeEnv, projectName: string, workflowName: string): Promise<void> {
  await env.click('[data-testid="nav-rail"] [aria-label="Projects"]');
  await env.js(`
    const card = [...document.querySelectorAll('[data-testid="project-card"]')]
      .find((el) => el.querySelector('[data-testid="project-card-open"]')
        ?.textContent.includes(${JSON.stringify(projectName)}));
    if (!card) throw new Error('missing project card');
    const row = [...card.querySelectorAll('ul li button')]
      .find((el) => el.textContent.includes(${JSON.stringify(workflowName)}));
    if (!row) throw new Error('missing project workflow row');
    row.focus();
    row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    row.click();
  `);
  await env.wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === ${JSON.stringify(workflowName)}`, `${workflowName} workflow open`);
  await env.wait(`document.querySelector('.react-flow__viewport')`, `${workflowName} canvas mounted`);
}

/**
 * Each workflow keeps its own canvas view: panning and zooming one workflow, switching to
 * another, and coming back must restore exactly where the first one was left — not the other
 * workflow's view and not a fresh fit.
 */
export async function runViewport(env: SmokeEnv) {
  const { wait, check, click, snap } = env;

  await wait(`document.querySelectorAll('[data-testid="workflow-tab"]').length >= 2`, 'workflow tabs available');

  // Workflow A: pan and zoom it, and record where it ended up.
  await openTab(env, 0, 'first');
  await wait(`document.querySelector('.react-flow__viewport')`, 'first canvas mounted');
  // A popup left exiting by the previous section can still intercept pane drags
  // while its exit animation runs; wait for it to fully unmount first.
  await wait(`!document.querySelector('[data-slot="alert-dialog-overlay"], [data-slot="dialog-overlay"]')`, 'no popup overlay intercepts the canvas');
  const before = await stableViewport(env, 'first workflow settles');
  await panCanvas(env, 180, 120);
  const panned = await stableViewport(env, 'first workflow after pan');
  await check(`Math.abs(${panned.x} - ${before.x}) + Math.abs(${panned.y} - ${before.y}) > 20`, 'dragging the canvas moves the viewport');
  await click('.react-flow__controls-zoomin');
  await click('.react-flow__controls-zoomin');
  const zoomed = await stableViewport(env, 'first workflow after zoom');
  await check(`${zoomed.zoom} > ${panned.zoom}`, 'the zoom control changes the viewport zoom');
  await snap('-viewport-a');

  // Workflow B: give it a different pan, so the two views cannot be confused.
  await openTab(env, 1, 'second');
  await wait(`document.querySelector('.react-flow__viewport')`, 'second canvas mounted');
  await stableViewport(env, 'second workflow settles');
  await panCanvas(env, -160, 90);
  const second = await stableViewport(env, 'second workflow after pan');

  // Back to workflow A: it must show exactly where it was left.
  await openTab(env, 0, 'first');
  const restored = await waitViewportNear(env, zoomed, 'returning to the first workflow restores its own pan and zoom');
  await check(`${viewportsDiffer(restored, second)}`, 'the restored view is the first workflow view, not the second one');
  await snap('-viewport-b');

  // The same round trip across projects: jumping straight at a project's first workflow must
  // restore that workflow's own view, not the view of the project being left behind.
  await openProjectWorkflow(env, 'Orc demo', 'Plan & build');
  await stableViewport(env, 'demo workflow settles');
  await panCanvas(env, -140, 80);
  const demo = await stableViewport(env, 'demo workflow after pan');

  await openProjectWorkflow(env, 'Named smoke project', 'Smoke echo');
  const projectRestored = await waitViewportNear(env, zoomed, 'switching projects back restores the first workflow pan and zoom');
  await check(`${viewportsDiffer(projectRestored, demo)}`, 'the project-restored view is not the demo workflow view');

  await openProjectWorkflow(env, 'Orc demo', 'Plan & build');
  await waitViewportNear(env, demo, 'switching projects again restores the demo workflow pan');

  await openProjectWorkflow(env, 'Named smoke project', 'Smoke echo');
  await waitViewportNear(env, zoomed, 'the first workflow keeps its view across repeated project switches');
  await click('[data-testid="nav-rail"] [aria-label="Workflows"]');

  // Leave the suite where the later sections expect it: the second workflow open.
  await openTab(env, 1, 'second');
  await wait(`document.querySelector('[data-testid="workflow-title"]')`, 'second workflow canvas ready');
}
