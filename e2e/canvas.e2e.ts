import type { SmokeEnv } from './utils.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';


export async function runCanvas(env: SmokeEnv) {
  const {
    wait, check, click, dropLibraryNode,
  } = env;


    // Dragging inserts the node immediately: selected, dirty, and with no editor modal.
    await dropLibraryNode('project-tests');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 4`, 'drag inserts a node immediately');
    await check(`!document.querySelector('[data-testid="node-editor"][data-state="open"]')`, 'drag does not open the node editor');
    await check(`document.querySelector('[data-testid="node-inspector"]') && [...document.querySelectorAll('[data-testid="canvas-node"]')].some(node=>node.getAttribute('data-selected')==='true')`, 'dropped node is selected and opens the inspector');
    await check(`(() => { const shadowFree = (v) => v === 'none' || v.split(/,(?![^(]*\\))/).every(seg => /rgba\\(0, 0, 0, 0\\)/.test(seg) || seg.includes('#0000')); const cards = [...document.querySelectorAll('[data-testid="canvas-node"]:not([data-selected="true"])')]; return cards.length > 0 && cards.every(n => shadowFree(getComputedStyle(n).boxShadow)); })()`, 'canvas nodes render without a box shadow');
    await check(`(() => { const sel=document.querySelector('[data-testid="canvas-node"][data-selected="true"]'); if(!sel) return false; const cs=getComputedStyle(sel); const dark=document.documentElement.classList.contains('dark'); return cs.getPropertyValue('--node-selection').trim()===(dark ? '#a1a1a1' : '#737373') && cs.borderColor !== 'rgb(0, 0, 0)' && cs.borderColor !== 'rgb(10, 10, 10)'; })()`, 'selected node border uses the theme-appropriate gray selection token, not black');
    await check(`document.querySelector('[data-testid="canvas-toolbar"] button[title^="Save project"]')?.textContent.trim() === 'Save'`, 'dropped node marks the workflow dirty');
    await dropLibraryNode('project-tests');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 5`, 'a second drag inserts another node');
    await check(`(() => { const ids=[...document.querySelectorAll('[data-testid="canvas-node"]')].map(node=>node.getAttribute('data-node-id')); return ids.length===5 && new Set(ids).size===5; })()`, 'repeated drops create independent node ids');
    await check(`(await window.orc.getLibrary()).length === ${BUILTIN_LIBRARY.length} && !!(await window.orc.getLibrary()).find(entry=>entry.id==='project-tests')`, 'dropping never mutates the library');
    await click('[aria-label="Close node inspector"]');
}


