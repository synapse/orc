import type { SmokeEnv } from './utils.ts';

/**
 * The Output / Live / Raw follow contract, exercised with real input events
 * (wheel, keyboard, scrollbar drag) against deterministic long-running fixtures.
 * Assertions read the first *visible* anchor before and after content growth — not
 * just scrollTop — so a paused reader must stay on the same content.
 */

const transcriptRoot = `document.querySelector('[data-testid="transcript-viewport"]')?.closest('[data-slot="scroll-area"]')`;
const viewport = `${transcriptRoot}?.querySelector('[data-slot="scroll-area-viewport"]')`;
const atTail = `(() => { const vp = ${viewport}; return !!vp && vp.scrollTop >= vp.scrollHeight - vp.clientHeight - 2; })()`;

interface Rect { x: number; y: number; width: number; height: number }

async function firstVisibleAnchor(env: SmokeEnv): Promise<{ key: string; text: string; offset: number } | null> {
  return env.js(`return (() => { const vp = ${viewport}; if (!vp) return null; const r = vp.getBoundingClientRect();
    const row = [...vp.querySelectorAll('[data-anchor]')].find((el) => { const b = el.getBoundingClientRect(); return b.bottom > r.top && b.top < r.bottom; });
    return row ? { key: row.dataset.anchor, text: row.textContent.slice(0, 48), offset: row.getBoundingClientRect().top - r.top } : null; })();`);
}

async function wheelUp(env: SmokeEnv) {
  // Wheel at the middle of the clipped scroll viewport, not the (often much taller) content
  // element. Electron reverses the delta when it constructs the DOM wheel event: a positive
  // sendInputEvent deltaY becomes a negative DOM deltaY and scrolls toward earlier lines.
  const r = await env.js<Rect>(`return (() => { const vp = ${viewport}; if (!vp) throw new Error('Missing transcript viewport'); const r = vp.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })();`);
  await env.win.webContents.sendInputEvent({ type: 'mouseWheel', x: r.x + r.width / 2, y: r.y + r.height / 2, deltaX: 0, deltaY: 800, canScroll: true });
}

async function pressKey(env: SmokeEnv, keyCode: string) {
  await env.win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: [] });
  if (keyCode === 'Enter') await env.win.webContents.sendInputEvent({ type: 'char', keyCode: 'Enter', modifiers: [] });
  await env.win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: [] });
}

/** Wait for wheel/trackpad momentum to settle before treating the scroll position as the
 * reader's resting place; otherwise a moving viewport looks like a shifting anchor. */
async function settleScroll(env: SmokeEnv) {
  let previous = -1;
  for (let attempt = 0; attempt < 30; attempt++) {
    const current = await env.js<number>(`return ${viewport}?.scrollTop ?? -1`);
    if (current === previous) return;
    previous = current;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
}

async function dragScrollbarThumbUp(env: SmokeEnv) {
  const r = await env.js<Rect>(`return (() => { const root = ${transcriptRoot}; const el = root?.querySelector('[data-slot="scroll-area-scrollbar"] [data-slot="scroll-area-thumb"]'); if (!el) throw new Error('Missing transcript scrollbar thumb'); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })();`);
  const x = r.x + r.width / 2;
  const y = r.y + Math.min(r.height / 2, 30);
  await env.win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  await env.win.webContents.sendInputEvent({ type: 'mouseMove', x, y: y - 120, movementX: 0, movementY: -120 });
  await env.win.webContents.sendInputEvent({ type: 'mouseUp', x, y: y - 120, button: 'left', clickCount: 1 });
}

async function openAndRun(env: SmokeEnv, name: string) {
  const { js, wait, click, pressText } = env;
  await click('[data-testid="new-workflow-tab"]');
  await wait(`document.querySelector('[data-testid="workflow-picker"][data-open]')`, `${name} picker`);
  await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes(${JSON.stringify(name)})).querySelector('[data-testid="add-workflow"]').click()`);
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === ${JSON.stringify(name)}`, `${name} selected`);
  // Adding a template also opens Workflow settings. Close it the same way a user must before
  // pressing Run; otherwise the DOM-only test click would act through an open modal.
  await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, `${name} settings dialog`);
  await pressText('[data-testid="dialog"] button', 'Cancel');
  await wait(`!document.querySelector('[data-testid="dialog"][data-open]')`, `${name} settings dialog closes`);
  await click('[data-testid="run-button"]');
  await wait(`document.querySelector('[data-testid="run-dialog"][data-open]')`, `${name} run setup`);
  await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
  await wait(`document.querySelector('[data-testid="status-label"][data-status="running"]')`, `${name} running`);
}

async function selectTab(env: SmokeEnv, label: string) {
  await env.textClick('[data-testid="activity-tabs"] button', label);
}

export async function runTranscripts(env: SmokeEnv) {
  const { js, wait, check, checkTooltipArrow, click, focusWidget, snap } = env;

  // ---- Live: following, wheel pause, anchor stability, keyboard jump, resume ----
  await openAndRun(env, 'Transcript stream');
  await selectTab(env, 'Live');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('Streaming command')`, 'live group appears');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('STREAM-LINE-10')`, 'live streams lines');
  await check(`${atTail} && !document.querySelector('[data-testid="jump-to-latest"]')`, 'following view stays at the tail');
  await wheelUp(env);
  await wait(`document.querySelector('[data-testid="jump-to-latest"]')`, 'wheel pauses and shows Jump to latest');
  // The jump tooltip is the only align="end", sideOffset={6} consumer: its arrow
  // follows the trigger (not the popup centre) and must still land on the top edge.
  await js(`const el = document.querySelector('[data-testid="jump-to-latest"]'); el.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' })); el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))`);
  await checkTooltipArrow('Jump to latest', 'align=end tooltip arrow sits on the top popup edge without covering the text');
  await js(`const el = document.querySelector('[data-testid="jump-to-latest"]'); el?.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, pointerType: 'mouse' })); el?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true, relatedTarget: document.body }))`);
  await wait(`!document.querySelector('[data-slot="tooltip-content"][data-open]')`, 'jump tooltip closes after unhover');
  await check(`(() => { const el = document.querySelector('[data-testid="jump-to-latest"]'); const b = el?.getBoundingClientRect(); const r = ${transcriptRoot}?.getBoundingClientRect(); return !!el && !!b && !!r && el.textContent.trim() === '' && r.right - b.right >= 10 && r.right - b.right <= 16 && r.bottom - b.bottom >= 10 && r.bottom - b.bottom <= 16; })()`, 'jump control is icon-only at the bottom-right');
  await settleScroll(env);
  const before = await firstVisibleAnchor(env);
  if (!before) throw new Error('No visible anchor captured before growth');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('STREAM-LINE-28')`, 'more lines arrive while paused');
  const after = await firstVisibleAnchor(env);
  if (!after || after.key !== before.key || after.text !== before.text || Math.abs(after.offset - before.offset) > 2) {
    throw new Error(`Paused anchor moved: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
  }
  await check(`document.querySelector('[data-testid="jump-to-latest"]')`, 'jump stays visible while paused');
  await focusWidget('[data-testid="jump-to-latest"]');
  await pressKey(env, 'Enter');
  await wait(`!document.querySelector('[data-testid="jump-to-latest"]') && ${atTail}`, 'keyboard jump returns to the tail');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('STREAM-LINE-40')`, 'stream finishes');
  await check(`${atTail} && !document.querySelector('[data-testid="jump-to-latest"]')`, 'following resumes after jump');

  // ---- Collapse / expand preserves intent; tab switch preserves per-view state ----
  await click('[aria-label="Collapse activity panel"]');
  await check(`!document.querySelector('[data-testid="transcript-viewport"]')`, 'panel collapses');
  await click('[aria-label="Expand activity panel"]');
  await check(`${atTail} && !document.querySelector('[data-testid="jump-to-latest"]')`, 'expand preserves following state');
  await selectTab(env, 'Output');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('STREAM-LINE-40')`, 'output digest shows the streamed result');
  await selectTab(env, 'Live');
  await check(`${atTail} && !document.querySelector('[data-testid="jump-to-latest"]')`, 'tab switch preserves live state');

  // ---- Keyboard pause, then scrollbar-drag pause ----
  await focusWidget('[data-testid="transcript-viewport"]');
  await pressKey(env, 'PageUp');
  await wait(`document.querySelector('[data-testid="jump-to-latest"]')`, 'keyboard pause shows Jump to latest');
  await click('[data-testid="jump-to-latest"]');
  await wait(`!document.querySelector('[data-testid="jump-to-latest"]')`, 'jump resumes following');
  await dragScrollbarThumbUp(env);
  await wait(`document.querySelector('[data-testid="jump-to-latest"]')`, 'scrollbar drag pauses and shows Jump to latest');

  await click('[data-testid="jump-to-latest"]');
  await wait(`!document.querySelector('[data-testid="jump-to-latest"]')`, 'scrollbar jump resumes following');
  // ---- The Live window must not roll past a paused anchor as newer groups arrive ----
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('STREAM-LINE-45')`, 'enough live groups for a bounded window');
  await focusWidget('[data-testid="transcript-viewport"]');
  await pressKey(env, 'Home');
  await wait(`document.querySelector('[data-testid="jump-to-latest"]')`, 'Home pauses at the top of the loaded window');
  await settleScroll(env);
  const windowBefore = await firstVisibleAnchor(env);
  if (!windowBefore) throw new Error('No visible window anchor captured');
  await js(`await new Promise((resolve) => setTimeout(resolve, 1200)); return true;`);
  const windowAfter = await firstVisibleAnchor(env);
  if (!windowAfter || windowAfter.key !== windowBefore.key || windowAfter.text !== windowBefore.text || Math.abs(windowAfter.offset - windowBefore.offset) > 2) {
    throw new Error(`Live window rolled past its paused anchor: before=${JSON.stringify(windowBefore)} after=${JSON.stringify(windowAfter)}`);
  }
  await check(`document.querySelector('[data-testid="jump-to-latest"]') !== null`, 'Jump remains available when newer groups exist beyond the window');
  await click('[data-testid="jump-to-latest"]');
  await wait(`!document.querySelector('[data-testid="jump-to-latest"]') && ${atTail}`, 'jump returns to the latest live window');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('STREAM-LINE-60')`, 'stream finishes');

  // ---- Raw entry / back, scope statement, no legacy checkbox ----
  await selectTab(env, 'Output');
  await env.textClick('button', 'View raw event log');
  await wait(`document.querySelector('[data-testid="raw-event-log"]')`, 'raw event log opens');
  await check(`document.querySelector('[data-testid="raw-scope"]')?.textContent.includes('at most 5,000') && document.querySelector('[data-testid="raw-scope"]')?.textContent.includes('not necessarily the complete history')`, 'raw scope statement is visible');
  await check(`!document.querySelector('[data-testid="activity-panel"] input[type="checkbox"], [data-testid="activity-panel"] [role="checkbox"]')`, 'legacy raw checkbox is gone');
  await check(`document.querySelector('[data-testid="raw-event-log"]')?.textContent.includes('"type"')`, 'raw log shows stored event kinds');
  await env.textClick('button', 'Back to output');
  await wait(`!document.querySelector('[data-testid="raw-event-log"]')`, 'back returns to the digest');

  // ---- Live: a paused mid-list reader survives tools-group expansion while streaming ----
  await openAndRun(env, 'Live tools stream');
  await selectTab(env, 'Live');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('TOOLS-CTX-20')`, 'enough live groups for a long list');
  await wheelUp(env);
  await wait(`document.querySelector('[data-testid="jump-to-latest"]')`, 'mid-list wheel pauses and shows Jump to latest');
  await settleScroll(env);
  const toolsBefore = await firstVisibleAnchor(env);
  const firstDomKey = await js<string | null>(`return document.querySelector('[data-testid="transcript-viewport"] [data-anchor]')?.dataset.anchor ?? null;`);
  if (!toolsBefore || toolsBefore.key === firstDomKey) {
    throw new Error(`Paused anchor is not mid-list (first visible === first rendered): either the window is too short to scroll, or a restore already reset the reader to the top. before=${JSON.stringify(toolsBefore)} firstDom=${JSON.stringify(firstDomKey)}`);
  }
  await wait(`document.querySelector('.live-tools-group [data-slot="collapsible-trigger"]')`, 'a collapsed tools group is available');
  await js(`document.querySelector('.live-tools-group [data-slot="collapsible-trigger"]').click(); return true;`);
  await wait(`document.querySelector('.live-tools-group [data-slot="collapsible-content"]')`, 'tools group expands');
  // The paused window is anchor-centred, so groups beyond it never render; commits land
  // every 250 ms regardless — let real time pass (the established idiom for paused drift).
  await js(`await new Promise((resolve) => setTimeout(resolve, 1500)); return true;`);
  await settleScroll(env);
  const toolsMid = await firstVisibleAnchor(env);
  if (!toolsMid || toolsMid.key !== toolsBefore.key || toolsMid.text !== toolsBefore.text || Math.abs(toolsMid.offset - toolsBefore.offset) > 2) {
    throw new Error(`Paused anchor moved across expansion and streaming: before=${JSON.stringify(toolsBefore)} mid=${JSON.stringify(toolsMid)}`);
  }
  await wheelUp(env);
  await settleScroll(env);
  const toolsWheeled = await firstVisibleAnchor(env);
  if (!toolsWheeled || toolsWheeled.key === toolsBefore.key) {
    throw new Error(`Wheel while paused did not move the reader: before=${JSON.stringify(toolsBefore)} wheeled=${JSON.stringify(toolsWheeled)}`);
  }
  await js(`await new Promise((resolve) => setTimeout(resolve, 1500)); return true;`);
  await settleScroll(env);
  const toolsCommitted = await firstVisibleAnchor(env);
  if (!toolsCommitted || toolsCommitted.key !== toolsWheeled.key || toolsCommitted.text !== toolsWheeled.text || Math.abs(toolsCommitted.offset - toolsWheeled.offset) > 2) {
    throw new Error(`Post-wheel anchor moved across streaming commits: wheeled=${JSON.stringify(toolsWheeled)} committed=${JSON.stringify(toolsCommitted)}`);
  }
  await wait(`document.querySelector('[data-testid="status-label"][data-status="succeeded"]')`, 'live tools stream completes');
  // The Output section below reads the digest tab, as the Raw section left it.
  await selectTab(env, 'Output');

  // ---- Output: pause while cards keep arriving, anchor stability ----
  await openAndRun(env, 'Output stream');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('NODE-2-LINE-1')`, 'second output card arrives');
  await wheelUp(env);
  await wait(`document.querySelector('[data-testid="jump-to-latest"]')`, 'output wheel pauses');
  await settleScroll(env);
  const cardBefore = await firstVisibleAnchor(env);
  if (!cardBefore) throw new Error('No visible card anchor captured');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('NODE-4-LINE-1')`, 'later output cards arrive while paused');
  const cardAfter = await firstVisibleAnchor(env);
  if (!cardAfter || cardAfter.key !== cardBefore.key || cardAfter.text !== cardBefore.text || Math.abs(cardAfter.offset - cardBefore.offset) > 2) {
    throw new Error(`Output anchor moved while paused: before=${JSON.stringify(cardBefore)} after=${JSON.stringify(cardAfter)}`);
  }
  await click('[data-testid="jump-to-latest"]');
  await wait(`!document.querySelector('[data-testid="jump-to-latest"]') && ${atTail}`, 'output jump returns to the tail');
  await wait(`document.querySelector('[data-testid="status-label"][data-status="succeeded"]')`, 'output stream completes');
  const showMore = `[...document.querySelectorAll('[data-testid="transcript-viewport"] button')].find((button) => button.textContent.trim() === 'Show more')`;
  await wait(`${showMore}`, 'clamped output offers Show more');
  await js(`(${showMore}).click()`);
  await wait(`[...document.querySelectorAll('[data-testid="transcript-viewport"] button')].some((button) => button.textContent.trim() === 'Show less')`, 'Show less stays available after expanding');
  await env.textClick('[data-testid="transcript-viewport"] button', 'Show less');
  await wait(`${showMore}`, 'collapsed output returns to Show more');

  // ---- A live update to the same open message group must re-render in place ----
  await openAndRun(env, 'Live deltas');
  await selectTab(env, 'Live');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('DELTA-TWO') && document.querySelector('[data-testid="status-label"][data-status="running"]')`, 'a delta on the same open Live group renders while the run is still running');
  await wait(`document.querySelector('[data-testid="status-label"][data-status="succeeded"]')`, 'live delta stream completes');

  // ---- Raw: a bounded window must still reach the earlier retained record ----
  await openAndRun(env, 'Raw window');
  await selectTab(env, 'Output');
  await env.textClick('button', 'View raw event log');
  await wait(`document.querySelector('[data-testid="raw-event-log"]')?.textContent.includes('RAW-LINE-420')`, 'raw window opens at the newest record');
  await check(`${atTail}`, 'raw window starts at the tail');
  await focusWidget('[data-testid="transcript-viewport"]');
  await pressKey(env, 'Home');
  await wait(`document.querySelector('[data-testid="raw-event-log"]')?.textContent.includes('RAW-LINE-1')`, 'paused raw scrolling reaches the earliest retained record');
  await wait(`document.querySelector('[data-testid="jump-to-latest"]') !== null`, 'raw pause shows the Jump control');
  await check(`!${atTail}`, 'raw scrolling away from the newest record is paused');
  await click('[data-testid="jump-to-latest"]');
  await wait(`!document.querySelector('[data-testid="jump-to-latest"]') && ${atTail}`, 'raw jump returns to the newest window');

  // ---- Failing stream: stderr opens on the running→failed transition ----
  await openAndRun(env, 'Failing stream');
  await selectTab(env, 'Live');
  await wait(`document.querySelector('.live-message')`, 'stderr group appears while running');
  await check(`!document.body.innerText.includes('ERR-LINE-1')`, 'stderr stays collapsed while the node runs');
  await wait(`document.querySelector('[data-testid="status-label"][data-status="failed"]')`, 'streaming node fails');
  await wait(`document.body.innerText.includes('ERR-LINE-1')`, 'stderr opens when the node fails');

  // ---- Live long text: unbroken tokens wrap inside bubbles instead of widening them ----
  const LONG_TOKEN = 'LONG-' + 'x'.repeat(795);
  const LONG2_TOKEN = 'LONG2-' + 'x'.repeat(794);
  const TOOL_TOKEN = 'TOOL-' + 'x'.repeat(795);
  await openAndRun(env, 'Live long text');
  await selectTab(env, 'Live');
  await wait(`document.querySelector('[data-testid="transcript-viewport"]')?.textContent.includes('LONG-')`, 'long-text bubble appears');
  await wait(`document.querySelector('[data-testid="status-label"][data-status="failed"]')`, 'long-text node fails');
  await wait(`[...document.querySelectorAll('.live-message')].some((el) => el.querySelector('[data-slot="collapsible-content"]') && el.textContent.includes(${JSON.stringify(LONG_TOKEN)}))`, 'long-text stderr flat group opens with the full token');
  await wait(`document.querySelector('.live-tools-group [data-slot="collapsible-trigger"]')`, 'a collapsed tools group is available for long text');
  await js(`document.querySelector('.live-tools-group [data-slot="collapsible-trigger"]').click(); return true;`);
  await wait(`document.querySelector('.live-tools-group [data-slot="collapsible-content"]')`, 'long-text tools group expands');
  await js(`document.querySelector('.live-tools-group [data-slot="collapsible-content"] [data-slot="collapsible-trigger"]').click(); return true;`);
  await wait(`document.querySelector('.live-tools-group [data-slot="collapsible-content"] .live-code-block')`, 'long-text tool item expands to its code block');
  await check(`(() => { const vp = ${viewport}; if (!vp) return false; const r = vp.getBoundingClientRect(); if (vp.scrollWidth > vp.clientWidth) return false; return [...vp.querySelectorAll('.live-message, .live-tools-group')].every((el) => el.getBoundingClientRect().right <= r.right + 2); })()`, 'long-text live bubbles stay inside the viewport without horizontal scroll');
  // Thinking previews are truncated while collapsed; expanding must wrap, not widen.
  const THINK_TOKEN = 'THINK-' + 'x'.repeat(795);
  await js(`document.querySelector('.live-thinking [data-slot="collapsible-trigger"]').click(); return true;`);
  await wait(`[...document.querySelectorAll('.live-thinking [data-slot="collapsible-content"] div')].some((el) => el.textContent.includes(${JSON.stringify(THINK_TOKEN)}))`, 'long-text thinking expands with the full token');
  await check(`(() => { const vp = ${viewport}; if (!vp) return false; const el = [...vp.querySelectorAll('.live-thinking [data-slot="collapsible-content"] div')].find((d) => d.textContent.includes(${JSON.stringify(THINK_TOKEN)}) && ![...d.querySelectorAll('div')].some((x) => x.textContent.includes(${JSON.stringify(THINK_TOKEN)}))); return !!el && getComputedStyle(el).overflowWrap === 'anywhere' && vp.scrollWidth <= vp.clientWidth; })()`, 'long-text thinking wraps anywhere without horizontal scroll');
  await check(`document.querySelector('[data-testid="transcript-viewport"] .live-message')?.textContent.includes(${JSON.stringify(LONG_TOKEN)})`, 'long-text bubble keeps the full unbroken token');
  await check(`[...document.querySelectorAll('[data-testid="transcript-viewport"] .live-message')].some((el) => el.textContent.includes(${JSON.stringify(LONG2_TOKEN)}))`, 'long-text backticked bubble keeps the full unbroken token');
  // Computed-style checks, not class checks: break-word also wraps in a constrained block, so
  // geometry alone passes on unfixed code. The wrapping contract is overflow-wrap: anywhere.
  await check(`(() => { const smallest = (token) => [...document.querySelectorAll('[data-testid="transcript-viewport"] .live-message div')].find((el) => el.textContent.includes(token) && ![...el.querySelectorAll('div')].some((d) => d.textContent.includes(token))); return [${JSON.stringify(LONG_TOKEN)}, ${JSON.stringify(LONG2_TOKEN)}].every((token) => { const el = smallest(token); return el && getComputedStyle(el).overflowWrap === 'anywhere'; }); })()`, 'long-text prose and backticked bubbles compute overflow-wrap: anywhere');
  await check(`(() => { const el = [...document.querySelectorAll('[data-testid="transcript-viewport"] .live-message [data-slot="collapsible-content"] div')].find((d) => d.textContent.includes(${JSON.stringify(LONG_TOKEN)}) && ![...d.querySelectorAll('div')].some((x) => x.textContent.includes(${JSON.stringify(LONG_TOKEN)}))); return !!el && getComputedStyle(el).overflowWrap === 'anywhere'; })()`, 'long-text stderr flat group computes overflow-wrap: anywhere');
  await check(`[...document.querySelectorAll('[data-testid="transcript-viewport"] .live-message')].filter((el) => el.textContent.includes(${JSON.stringify(LONG_TOKEN)})).length >= 2`, 'long-text stderr flat group keeps the full unbroken token');
  await check(`(() => { const fenced = [...document.querySelectorAll('.live-code-block')].filter((el) => el.closest('.live-message')); if (!fenced.length) return false; return fenced.every((el) => { const m = el.closest('.live-message').getBoundingClientRect(); const b = el.getBoundingClientRect(); return b.left >= m.left - 2 && b.right <= m.right + 2 && b.top >= m.top - 2 && b.bottom <= m.bottom + 2; }); })()`, 'long-text fenced code block stays inside its bubble');
  await check(`(() => { const pre = document.querySelector('.live-tools-group [data-slot="collapsible-content"] .live-code-block'); if (!pre || !pre.textContent.includes(${JSON.stringify(TOOL_TOKEN)})) return false; const g = pre.closest('.live-tools-group').getBoundingClientRect(); const b = pre.getBoundingClientRect(); return b.left >= g.left - 2 && b.right <= g.right + 2 && b.top >= g.top - 2 && b.bottom <= g.bottom + 2; })()`, 'long-text tool code block stays inside its tools group');
  await snap('-transcripts');
}
