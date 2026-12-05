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
}


