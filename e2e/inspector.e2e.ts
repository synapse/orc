import type { SmokeEnv } from './utils.ts';
import { NODE_ICONS } from '../src/core/library.ts';
import { NODE_COLORS } from '../src/core/schema.ts';


export async function runInspector(env: SmokeEnv) {
  const {
    js, wait, check, checkTooltipArrow, click, textClick, fill, selectField, selectOptions, focusWidget, press, pressText, snap, win,
  } = env;


    // A single click opens a workflow-scoped inspector; edits survive navigation.
    await js(`[...document.querySelectorAll('[data-testid="workflow-card"]')].find(el=>el.querySelector('h3').textContent==='Plan & build').querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build (2)'`, 'independent editable workflow copy');
    await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'library workflow addition also opens settings');
    await click('[data-testid="dialog"] [aria-label="Close dialog"]');
    await click('[data-node-id="step-1"]');
    await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'single click opens the right inspector');
    await js(`await new Promise((resolve) => setTimeout(resolve, 1500));`);
    await check(`!document.querySelector('[role="dialog"][data-open]')`, 'workflow editing uses a sidebar');
    await check(`(() => { const body=document.querySelector('[data-testid="workspace-body"]').getBoundingClientRect(); const inspector=document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect(); const content=document.querySelector('[data-testid="workspace-content"]').getBoundingClientRect(); return Math.abs(inspector.top-body.top)<=1 && Math.abs(inspector.bottom-body.bottom)<=1 && content.right<=inspector.left+1 && inspector.width>=320; })()`, 'inspector spans the workspace height and the content pane stops at its edge');
    const inspectorWidth = () => js<number>(`return Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width)`);
    const pressInspector = async (keyCode: 'Left' | 'Right' | 'Home' | 'End') => {
      await js(`document.querySelector('[aria-label="Resize node inspector"]').focus()`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    };
    // A previous run's inspector width outlives it in localStorage, so step from the pane's own
    // minimum (320px) instead of assuming the default width. Right can only shrink while the panel
    // is above its minimum, which makes the baseline independent of run order.
    for (let guard = 0; guard < 20 && await inspectorWidth() > 322; guard++) {
      const before = await inspectorWidth();
      await pressInspector('Right');
      await wait(`Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width) < ${before} || Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width) <= 322`, 'inspector shrinks toward its minimum', 2);
    }
    await check(`Math.abs(${await inspectorWidth()} - 320) <= 2`, 'inspector rests at its 320px minimum');
    await pressInspector('Left');
    await wait(`Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width - 340) <= 2`, 'inspector width 340 after Left', 2);
    await check(`localStorage.getItem('orc-inspector-width') === '340' && Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width-340)<=2`, 'inspector width persists under orc-inspector-width');
    await pressInspector('Right');
    await wait(`Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width - 320) <= 2`, 'inspector width 320 after Right', 2);
    // Home/End jump the tracked panel to its stored pixel bounds, capped by the panel's share of the group.
    await pressInspector('End');
    await wait(`Math.round(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width) > 340`, 'inspector widens to its maximum after End', 2);
    const atMax = await inspectorWidth();
    // The panel's maximum is a percentage of the group, so the stored pixel size rounds by up to 1px.
    await check(`Math.abs(Number(localStorage.getItem('orc-inspector-width')) - ${atMax}) <= 1`, 'End persists the inspector width');
    await pressInspector('End');
    await check(`Math.abs(${await inspectorWidth()} - ${atMax}) <= 2`, 'End holds the inspector at its maximum');
    await pressInspector('Home');
    await wait(`Math.abs(document.querySelector('[data-testid="node-inspector"]').getBoundingClientRect().width - 320) <= 2`, 'inspector width 320 after Home', 2);
    await check(`!document.querySelector('[data-testid="node-inspector"] > footer')`, 'inspector omits the redundant edits footer');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await focusWidget('[data-testid="node-inspector"] [data-node-tab="configure"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-node-tab="output"]') && document.activeElement?.getAttribute('data-node-tab')==='output'`, 'End moves focus to the last node tab');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-node-tab="output"]')?.getAttribute('aria-selected')==='true'`, 'keyboard opens the node Output tab');
    await check(`document.querySelector('[data-testid="node-inspector"] [role="tabpanel"]').textContent.includes('No output for this node') && !document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'Output tab shows an empty state for a workflow without runs');
    await press('[data-testid="node-inspector"] [data-node-tab="input"]');
    await check(`document.querySelector('[data-testid="node-inspector"] [role="tabpanel"]').textContent.includes('No input for this node') && document.querySelector('[data-testid="node-inspector"] [data-node-tab="configure"]')?.getAttribute('aria-label')==='Config'`, 'Input tab shows an empty state for a workflow without runs and Config is the first tab');
    await focusWidget('[data-testid="node-inspector"] [data-node-tab="output"]');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Home' });
    await wait(`document.activeElement?.getAttribute('data-node-tab')==='configure'`, 'Home moves focus back to the first node tab');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'keyboard returns to node prompting');
    await press('[data-testid="node-inspector"] [data-node-tab="appearance"]');
    await check(`document.querySelectorAll('[data-testid="node-inspector"] [aria-label^="Icon "]').length === ${NODE_ICONS.length} && document.querySelectorAll('[data-testid="node-inspector"] [data-testid="swatch"]').length === ${NODE_COLORS.length} && [...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="swatch"]')].every((el) => (el.getAttribute('class') || '').includes('rounded-full'))`, 'appearance tab lays out every icon and circular colour on the grid');
    await snap('-node-appearance');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] input[aria-label="Node ID"]')`, 'configuration returns after the appearance tab');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await js(`const help=[...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Prompt')?.querySelector('[aria-label="About Prompt"]'); if (!help) throw new Error('Missing prompt help'); help.click();`);
    await wait(`document.querySelector('[data-slot="popover-content"]')`, 'prompt help opens');
    await check(`document.querySelector('[data-slot="popover-content"]')?.textContent.includes('{{nodes.<id>.output}}')`, 'prompt help keeps the placeholder reference one click away');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-slot="popover-content"]')`, 'Escape closes the prompt help');
    await check(`!!document.querySelector('[data-testid="node-inspector"]') && !!document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'Escape closes the help without closing the node inspector');
    // The node settings header copies a node straight onto the canvas.
    const canvasNodes = await js<number>(`return document.querySelectorAll('[data-testid="canvas-node"]').length`);
    await press('[data-testid="node-inspector"] button[aria-label="More node actions"]');
    await wait(`document.querySelector('[data-slot="dropdown-menu-content"]')`, 'node settings header menu opens in the inspector');
    await check(`(() => { const content = document.querySelector('[data-slot="dropdown-menu-content"]'); return !!content && ['Export', 'Duplicate'].every(item => content.textContent.includes(item)) && !content.textContent.includes('Reset defaults'); })()`, 'inspector header menu holds export and duplicate');
    await textClick('[data-slot="dropdown-menu-content"] [role="menuitem"]', 'Duplicate');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${canvasNodes + 1} && document.querySelectorAll('[data-testid="canvas-node"][data-selected="true"]').length === 1`, 'duplicate adds the same node to the canvas');
    await check(`[...document.querySelectorAll('[data-testid="canvas-node"]')].some(node => node.textContent.includes('(copy)')) && document.querySelector('[data-node-id="start"]')`, 'duplicate keeps the original node and names the copy');
    await click('[aria-label="Delete selected node"]');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === ${canvasNodes}`, 'duplicate copy removed for the rest of the sweep');
    await click('[data-node-id="start"]');
    await check(`!document.querySelector('[data-testid="node-inspector"] [aria-label="Provider"]')`, 'Start has no workflow provider picker');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [aria-label="About Task prompt"]')`, 'start node offers its guidance as help');
    await check(`!document.querySelector('[data-testid="node-inspector"] [aria-label="Skills"]') && !document.querySelector('#error-exit')`, 'Start has no skill picker or failure checkbox');
    await check(`!document.querySelector('[data-testid="node-inspector"] [data-testid="notice"][data-tone="info"]')`, 'start node guidance no longer takes an inline alert block');
    await js(`document.querySelector('[data-testid="node-inspector"] [aria-label="About Task prompt"]').click();`);
    await wait(`document.querySelector('[data-slot="popover-content"]')`, 'start node help opens');
    await check(`document.querySelector('[data-slot="popover-content"]').textContent.includes('no AI runs here')`, 'start node help keeps the task text guidance');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-slot="popover-content"]')`, 'start node help closes');
    await click('[data-node-id="step-1"]');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'planner node selected again');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] [data-testid="field"] input', 'Workflow-only planner');
    await fill('[data-testid="node-inspector"] input[placeholder="What does this node do?"]', 'Only for this workflow');
    await check(`!!document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]') && !document.querySelector('.node-description') && ![...document.querySelectorAll('[data-testid="node-footer"]')].some(el=>/Click to configure|Task & inputs/.test(el.textContent))`, 'the header info button carries the description instead of a body block');
    // Base UI tooltips are mouse-only: seed pointerType with pointerenter, then dispatch
    // mouseenter/mousemove — Base UI opens on the rest timer started by mousemove.
    await js(`const info = document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]'); info.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' })); info.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); info.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))`);
    await wait(`document.querySelector('[data-slot="tooltip-content"]')?.textContent.includes('Only for this workflow')`, 'node info shows the description on hover');
    // Base UI's arrow middleware positions only the alignment axis inline; the per-side
    // classes in ui/tooltip.tsx place the diamond on the anchor-facing edge. Regression
    // guard: the arrow must sit on the anchor-facing popup edge (not inside it) and stay
    // tip-only over the text, on every side the consumers use.
    await checkTooltipArrow('Only for this workflow', 'tooltip arrow sits on the top popup edge without covering the text');
    const hoverTrigger = async (selector: string) => {
      await js(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Missing ${selector}'); el.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' })); el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))`);
    };
    const unhoverTrigger = async (selector: string) => {
      await js(`const el = document.querySelector(${JSON.stringify(selector)}); el?.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' })); el?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true, relatedTarget: document.body }))`);
      await wait(`!document.querySelector('[data-slot="tooltip-content"][data-open]')`, 'tooltip closes after unhover');
    };
    await hoverTrigger('[data-testid="nav-help"]');
    await checkTooltipArrow('Help & docs', 'tooltip arrow sits on the right popup edge without covering the text');
    await unhoverTrigger('[data-testid="nav-help"]');
    await hoverTrigger('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await checkTooltipArrow('Config', 'tooltip arrow sits on the bottom popup edge without covering the text');
    await unhoverTrigger('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] input[placeholder="What does this node do?"]', '');
    await wait(`!document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]')`, 'node info hides without a description');
    await fill('[data-testid="node-inspector"] input[placeholder="What does this node do?"]', 'Only for this workflow');
    await wait(`!!document.querySelector('[data-node-id="step-1"] [data-testid="node-info"]')`, 'node info returns with a description');
    await check(`getComputedStyle(document.querySelector('[data-node-id="step-1"]')).paddingBottom === '8px' && !document.querySelector('[data-node-id="step-1"] [data-testid="node-footer"]') && getComputedStyle(document.querySelector('[data-node-id="review-1"]')).paddingBottom === '8px' && !document.querySelector('[data-node-id="review-1"] [data-testid="node-footer"]')`, 'a node without a footer keeps the footer bottom padding');
    const socketRow = (text: string) => `[...document.querySelectorAll('[data-node-id="step-1"] [data-testid="node-socket"]')].find(el=>el.textContent.trim()===${JSON.stringify(text)})`;
    // Base UI tooltips open on mouseenter/mousemove (Radix used pointermove), so hover
    // dispatches use MouseEvents; pointerover/pointermove map to mouseenter/mousemove.
    const hoverSocket = (text: string, type: string) => {
      const mouseType = type === 'pointerover' ? 'mouseenter' : type === 'pointermove' ? 'mousemove' : type === 'pointerout' ? 'mouseleave' : type;
      const followUp = mouseType === 'mouseenter' ? ` handle.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, relatedTarget: document.body }));` : '';
      return js(`const row=${socketRow(text)}; if (!row) throw new Error('Missing socket '+${JSON.stringify(text)}); const handle=row.querySelector('[data-testid="node-handle"]'); if (!handle) throw new Error('Missing handle for '+${JSON.stringify(text)}); handle.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' })); handle.dispatchEvent(new MouseEvent('${mouseType}', { bubbles: true, relatedTarget: document.body }));${followUp}`);
    };
    await hoverSocket('in', 'pointerover');
    await hoverSocket('in', 'pointermove');
    await wait(`document.querySelector('[data-slot="tooltip-content"]')?.textContent.includes('{{input}}')`, 'hovering the input dot explains what it hands over');
    await hoverSocket('in', 'pointerout');
    await wait(`!document.querySelector('[data-slot="tooltip-content"][data-open]')`, 'the socket tooltip closes on leave');
    await hoverSocket('plan', 'pointerover');
    // Base UI tooltips open on mouseenter/mousemove, not pointerover; port hints have rendered as tooltips (not popovers) since 4fbbfa7.
    await hoverSocket('plan', 'pointermove');
    await wait(`[...document.querySelectorAll('[data-slot="tooltip-content"]')].some(el=>el.textContent.includes('{{in.plan}}'))`, 'hovering an output port explains the reference that reads it');
    await checkTooltipArrow('{{in.plan}}', 'multi-line socket hint tooltip arrow sits on the top popup edge without covering the text');
    await hoverSocket('plan', 'pointerout');
    await wait(`!document.querySelector('[data-slot="tooltip-content"][data-open]')`, 'the port tooltip closes on leave');
    // The three prompt-shaping settings read as layers and rows, not as JSON or key=value text.
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await check(`[...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Prompt hints')?.textContent.includes('Added after the prompt')`, 'prompt hints sits with the prompt and names its layer');
    await pressText('[data-testid="node-inspector"] [aria-label="Prompt sections"] button', 'Reply & ports');
    await wait(`document.querySelector('[data-testid="node-inspector"] [aria-label="Output ports name 1"]')`, 'output ports render as editable rows');
    await check(`document.querySelector('[data-testid="node-inspector"] [aria-label="Output ports name 1"]').value==='plan' && [...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Output ports')?.textContent.includes('{{in.plan}}')`, 'an output port shows its name and the reference the next node reads');
    await js(`[...document.querySelectorAll('[data-testid="node-inspector"] [data-testid="field"]')].find(el=>el.querySelector('label')?.textContent==='Output ports')?.scrollIntoView({block:'center'})`);
    await snap('-node-output-ports');
    await pressText('[data-testid="node-inspector"] [aria-label="Prompt sections"] button', 'Prompt');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]')`, 'prompt section returns after the output rows');
    await wait(`document.querySelector('[data-testid="mode-toggle"]')?.textContent?.replace(/\\s/g,'').startsWith('Modedirectives1')`, 'mode directive count settles beside its label');
    await textClick('[data-testid="node-inspector"] button', 'Mode directives');
    await wait(`document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]')`, 'mode directives render as editable rows');
    await check(`parseFloat(getComputedStyle(document.querySelector('[data-testid="mode-toggle"]')?.nextElementSibling).paddingBottom)>=12`, 'mode directive content has bottom padding');
    await check(`document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]').value==='revise' && document.querySelector('[data-testid="node-inspector"]').textContent.includes('Only a loop round uses this')`, 'a mode directive shows its name and when it applies');
    await js(`document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]')?.scrollIntoView({block:'center'})`);
    await snap('-node-mode-directives');
    await textClick('[data-testid="node-inspector"] button', 'Mode directives');
    await wait(`!document.querySelector('[data-testid="node-inspector"] [aria-label="Mode directives name 1"]')`, 'mode directives collapse again');
    await click('[data-testid="node-inspector"] [aria-label="Help with node settings"]');
    await wait(`document.querySelector('[data-testid="help-dialog"][data-open]')`, 'node settings help opens');
    await check(`document.querySelector('[data-testid="help-dialog"] section h2')?.textContent === 'Node settings'`, 'node settings help opens the matching guide section');
    await click('[data-testid="help-dialog"] [aria-label="Close dialog"]');
    await wait(`!document.querySelector('[data-testid="help-dialog"]')`, 'node settings help closes');
    await fill('[data-testid="node-inspector"] [data-testid="prompt-textarea"]', 'Custom prompt for this workflow');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await fill('[data-testid="node-inspector"] input[aria-label="Node ID"]', 'end');
    await textClick('[data-testid="node-inspector"] button', 'Rename');
    await check(`document.querySelector('[data-testid="node-inspector"] [role="alert"]')?.textContent.includes('unique')`, 'duplicate node ID is rejected');
    await check(`(() => { const input = document.querySelector('[data-testid="node-inspector"] input[aria-label="Node ID"]'); const button = [...document.querySelectorAll('[data-testid="node-inspector"] button')].find(b => b.textContent.trim() === 'Rename'); return input && button && input.getBoundingClientRect().height === button.getBoundingClientRect().height; })()`, 'node ID input and Rename button have equal heights');
    await fill('[data-testid="node-inspector"] input[aria-label="Node ID"]', 'custom-planner');
    await textClick('[data-testid="node-inspector"] button', 'Rename');
    await wait(`document.querySelector('[data-node-id="custom-planner"]')`, 'node ID renamed');
    await press('[data-testid="node-inspector"] [data-node-tab="execution"]');
    await selectField('[data-testid="node-inspector"]', 'Thinking', 'high');
    await selectField('[data-testid="node-inspector"]', 'Model', 'sonnet');
    await selectField('[data-testid="node-inspector"]', 'Provider', 'Codex');
    await click('[data-testid="validate-button"]');
    await wait(`!document.querySelector('[data-testid="issues-banner"]')`, 'preflight passes for a workflow whose agent nodes carry no incompatible flags');
    await snap('-provider-compatibility');
      const nodePermissionValues = await selectOptions('[data-testid="node-inspector"]', 'Sandbox');
  const codexPermissionValues = await js<string[]>(`return (await window.orc.listProviders()).find(provider=>provider.id==='codex').permissions`);
  await check(`JSON.stringify(${JSON.stringify(nodePermissionValues.slice(1))})===JSON.stringify(${JSON.stringify(codexPermissionValues)})`, 'node permission choices come from the selected provider catalog');
    await selectField('[data-testid="node-inspector"]', 'Provider', 'Workflow default (Claude Code)');
    // Switching provider clears the model (its ids belong to the previous CLI), so the model is chosen after the switch.
    await selectField('[data-testid="node-inspector"]', 'Model', 'sonnet');
    await js(`document.querySelector('[data-testid="inspector-body"]').scrollTop=0;`);
    await js(`document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button=>button.click());`);
    await snap('-inspector');
    await textClick('[data-testid="canvas-toolbar"] button', 'Save');
    await wait(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Saved'`, 'workflow edits saved before reading the project');
    console.log('DUMP', await js<string>(`const p = await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId); return JSON.stringify(p.workflows.map(w=>({name:w.name,nodes:w.nodes.map(n=>({id:n.id,name:n.name,description:n.description,model:n.config.model,effort:n.config.effort,prompt:n.config.prompt}))})))`));
    await check(`(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.some(w=>w.name==='Plan & build (2)' && w.nodes.some(n=>n.id==='custom-planner' && n.name==='Workflow-only planner' && n.description==='Only for this workflow' && n.config.model==='sonnet' && n.config.effort==='high' && n.config.prompt==='Custom prompt for this workflow'))`, 'workflow-specific title, info, ID, prompt, model and thinking persist');
    await check(`(await window.orc.getLibrary()).find(n=>n.id==='planner').config.prompt !== 'Custom prompt for this workflow'`, 'inspector does not change library defaults');
    // Deleting a node other nodes reference surfaces V42 in the banner, naming the referencing node's visible title.
    await click('[data-node-id="custom-planner"]');
    await click('[aria-label="Delete selected node"]');
    await wait(`!document.querySelector('[data-node-id="custom-planner"]')`, 'referenced planner deleted from the copy');
    await click('[data-testid="validate-button"]');
    await wait(`document.querySelector('[data-testid="issues-banner"]')?.textContent.includes('"Task Implementer" uses {{nodes.custom-planner.output}}')`, 'banner names the node whose reference broke');
    await js(`const tab=[...document.querySelectorAll('[data-testid="workflow-tab"]')].find(el=>el.querySelector('span')?.textContent==='Plan & build'); tab.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); tab.click();`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'original workflow selected');
    await click('[data-node-id="step-1"]');
    await check(`document.querySelector('[data-testid="node-inspector"] [data-testid="field"] input').value === 'Planner'`, 'other workflow instances keep original settings');
    await press('[data-testid="node-inspector"] [data-node-tab="prompting"]');
    await check(`document.querySelector('[data-testid="node-inspector"] [data-testid="prompt-textarea"]').value !== 'Custom prompt for this workflow'`, 'other workflow keeps its original prompt');
    await click('[aria-label="Close node inspector"]');
}


