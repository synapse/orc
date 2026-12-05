import type { SmokeEnv } from './utils.ts';


export async function runLibrary(env: SmokeEnv) {
  const {
    wait, check, click, textClick, fill, acceptConfirm, focusWidget, press, win,
  } = env;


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
}


