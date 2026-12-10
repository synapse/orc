import type { SmokeEnv } from './utils.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';
import { BUILTIN_SKILLS, WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';


export async function runWorkspace(env: SmokeEnv) {
  const {
    wait, check, click, textClick, fill, snap, win,
  } = env;


    await wait(`document.querySelector('[data-testid="workflow-title"]') && document.querySelector('[data-testid="workflow-title"]').textContent.trim()`, 'workspace initial load');
    await check(`(await window.orc.getBuiltinCatalog()).nodes.length===${BUILTIN_LIBRARY.length} && (await window.orc.getBuiltinCatalog()).skills.length===${BUILTIN_SKILLS.length} && (await window.orc.getBuiltinCatalog()).workflows.length===${WORKFLOW_TEMPLATES.length}`, 'built-in JSON catalogs and Markdown skill instructions load through the main process');
    await snap('');
    await check(`document.querySelector('[data-testid="running-workflows-trigger"]').textContent.includes('0 running workflows') && !document.querySelector('.local-indicator') && !document.querySelector('[data-testid="titlebar"] [aria-label="Manage providers"]')`, 'header shows the global running-workflows button');
    await check(`(() => { const label = document.querySelector('[data-testid="running-workflows-label"]'); const style = getComputedStyle(label); return label.textContent.includes('0 running workflows') && style.opacity === '0' && label.getBoundingClientRect().width === 0; })()`, 'running count label stays collapsed in the idle state');
    await click('[data-testid="running-workflows-trigger"]');
    await wait(`document.querySelector('[data-testid="running-workflows-popover"][data-state="open"]')`, 'running workflow popover');
    await wait(`(() => { const label = document.querySelector('[data-testid="running-workflows-label"]'); return label.getBoundingClientRect().width > 0 && getComputedStyle(label).opacity === '1'; })()`, 'running count label reveals with the open popover');
    await check(`document.querySelector('[data-testid="running-workflows-empty"]').textContent.includes('No workflows running')`, 'empty running-workflows state');
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    await wait(`document.querySelector('[data-testid="running-workflows-trigger"]').getAttribute('aria-expanded')==='false'`, 'Escape closes running popover');
    await wait(`document.activeElement.classList.contains('running-workflows-trigger')`, 'running popover restores trigger focus');
    await check(`document.querySelector('[data-testid="brand-symbol"] img').complete && document.querySelector('[data-testid="brand-symbol"] img').naturalWidth > 0`, 'app icon renders in the titlebar');
    await check(`document.querySelectorAll('[data-testid="library-node"]').length === ${BUILTIN_LIBRARY.length}`, 'instruction and control nodes render separately from skills');
    await check(`document.querySelectorAll('[data-testid="library-node"] svg').length >= ${BUILTIN_LIBRARY.length}`, 'SVG icons render');
    await check(`[...document.querySelectorAll('[data-testid="edge-path"]')].every(path=>!/[C]/.test(path.getAttribute('d')) && path.getAttribute('marker-end')) && [...document.querySelectorAll('[data-testid="edge-path"][data-loop="true"]')].some(path=>/Q/.test(path.getAttribute('d')))`, 'connections use rounded orthogonal paths and directional arrowheads');
    await check(`[...document.querySelectorAll('[data-testid="edge-path"]')].every(path=>getComputedStyle(path).vectorEffect==='non-scaling-stroke')`, 'connections retain visible stroke widths when zoomed out');
    // Loop edges carry an editable maximum-rounds control.
    await check(`document.querySelector('input[aria-label="Maximum loop rounds"]')`, 'loop edges expose a maximum-rounds control');
    await fill('input[aria-label="Maximum loop rounds"]', '5');
    await textClick('[data-testid="canvas-toolbar"] button', 'Save');
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Saved'`, 'loop round change saved');
    await check(`(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.some(workflow=>workflow.edges.some(edge=>edge.loop && edge.loop.maxCycles===5))`, 'maximum loop rounds persist on the connection');
}





export async function runResponsiveSweep(env: SmokeEnv) {
  const {
    js, wait, check, click, press, snap, errors, win,
  } = env;


    win.setMinimumSize(768, 500);
    for (const width of [1440, 1024, 768]) {
      win.setContentSize(width, 850);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await check(`document.documentElement.scrollWidth <= window.innerWidth`, `no document overflow at ${width}px`);
      await snap(`-${width}`);
      await click('[aria-label="Preferences"]');
      // Fractional display scaling can push a right edge a sub-pixel past the viewport; allow 1px.
      await check(`document.querySelector('[data-testid="preferences-dialog"]').getBoundingClientRect().right <= innerWidth + 1 && document.querySelector('[data-testid="preferences-dialog"]').scrollWidth <= document.querySelector('[data-testid="preferences-dialog"]').clientWidth`, `preferences fit at ${width}px`);
      await press('#preferences-providers-tab');
      await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').getBoundingClientRect().right <= innerWidth + 1`, `provider editor fits at ${width}px`);
      await check(`[...document.querySelectorAll('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="provider-row"] button')].every(button=>button.getBoundingClientRect().width>=80 && button.getBoundingClientRect().height>=36 && button.scrollWidth<=button.clientWidth)`, `provider buttons retain readable sizing at ${width}px`);
      await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').scrollWidth<=document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').clientWidth`, `provider controls do not overflow at ${width}px`);
      await js(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-row-actions"]').scrollIntoView({block:'center'})`);
      await snap(`-provider-actions-${width}`);
      await snap(`-preferences-${width}`);
      await click('[aria-label="Close preferences"]');
      await click('[data-node-id="step-1"]');
      await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'inspector opens at responsive size');
      await check(`document.documentElement.scrollWidth <= innerWidth && document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().right <= innerWidth + 1`, `inspector fits at ${width}px`);
      await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
      await js(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]').scrollIntoView({block:'center'})`);
      await snap(`-inspector-${width}`);
      await click('[aria-label="Close node inspector"]');
      await click('[data-testid="running-workflows-trigger"]');
      await check(`document.querySelector('[data-testid="running-workflows-popover"]').getBoundingClientRect().right <= innerWidth + 1 && document.querySelector('[data-testid="running-workflows-popover"]').getBoundingClientRect().left >= -1`, `running popover fits at ${width}px`);
      win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
      await wait(`!document.querySelector('[data-testid="running-workflows-popover"][data-state="open"]')`, 'responsive popover closed');
    }
    if (errors.length) throw new Error(`Renderer errors: ${errors.join('\n')}`);
    win.setContentSize(1440, 850);
}


