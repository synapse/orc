import type { SmokeEnv } from './utils.ts';


export async function runHotkeys(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, selectField, press, renameViaSettings, win,
  } = env;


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
    // Meta/Ctrl+f focuses the search field in whichever section the sidebar is on.
    for (const [mode, label] of [['workflows', 'Workflows'], ['automations', 'Automations'], ['nodes', 'Nodes library'], ['skills', 'Skills library'], ['projects', 'Projects']] as const) {
      await js(`document.querySelector('[data-testid="nav-${mode}"]').click()`);
      await wait(`document.querySelector('[data-testid="nav-${mode}"]')?.getAttribute('data-state') === 'active'`, `Meta-f checks start on ${label}`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'f', modifiers: ['meta'] });
      await wait(`document.activeElement === document.querySelector('.library-pane input[type="search"]')`, `Meta+f focuses the search field in ${label}`);
    }
    // Meta+f is inert when the sidebar is collapsed: focus must not land in the hidden panel's field.
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    await wait(`!document.querySelector('[data-testid="library-resize"]')`, 'sidebar collapses for the hidden-search guard');
    await js(`document.querySelector('[data-testid="library-toggle"]').focus();`);
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'f', modifiers: ['meta'] });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await check(`document.activeElement === document.querySelector('[data-testid="library-toggle"]')`, 'Meta+f is a no-op while the sidebar is collapsed');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'b', modifiers: ['meta'] });
    await wait(`!!document.querySelector('[data-testid="library-resize"]')`, 'sidebar reopens for the final checks');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await renameViaSettings('Plan & build');
    await js(`window.orc.setDirty(false)`);
}


