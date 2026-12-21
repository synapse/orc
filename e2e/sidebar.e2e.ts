import type { SmokeEnv } from './utils.ts';


export async function runSidebar(env: SmokeEnv) {
  const {
    js, wait, check, click, focusWidget, app, win,
  } = env;


    // Keyboard resizing updates and persists both splitters. The shadcn Resizable handles report
    // percentage progress; the pixel contract lives in the on-screen width and localStorage keys.
    // Keyboard events need the window to own OS focus; the smoke can run while another app is frontmost.
    app.focus({ steal: true });
    win.focus();
    await focusWidget('[aria-label="Resize library panel"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' });
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-library"]').getBoundingClientRect().width - 320) <= 2`, 'keyboard resize');
    await check(`localStorage.getItem('orc-library-width') === '320'`, 'panel resize persists');
    // Window chrome differs per platform, so the panel height drifts with the frame geometry;
    // the step is measured relative to the height before the key press instead of an absolute target.
    // Wait for the height to settle first so the baseline is not read mid-layout.
    const activityHeight = () => js<number>(`return document.querySelector('[data-panel-id="orc-activity-panel"]').getBoundingClientRect().height;`);
    let activityBefore = await activityHeight();
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const next = await activityHeight();
      if (Math.abs(next - activityBefore) < 0.01) break;
      activityBefore = next;
    }
    await focusWidget('[aria-label="Resize activity panel"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Up' });
    await wait(`Math.abs(document.querySelector('[data-panel-id="orc-activity-panel"]').getBoundingClientRect().height - (${activityBefore} + 20)) <= 2`, 'activity panel resizes with the keyboard');
    // Poll rather than check once: the resize and the storage write commit in the same frame, but
    // a one-shot read can still land between them on a slow frame.
    await wait(`Math.abs(Number(localStorage.getItem('orc-activity-height')) - (${activityBefore} + 20)) <= 2`, 'activity height persists under orc-activity-height');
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
    // Every sidebar section must let its ScrollArea span the full pane width so the scrollbar
    // touches the sidebar edge; the list padding lives inside the scroller instead. The sweep
    // runs only after the final restore above: a collapsed panel makes both right edges
    // coincide and the flush check would pass vacuously.
    // Automations renders no ScrollArea in its empty state, and useAutomations re-lists only on
    // mount, so seed the automation before entering the pane and delete it before returning.
    const demo = await js<{ id: string; workflowId: string } | null>(`const project = (await window.orc.listProjects()).find((p) => p.name === 'Orc demo'); return project && project.workflows.length ? { id: project.id, workflowId: project.workflows[0].id } : null;`);
    if (!demo) throw new Error('expected the seeded demo project with a workflow');
    const automationId = await js<string>(`const automation = await window.orc.saveAutomation({ title: 'Smoke geometry sweep', workflowId: ${JSON.stringify(demo.workflowId)}, projectId: ${JSON.stringify(demo.id)}, timing: { kind: 'every', everySeconds: 3600 }, active: false }); return automation.id;`);
    try {
      for (const label of ['Workflows', 'Automations', 'Nodes library', 'Skills library', 'Projects']) {
        await click(`[data-testid="nav-rail"] [aria-label="${label}"]`);
        await wait(`document.querySelector('.library-pane [data-slot="scroll-area"]')`, `${label} renders a scroll area`);
        await check(`Math.abs(document.querySelector('.library-pane [data-slot="scroll-area"]').getBoundingClientRect().right - document.querySelector('.library-pane').getBoundingClientRect().right) <= 1`, `${label} scroll area reaches the pane's right edge`);
      }
    } finally {
      await js(`await window.orc.deleteAutomation(${JSON.stringify(automationId)})`);
    }
}


