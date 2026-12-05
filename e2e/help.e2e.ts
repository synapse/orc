import type { SmokeEnv } from './utils.ts';


export async function runHelp(env: SmokeEnv) {
  const {
    wait, check, click, textClick, fill, snap,
  } = env;


    // Help is a searchable guide rendered from Markdown, not a separate documentation window.
    await click('[data-testid="nav-rail"] [aria-label="Help and docs"]');
    await wait(`document.querySelector('[data-testid="help-dialog"][data-state="open"]')`, 'help dialog opens');
    await check(`document.querySelectorAll('[data-testid="help-dialog"] nav[aria-label="Documentation sections"] button').length >= 12`, 'help lists the guide sections in a table of contents');
    await textClick('[data-testid="help-dialog"] nav[aria-label="Documentation sections"] button', 'Node settings');
    await check(`document.querySelector('[data-testid="markdown-body"]')?.innerHTML.includes('<code>')`, 'help renders Markdown as HTML');
    await snap('-help');
    await fill('[data-testid="help-dialog"] input[type="search"]', 'output port');
    await wait(`document.querySelector('[data-testid="help-dialog"] [role="status"]')?.textContent.includes('matching')`, 'help search filters sections');
    await wait(`document.querySelector('[data-testid="markdown-body"] mark[data-help-hit]')`, 'help search highlights the matching text');
    await check(`document.querySelector('[data-testid="markdown-body"]')?.textContent.toLowerCase().includes('output ports')`, 'help search opens the matching section');
    await snap('-help-search');
    await fill('[data-testid="help-dialog"] input[type="search"]', 'zzzz');
    await check(`document.querySelector('[data-testid="help-dialog"]')?.textContent.includes('No sections match')`, 'help search reports no matches');
    await check(`(() => { const p = [...document.querySelectorAll('[data-testid="help-dialog"] p')].find((el) => el.textContent.includes('No sections match')); return !!p && p.getBoundingClientRect().height < 100; })()`, 'no-match message renders as one compact paragraph');
    await snap('-help-no-match');
    await fill('[data-testid="help-dialog"] input[type="search"]', '');
    await textClick('[data-testid="help-dialog"] nav[aria-label="Documentation sections"] button', 'Troubleshooting');
    await check(`document.querySelector('[data-testid="markdown-body"]')?.textContent.includes('Validate reports a port problem')`, 'help table of contents opens the selected section');
    await click('[data-testid="help-dialog"] [aria-label="Close dialog"]');
    await wait(`!document.querySelector('[data-testid="help-dialog"]')`, 'help dialog closes');
}


