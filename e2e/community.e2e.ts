import type { SmokeEnv } from './utils.ts';

/**
 * Community plugins: the Community tab in the three library sections, exercised against the offline
 * `ORC_COMMUNITY_DIR` fixture (see src/main/smoke.ts). Covers listing, the open/`+`/drag/skill-attach/
 * workflow-add flows (the untrusted warning fires when content is committed, never when an entry is
 * opened for review; skills are copied into the store with content-equivalent reuse) and the offline
 * stale-cache fallback.
 */
export async function runCommunity(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, pressText, dropCommunityNode,
  } = env;

  const clearToasts = () => js(`document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button => button.click());`);
  const switchCommunityTab = (scope: string) => js(`const el=[...document.querySelectorAll(${JSON.stringify(scope + ' [role="tab"]')})].find(el=>el.textContent.trim()==='Community'); if(!el) throw new Error('missing Community tab'); el.focus(); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.click();`);

  // ── A. Nodes tab: listing, provenance badge, amber border ──
  await click('[data-testid="nav-rail"] [aria-label="Nodes library"]');
  await wait(`document.querySelector('[data-testid="library-heading"] h2')?.textContent === 'Nodes'`, 'nodes library view');
  await switchCommunityTab('aside[aria-label="Nodes library"]');
  await wait(`[...document.querySelectorAll('[data-testid="library-node"]')].some(el=>el.textContent.includes('Demo agent'))`, 'community node listed');
  await check(`document.querySelector('[data-testid="community-banner"]')?.textContent.includes('Community catalog')`, 'community banner shows the fresh catalog');
  await check(`(() => { const row=[...document.querySelectorAll('[data-testid="library-node"]')].find(el=>el.textContent.includes('Demo agent')); return !!row && !!row.querySelector('[data-testid="community-badge"]') && row.className.includes('border-amber-500/40') && !row.querySelector('.untrusted-strip'); })()`, 'community node row carries the provenance badge and amber border, not a strip');
  await check(`(() => { const row=[...document.querySelectorAll('[data-testid="library-node"]')].find(el=>el.textContent.includes('Demo agent')); const badge=row.querySelector('[data-testid="community-badge"]'); return badge.textContent.trim()===''; })()`, 'community node badge stays icon-only');
  await check(`(() => { const row=[...document.querySelectorAll('[data-testid="library-node"]')].find(el=>el.textContent.includes('Demo agent')); const badge=row.querySelector('[data-testid="community-badge"]'); const plus=row.querySelector('[data-testid="icon-button"]'); const gap=plus.getBoundingClientRect().left - badge.getBoundingClientRect().right; return getComputedStyle(badge.closest('span')).opacity==='0' && gap >= -2 && gap <= 12; })()`, 'community globe hides until hover and sits beside the + button');
  await js(`document.querySelector('[data-testid="library-node"] [data-testid="community-badge"]').click();`);
  await wait(`document.querySelector('[data-testid="community-popover"]')?.textContent.includes('Community content')`, 'badge popover explains the community content');
  await check(`(() => { const p=document.querySelector('[data-testid="community-popover"]'); return p.textContent.includes('local/') && !p.querySelector('[href*="github.com"]'); })()`, 'popover shows the local-feed provenance and, correctly, no GitHub link');
  await js(`document.querySelector('[data-testid="library-node"] [data-testid="community-badge"]').click();`);
  await wait(`!document.querySelector('[data-testid="community-popover"]')`, 'popover closes on second click');

  // Opening a community node is review, not commit: the editor opens, no untrusted toast fires.
  await clearToasts();
  await js(`[...document.querySelectorAll('[data-testid="library-node"]')].find(el=>el.textContent.includes('Demo agent')).querySelector('[data-testid="lib-item"]').click();`);
  await wait(`document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'community node editor opens from the row');
  await check(`![...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('Untrusted community content'))`, 'opening a community node shows no untrusted toast');
  await textClick('[data-testid="node-editor"] [data-testid="dialog-footer"] button', 'Cancel');
  await wait(`!document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'opened community node cancels cleanly');

  // ── B. "+" add path: warning at adopt time, cancel-safe editor ──
  await clearToasts();
  await js(`const row=[...document.querySelectorAll('[data-testid="library-node"]')].find(el=>el.textContent.includes('Demo agent')); const btn=row.querySelector('[data-testid="icon-button"]'); btn.focus(); btn.click();`);
  await wait(`[...document.querySelectorAll('[data-sonner-toast][data-type="warning"]')].some(el=>el.textContent.includes('Untrusted community content'))`, 'untrusted warning fires at add time');
  await wait(`document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'community node editor opens');
  await textClick('[data-testid="node-editor"] [data-testid="dialog-footer"] button', 'Cancel');
  await wait(`!document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'unmodified community draft cancels cleanly');
  await wait(`(await window.orc.getSkills()).some(s=>s.id==='skill-demo' && s.name==='Demo skill' && !('source' in s) && s.instructions.includes('Demo community skill instructions'))`, 'adopted community skill is copied to the store');
  await check(`document.querySelectorAll('[data-testid="canvas-node"]').length === 5`, 'cancel leaves the canvas untouched');

  // ── C. Drag path: warn, insert with re-mapped skills, delete back ──
  await clearToasts();
  await dropCommunityNode('node-demo');
  await wait(`[...document.querySelectorAll('[data-testid="canvas-node"]')].some(el=>el.textContent.includes('Demo agent'))`, 'community node inserted by drag');
  await check(`(() => { const node=[...document.querySelectorAll('[data-testid="canvas-node"]')].find(el=>el.textContent.includes('Demo agent')); return !!node.querySelector('[data-testid="community-node-badge"]'); })()`, 'community node on the canvas carries the provenance globe');
  await wait(`[...document.querySelectorAll('[data-sonner-toast][data-type="warning"]')].some(el=>el.textContent.includes('Untrusted community content'))`, 'drag-insert warns about the untrusted community node');
  await wait(`[...document.querySelectorAll('[data-testid="canvas-node"]')].some(el=>el.textContent.includes('Demo agent') && [...el.querySelectorAll('[data-testid="skill-chip"]')].some(chip=>chip.textContent.includes('Demo skill')))`, 'community node references the store skill');
  await click('[aria-label="Delete selected node"]');
  await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 5`, 'inserted node deleted cleanly');

  // ── D. Skills attach path ──
  await click('[data-node-id="comments"]');
  await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'comments node selected');
  await click('[data-testid="nav-rail"] [aria-label="Skills library"]');
  await wait(`document.querySelector('[data-testid="library-heading"] h2')?.textContent === 'Skills'`, 'skills library view');
  await switchCommunityTab('aside[aria-label="Skills library"]');
  await wait(`[...document.querySelectorAll('[data-testid="library-skill"]')].some(el=>el.textContent.includes('Demo skill'))`, 'community skill listed');
  await check(`(() => { const row=[...document.querySelectorAll('[data-testid="library-skill"]')].find(el=>el.textContent.includes('Demo skill')); return !!row && !!row.querySelector('[data-testid="community-badge"]') && row.className.includes('border-amber-500/40') && !row.querySelector('.untrusted-strip'); })()`, 'community skill row carries the provenance badge and amber border, not a strip');
  await check(`(() => { const row=[...document.querySelectorAll('[data-testid="library-skill"]')].find(el=>el.textContent.includes('Demo skill')); const globe=row.querySelector('[data-testid="community-badge"]'); const attach=row.querySelector('[aria-label^="Attach"]'); return !row.querySelector('[data-testid="save-community-skill"]') && !!globe && !!attach && !!(globe.compareDocumentPosition(attach) & Node.DOCUMENT_POSITION_FOLLOWING); })()`, 'no save button; the globe precedes and the attach + button is the last item in the row');
  await clearToasts();
  await js(`const row=[...document.querySelectorAll('[data-testid="library-skill"]')].find(el=>el.textContent.includes('Demo skill')); const btn=row.querySelector('[data-testid="icon-button"]'); if (btn.disabled) throw new Error('attach button should enable with a node selected'); btn.focus(); btn.click();`);
  await wait(`[...document.querySelectorAll('[data-sonner-toast][data-type="warning"]')].some(el=>el.textContent.includes('Untrusted community content'))`, 'attach warns before copying');
  await wait(`[...document.querySelectorAll('[data-node-id="comments"] [data-testid="skill-chip"]')].some(chip=>chip.textContent.includes('Demo skill'))`, 'community skill attached to the selected node');
  await check(`(await window.orc.getSkills()).filter(s=>s.name==='Demo skill').length === 1`, 'attach reuses the existing store copy');

  // ── E. Workflow add path ──
  await click('[data-testid="nav-rail"] [aria-label="Workflows"]');
  await wait(`document.querySelector('[data-testid="library-heading"] h2')?.textContent === 'Workflows'`, 'workflow library view');
  await switchCommunityTab('aside[aria-label="Workflow library"]');
  await wait(`[...document.querySelectorAll('[data-testid="workflow-card"]')].some(el=>el.textContent.includes('Demo community workflow'))`, 'community workflow listed');
  await check(`(() => { const card=[...document.querySelectorAll('[data-testid="workflow-card"]')].find(el=>el.textContent.includes('Demo community workflow')); const badge=card.querySelector('[data-testid="community-badge"]'); return !!badge && badge.textContent.includes('Community'); })()`, 'community workflow card carries the labelled pill badge');
  // Inspect: the card's click target opens the read-only graph preview behind the community border.
  await js(`[...document.querySelectorAll('[data-testid="workflow-card"]')].find(el=>el.querySelector('h3')?.textContent.includes('Demo community workflow')).querySelector('[data-testid="workflow-inspect"]').click();`);
  await wait(`document.querySelector('[data-testid="workflow-preview"][data-state="open"]')`, 'community workflow preview opens');
  await check(`(() => { const p=document.querySelector('[data-testid="workflow-preview"]'); return p.className.includes('border-amber-500/50') && !!p.querySelector('.react-flow') && p.querySelectorAll('.react-flow__node').length===3; })()`, 'community preview shows the 3-node graph behind an amber border');
  await pressText('[data-testid="workflow-preview"] [data-testid="dialog-footer"] button', 'Close');
  await wait(`!document.querySelector('[data-testid="workflow-preview"][data-state="open"]')`, 'community workflow preview closes');
  await js(`const card=[...document.querySelectorAll('[data-testid="workflow-card"]')].find(el=>el.querySelector('h3')?.textContent.includes('Demo community workflow')); const btn=card.querySelector('[data-testid="add-workflow"]'); btn.focus(); btn.click();`);
  await wait(`[...document.querySelectorAll('[data-sonner-toast][data-type="warning"]')].some(el=>el.textContent.includes('Untrusted community content'))`, 'workflow add warns before adopting');
  await wait(`document.querySelector('[data-testid="dialog"] input[aria-label="Workflow name"]')`, 'community workflow opens its settings');
  // The adoption flow re-renders the dialog as it lands (skills save, then setShowSettings(true)), so a
  // one-shot click can land on a stale button. Re-click against fresh, connected buttons until it closes.
  for (let attempt = 0; attempt < 20; attempt++) {
    await js(`const el=[...document.querySelectorAll('[data-testid="dialog"] button')].find(el=>el.isConnected && el.textContent.includes('Cancel')); if (el) { el.focus(); el.click(); }`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (await js(`!document.querySelector('[data-testid="dialog"][data-state="open"]')`)) break;
  }
  await wait(`!document.querySelector('[data-testid="dialog"][data-state="open"]')`, 'community workflow settings close without saving');
  await check(`(await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId)).workflows.some(w=>w.name==='Demo community workflow' && w.nodes.some(n=>n.id==='demo' && n.type==='agent' && (n.skillIds ?? []).join(',')==='skill-demo'))`, 'community workflow embeds its resolved node and store skill');
  await check(`(await window.orc.getSkills()).filter(s=>s.name==='Demo skill').length === 1`, 'workflow adoption reuses the existing store copy');

  // ── F. Offline fallback against the same snapshot ──
  const savedDir = process.env.ORC_COMMUNITY_DIR;
  process.env.ORC_COMMUNITY_DIR = '/does/not/exist';
  try {
    await js(`document.querySelector('[data-testid="community-refresh"]').click();`);
    await wait(`document.querySelector('[data-testid="community-banner"]')?.textContent.includes('Offline — showing cached content')`, 'offline refresh serves cached content');
  } finally {
    process.env.ORC_COMMUNITY_DIR = savedDir;
  }
  await js(`document.querySelector('[data-testid="community-refresh"]').click();`);
  await wait(`document.querySelector('[data-testid="community-banner"]')?.textContent.includes('Community catalog')`, 'refresh restores the live catalog');

  // ── G. Restore the workflows sidebar for the later sections ──
  await js(`const el=[...document.querySelectorAll('aside[aria-label="Workflow library"] [role="tab"]')].find(el=>el.textContent.trim()==='Library'); if(!el) throw new Error('missing Library tab'); el.focus(); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.click();`);
  await wait(`!document.querySelector('[data-testid="community-banner"]')`, 'library view restored with its Import button');
  await pressText('[data-testid="workflow-tab"]', 'Failure example');
  await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'back on the failed workflow');
  await click('[data-node-id="comments"]');
  await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'comments node selected for the next sections');
}
