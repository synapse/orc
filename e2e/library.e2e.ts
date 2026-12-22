import { BUILTIN_LIBRARY } from '../src/core/library.ts';
import type { SmokeEnv } from './utils.ts';


export async function runLibrary(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, acceptConfirm, focusWidget, press, win,
  } = env;

  const switchTab = (name: string) => js(`
    const tabs = [...document.querySelectorAll('aside[aria-label="Nodes library"] [role="tab"]')];
    const el = tabs.find((el) => el.textContent.trim() === '${name}');
    if (!el) throw new Error('missing ${name} tab');
    el.focus();
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    el.click();
  `);

    // Library edits are modal drafts; cancelling cannot mutate the library.
    await click('[data-testid="nav-rail"] [aria-label="Nodes library"]');
    await check(`document.querySelector('[data-testid="library-heading"] h2').textContent === 'Nodes' && !document.querySelector('.library-mode')`, 'Nodes has its own sidebar destination');
    // The Built-in tab merges the old Essentials / Flow / Scripts tabs into one.
    await check(`[...document.querySelectorAll('aside[aria-label="Nodes library"] [role="tab"]')].map(el=>el.textContent.trim()).join(',')==='All,Built-in,Custom,Community'`, 'nodes library tabs are All / Built-in / Custom / Community');
    await switchTab('Built-in');
    await wait(`document.querySelectorAll('[data-testid="library-node"]').length===${BUILTIN_LIBRARY.length}`, 'Built-in tab lists every built-in node');
    await check(`(() => { const row=document.querySelector('[data-testid="library-node"]'); return !!row && ['border','bg-card','text-card-foreground','rounded-lg','hover:bg-accent'].every((c)=>row.className.includes(c)) && !row.className.includes('shadow'); })()`, 'node rows carry the rounded card background');
    await check(`(() => { const row=document.querySelector('[data-testid="library-node"]'); const name=row.querySelector('strong').textContent; row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()})); const ghost=[...document.querySelectorAll('body > div')].find(d=>d.style.left==='-9999px' && d.textContent===name && d.querySelector('.node-icon')); row.dispatchEvent(new DragEvent('dragend',{bubbles:true})); return !!ghost; })()`, 'dragging a node shows the compact icon-and-name ghost');
    await check(`[...document.querySelectorAll('[data-testid="library-node"] small')].length===document.querySelectorAll('[data-testid="library-node"]').length && [...document.querySelectorAll('[data-testid="library-node"] small')].every(el=>el.textContent.trim().length>0)`, 'each node still shows its type under the name');
    await switchTab('Custom');
    await wait(`document.querySelectorAll('[data-testid="library-node"]').length===0`, 'Custom tab starts empty');
    // Back to All for the rest of the section.
    await switchTab('All');

    await textClick('[data-testid="lib-item"]', 'Reviewer');
    await wait(`document.querySelector('[data-testid="node-editor"][data-open]')`, 'library node modal');
    await check(`[...document.querySelectorAll('[data-testid="node-editor"] [data-node-tab]')].every((tab)=>tab.textContent?.trim()==='' && !!tab.querySelector('svg') && !!tab.getAttribute('aria-label'))`, 'main node tabs use icons with accessible names and tooltips');
    await fill('[data-testid="node-editor"] [data-testid="field"] input', 'Cancelled reviewer');
    await press('[data-testid="node-editor"] [data-node-tab="prompting"]');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Prompt sections"] [data-active]')?.textContent==='Prompt' && document.querySelector('[data-testid="node-editor"] [data-testid="prompt-textarea"]')`, 'prompt group sits in Prompting and defaults to the prompt section');
    await check(`[...document.querySelectorAll('[data-testid="node-editor"] [aria-label="Prompt sections"] button')].map(el=>el.textContent).join(',')==='Prompt,Reply & ports'`, 'prompt sections are the prompt and the reply with its ports');
    await press('[data-testid="node-editor"] [data-node-tab="execution"]');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Provider"]')?.textContent?.includes('Workflow default')`, 'provider choices use Workflow defaults');
    await check(`!document.querySelector('[data-testid="node-editor"]')?.textContent?.includes('Executable override') && !document.querySelector('[data-testid="node-editor"]')?.textContent?.includes('CLI arguments · one per line')`, 'node editor omits executable and CLI argument overrides');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Timeout seconds"]')?.getAttribute('placeholder')==='1800'`, 'timeout has the actual workflow default');
    await check(`document.querySelector('[data-testid="node-editor"] [aria-label="Retries"]')?.closest('[data-testid="field"]')?.textContent?.includes('Automatic retries')`, 'retries are documented');
    await check(`!document.querySelector('[data-testid="node-editor"] [aria-label="Execution sections"]') && document.querySelector('[data-testid="node-editor"] label[for="reuse-session"]')`, 'execution and session reuse share one tab without subtabs');
    await press('[data-testid="node-editor"] [data-testid="dialog-footer"] button[aria-label="More node actions"]');
    await wait(`document.querySelector('[data-slot="dropdown-menu-content"]')`, 'node modal footer menu opens');
    await check(`(() => { const content = document.querySelector('[data-slot="dropdown-menu-content"]'); return !!content && ['Export', 'Duplicate', 'Reset defaults'].every(item => content.textContent.includes(item)); })()`, 'node modal footer menu groups export, duplicate and reset defaults');
    await focusWidget('[data-slot="dropdown-menu-content"] [role="menuitem"]');
    await wait(`(() => { const item = document.activeElement; const content = document.querySelector('[data-slot="dropdown-menu-content"]'); return item?.getAttribute('role')==='menuitem' && !!item.closest('[data-slot="dropdown-menu-content"]') && getComputedStyle(item).backgroundColor !== getComputedStyle(content).backgroundColor; })()`, 'menu items highlight on hover and focus');
    // The menu's dismiss listener attaches after the popup mounts. Re-send Escape until it
    // closes, as the select helper does, instead of assuming the first key event lands.
    for (let attempt = 0; attempt < 5; attempt++) {
      if (!await js<boolean>('return !!document.querySelector(\'[data-slot="dropdown-menu-content"]\')')) break;
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await wait(`!document.querySelector('[data-slot="dropdown-menu-content"]')`, 'Escape closes the node modal footer menu');
    // Shrink the window so the prompt tab overflows the modal body; the footer must stay pinned.
    // setContentSize (not setSize) keeps the innerHeight checks frame-independent on Windows, where
    // setSize's height includes the title bar. The OS may nudge these sizes (minHeight clamp,
    // fractional DPI), so the checks below tolerate a few pixels rather than exact geometry.
    win.setContentSize(1440, 520);
    await wait(`(() => { const d = document.querySelector('[data-testid="node-editor"]'); const body = d.querySelector('[data-testid="modal-body"]'); const footer = d.querySelector('[data-testid="dialog-footer"]'); return body.scrollHeight > body.clientHeight && footer.getBoundingClientRect().bottom <= d.getBoundingClientRect().bottom + 1 && footer.getBoundingClientRect().bottom <= innerHeight; })()`, 'tall modal content scrolls and keeps the footer on screen');
    win.setContentSize(1440, 900);
    await wait(`innerHeight >= 890`, 'window height restored');
    await textClick('[data-testid="node-editor"] [data-testid="dialog-footer"] button', 'Cancel');
    await acceptConfirm();
    await check(`!(await window.orc.getLibrary()).some(n=>n.name==='Cancelled reviewer')`, 'cancelled node draft is discarded');
    await wait(`!document.querySelector('[data-testid="node-editor"][data-open]')`, 'node modal closes after cancel');
}

