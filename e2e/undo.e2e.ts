import type { SmokeEnv } from './utils.ts';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runUndo(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, press, win,
  } = env;

  // The hotkey checks end on the demo project. Opening a second workflow and switching back
  // gives a fresh open(), so the undo history starts empty regardless of what ran before.
  await click('[data-testid="nav-rail"] [aria-label="Projects"]');
  await js(`const button=[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')); button.focus(); button.click();`);
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'undo checks start on the demonstration project');
  await click('[data-testid="new-workflow-tab"]');
  await wait(`document.querySelector('[data-testid="workflow-picker"][data-open]')`, 'workflow picker opens');
  await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Failure example')).querySelector('[data-testid="add-workflow"]').click();`);
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'a second workflow is added');
  // Adding from the picker opens the new workflow's settings dialog; close it so the hotkeys are live.
  await click('[aria-label="Close dialog"]');
  await wait(`!document.querySelector('[role="dialog"][data-open]')`, 'the settings dialog is closed before the hotkey checks');
  await textClick('[data-testid="workflow-tab"]', 'Plan & build');
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'back on the demonstration workflow with a fresh history');

  // Empty history: both buttons are disabled and the hotkey does nothing.
  await check(`document.querySelector('[data-testid="undo-button"]')?.disabled === true`, 'undo is disabled with an empty history');
  await check(`document.querySelector('[data-testid="redo-button"]')?.disabled === true`, 'redo is disabled with an empty future');
  const nodesBefore = await js<number>(`return document.querySelectorAll('[data-testid="canvas-node"]').length`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await sleep(300);
  await check(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore}`, 'Meta+Z is inert with an empty history');

  // An inspector data edit is one undo step; undo reverts the field to its original value
  // (the planner template carries a description, so revert-to-original, not revert-to-empty).
  const descriptionSelector = '[data-testid="node-inspector"] input[placeholder="What does this node do?"]';
  await click('[data-node-id="step-1"]');
  await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
  await wait(`document.querySelector(${JSON.stringify(descriptionSelector)})`, 'the inspector description field');
  const descriptionBefore = await js<string>(`return document.querySelector(${JSON.stringify(descriptionSelector)})?.value ?? ''`);
  await fill(descriptionSelector, 'Undo check description');
  await wait(`document.querySelector(${JSON.stringify(descriptionSelector)})?.value === 'Undo check description'`, 'the inspector edit sets the description');
  await check(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Save'`, 'an inspector edit marks the workflow dirty');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await wait(`document.querySelector('[data-testid="undo-button"]')?.disabled === true`, 'Meta+Z exhausts the inspector edit');
  await click('[data-node-id="step-1"]');
  await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
  await wait(`document.querySelector(${JSON.stringify(descriptionSelector)})?.value === ${JSON.stringify(descriptionBefore)}`, 'Meta+Z reverts the inspector edit');

  // Deleting a node is one undo step: the node and its wires come back together.
  await click('[data-node-id="step-1"]');
  await wait(`!!document.querySelector('[aria-label="Delete selected node"]')`, 'the selected node offers deletion');
  await click('[aria-label="Delete selected node"]');
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore - 1}`, 'delete removes the node');
  await check(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Save'`, 'delete marks the workflow dirty');
  await check(`document.querySelector('[data-testid="undo-button"]')?.disabled === false`, 'undo becomes available after an edit');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore}`, 'Meta+Z restores the deleted node');
  await check(`document.querySelector('[data-testid="undo-button"]')?.disabled === true`, 'undo is exhausted after a single step');
  await check(`document.querySelector('[data-testid="redo-button"]')?.disabled === false`, 'redo becomes available after undo');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Y', modifiers: ['meta'] });
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore - 1}`, 'Meta+Y re-applies the delete');
  await click('[data-testid="undo-button"]');
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore}`, 'the toolbar undo button restores the node');

  // Dragging records the position from before the drag: one step, collision fix included.
  await click('[data-node-id="step-1"]');
  const drag = await js<{ x: number; y: number; transform: string } | null>(`
    const node=document.querySelector('[data-node-id="step-1"]');
    if(!node) return null;
    const wrapper=node.closest('.react-flow__node');
    const header=node.querySelector('.node-header');
    const hb=header ? header.getBoundingClientRect() : node.getBoundingClientRect();
    let point=null;
    for (let fx=0.15; fx<=0.7 && !point; fx+=0.1) {
      const x=hb.x+hb.width*fx, y=hb.y+hb.height/2;
      const el=document.elementFromPoint(x,y);
      if (el && !el.closest('.nodrag')) point={x,y};
    }
    if(!point) return null;
    return { x: point.x, y: point.y, transform: wrapper ? wrapper.style.transform : '' };`);
  if (!drag) throw new Error('no draggable point on the node header');
  // sendInputEvent coordinates are window-relative (traffic-light area included on macOS),
  // while getBoundingClientRect is viewport-relative; subtract the title bar height.
  const titleBarHeight = await js<number>(`return Math.round((window.outerHeight - window.innerHeight) / (window.devicePixelRatio || 1));`);
  const y0 = drag.y - titleBarHeight;
  win.webContents.sendInputEvent({ type: 'mouseMove', x: drag.x, y: y0 });
  win.webContents.sendInputEvent({ type: 'mouseDown', x: drag.x, y: y0, button: 'left', clickCount: 1 });
  for (let step = 1; step <= 8; step++) {
    await sleep(16);
    win.webContents.sendInputEvent({ type: 'mouseMove', x: drag.x + (120 * step) / 8, y: y0 + (80 * step) / 8 });
  }
  await sleep(16);
  win.webContents.sendInputEvent({ type: 'mouseUp', x: drag.x + 120, y: y0 + 80, button: 'left', clickCount: 1 });
  await wait(`(() => { const wrapper=document.querySelector('[data-node-id="step-1"]')?.closest('.react-flow__node'); return !!wrapper && wrapper.style.transform !== ${JSON.stringify(drag.transform)}; })()`, 'drag moves the node');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await wait(`(() => { const wrapper=document.querySelector('[data-node-id="step-1"]')?.closest('.react-flow__node'); return !!wrapper && wrapper.style.transform === ${JSON.stringify(drag.transform)}; })()`, 'Meta+Z restores the pre-drag position');

  // Deleting a connection is undoable too.
  const edgesBefore = await js<number>(`return document.querySelectorAll('[data-testid="edge-path"]').length`);
  await check(`document.querySelectorAll('[data-testid="edge-path"]').length > 0`, 'the workflow has connections to undo');
  await js(`const el=document.querySelector('[data-testid="edge-path"]'); if(!el) throw new Error('no edge'); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0})); el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0}));`);
  await wait(`!!document.querySelector('[aria-label="Remove connection"]')`, 'the clicked connection offers removal');
  await click('[aria-label="Remove connection"]');
  await wait(`document.querySelectorAll('[data-testid="edge-path"]').length === ${edgesBefore - 1}`, 'remove connection deletes the wire');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await wait(`document.querySelectorAll('[data-testid="edge-path"]').length === ${edgesBefore}`, 'Meta+Z restores the connection');

  // Undo is suppressed while a dialog is open, like the other shortcuts.
  await click('[data-node-id="step-1"]');
  await wait(`!!document.querySelector('[aria-label="Delete selected node"]')`, 'the node is selected for the dialog guard');
  await click('[aria-label="Delete selected node"]');
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore - 1}`, 'node deleted for the dialog guard');
  await click('[aria-label="Preferences"]');
  await wait(`document.querySelector('[data-testid="preferences-dialog"][data-open]')`, 'preferences open for the undo guard');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await sleep(400);
  await check(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore - 1}`, 'Meta+Z is suppressed while a dialog is open');
  await click('[aria-label="Close preferences"]');
  await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences closed for the undo check');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['meta'] });
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${nodesBefore}`, 'Meta+Z works again after the dialog closes');

  // Switching workflows loses the undo history: the switch persists the restored canvas,
  // and coming back opens fresh with nothing to undo.
  await textClick('[data-testid="workflow-tab"]', 'Failure example');
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'switch to the second workflow');
  await textClick('[data-testid="workflow-tab"]', 'Plan & build');
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'back on the demonstration workflow');
  await check(`document.querySelector('[data-testid="undo-button"]')?.disabled === true`, 'undo history is lost when switching workflows');
  await js(`window.orc.setDirty(false)`);
}