import type { SmokeEnv } from './utils.ts';
import { BUILTIN_PROVIDERS } from '../src/core/schema.ts';


export async function runProviders(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, selectOptions, acceptConfirm, cancelConfirm, press, pressText, snap,
  } = env;


    // Back to the workflow the provider checks below expect, with an agent node selected.
    await pressText('[data-testid="workflow-tab"]', 'Failure example');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'return to the failed workflow after port checks');
    await click('[data-node-id="comments"]');
    await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'node inspector restored after port checks');
    // Provider management uses the real preferences UI and persistent IPC store.
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await textClick('[data-testid="providers-body"] nav button', 'Pi');
    await wait(`!!document.querySelector('[data-testid="provider-homepage"]')`, 'Pi home page link renders');
    await check(`(() => { const link = document.querySelector('[data-testid="provider-homepage"]'); const bar = document.querySelector('[data-testid="provider-row-actions"]'); return !!link && link.getAttribute('href') === 'https://pi.dev' && link.getAttribute('target') === '_blank' && link.getAttribute('rel') === 'noreferrer' && link.textContent.trim() === 'Homepage' && !!link.querySelector('svg') && bar?.contains(link) && [...(bar?.querySelectorAll('button') ?? [])].map(b=>b.textContent).join(',').includes('Restore defaults') && link.getBoundingClientRect().left > (bar?.querySelector('button')?.getBoundingClientRect().left ?? 0); })()`, 'Pi home page link sits right of the action buttons in the actions bar, opens externally, and carries an icon');
    await click('#provider-enabled');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'disabled provider saved');
    await check(`(await window.orc.listProviders()).find(p=>p.id==='pi').enabled===false && (await window.orc.detectProviders()).find(p=>p.id==='pi').version==='Disabled'`, 'disabled provider persists and skips CLI detection');
    await press('[data-testid="node-inspector"] [data-node-tab="configure"]');
    await press('[data-testid="node-inspector"] [data-node-tab="execution"]');
    const providerChoices = await selectOptions('[data-testid="node-inspector"]', 'Provider');
    await check(`!${JSON.stringify(providerChoices)}.includes('pi')`, 'disabled provider is absent from node choices');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await textClick('[data-testid="providers-body"] nav button', 'Pi');
    await check(`[...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'Enable provider')?.parentElement?.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')!=='true' && document.querySelector('[data-testid="providers-body"] nav [aria-current="true"]').textContent.includes('Disabled')`, 'disabled provider can still be managed');
    await check(`document.querySelector('[data-testid="provider-homepage"]')?.getAttribute('href') === 'https://pi.dev'`, 'home page link stays available while Pi is disabled');
    await snap('-provider-disabled');
    await click('#provider-enabled');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'provider re-enabled');
    await check(`(await window.orc.listProviders()).find(p=>p.id==='pi').enabled===true`, 'provider re-enables without recreation');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await textClick('[data-testid="providers-body"] nav button', 'Pi');
    await textClick('[data-testid="providers-body"] [data-testid="provider-pane"] button', 'Remove provider');
    await cancelConfirm();
    await check(`document.querySelector('[data-testid="providers-body"] nav [aria-current="true"]').textContent.includes('Pi')`, 'cancelling provider removal preserves it');
    await textClick('[data-testid="providers-body"] [data-testid="provider-pane"] button', 'Remove provider');
    await acceptConfirm();
    await check(`document.querySelector('[data-testid="providers-body"] nav [aria-current="true"]')`, 'removing provider selects a remaining provider');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'removed provider saved');
    await check(`!(await window.orc.listProviders()).some(p=>p.id==='pi')`, 'removed built-in stays removed after reading the store');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    for (let remaining = BUILTIN_PROVIDERS.length - 1; remaining > 0; remaining--) { await textClick('[data-testid="providers-body"] [data-testid="provider-pane"] button', 'Remove provider'); await acceptConfirm(); }
    await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"]').textContent.includes('No providers configured')`, 'removing the last provider shows a usable empty state');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'empty provider list saved');
    await check(`(await window.orc.listProviders()).length===0`, 'all providers can be removed');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    const offeredBuiltins = BUILTIN_PROVIDERS.filter((builtin) => builtin.id !== 'custom').length;
    for (const name of ['Claude Code', 'Codex', 'Pi', 'OMP', 'Hermes', 'OpenCode', 'Freehand']) {
      await textClick('[data-testid="providers-body"] nav button', '+ Add provider');
      await wait(`!!document.querySelector('[data-testid="providers-add-popover"]')`, `add provider popover opens for ${name}`);
      await click(`[data-testid="providers-add-popover"] button[aria-label="Add ${name}"]`);
    }
    await check(`document.querySelectorAll('[data-testid="providers-body"] nav [data-testid="pname"]').length===${offeredBuiltins}`, 'built-in providers can be added back');
    await textClick('[data-testid="preferences-footer"] button', 'Save providers');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'restored providers saved');
    await check(`(await window.orc.listProviders()).length===${offeredBuiltins}`, 'added provider definitions persist');
    // Dragging reorders the provider list; the saved order drives the default; disabling the first demotes it.
    const dragProvider = (source: string, target: string, below: boolean) => js(`
      const rows = [...document.querySelectorAll('[data-testid="providers-body"] nav li')];
      const src = rows.find((r) => r.textContent.includes(${JSON.stringify(source)}));
      const dst = rows.find((r) => r.textContent.includes(${JSON.stringify(target)}));
      if (!src || !dst) throw new Error('missing provider rows');
      const transfer = new DataTransfer();
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
      const rect = dst.getBoundingClientRect();
      const y = rect.top + rect.height * ${below ? '0.75' : '0.25'};
      dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: y }));
      dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientY: y }));
    `);
    const saveProvidersClick = () => js(`const button=[...document.querySelectorAll('[data-testid="preferences-footer"] button')].find((b) => b.textContent.includes('Save providers')); if (!button) throw new Error('missing Save providers button'); button.click();`);
    const rowOrder = `[...document.querySelectorAll('[data-testid="providers-body"] nav li [data-testid="pname"] > span')].map((el) => el.textContent?.trim() ?? '').join(',')`;
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await dragProvider('Codex', 'Codex', true);
    await check(`[...document.querySelectorAll('[data-testid="preferences-footer"] button')].find((b) => b.textContent.includes('Save providers')).disabled===true`, 'dragging a provider onto its own slot leaves Save disabled');
    await dragProvider('Claude Code', 'Codex', true);
    // Adding a built-in clones it (builtinCopy): rows read "X (copy)" and store ids gain a "-2" suffix.
    await wait(`document.querySelector('[data-testid="providers-body"] nav li [data-testid="pname"] > span')?.textContent.trim()==='Codex (copy)'`, 'dragging the first provider under the second reorders the list');
    await check(`${rowOrder}==='Codex (copy),Claude Code (copy),Pi (copy),OMP (copy),Hermes (copy),OpenCode (copy),Freehand (copy)'`, 'the reordered provider list keeps every other row in place');
    await saveProvidersClick();
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'reordered providers saved');
    await check(`(await window.orc.listProviders()).map((p) => p.id).join(',')==='codex-2,claude-2,pi-2,omp-2,hermes-2,opencode-2,freehand-2'`, 'the dragged provider order persists in the store');
    await click('[aria-label="Preferences"]');
    await press('#preferences-providers-tab');
    await check(`${rowOrder}.startsWith('Codex (copy),Claude Code (copy)')`, 'the persisted order is shown again after reopening');
    await textClick('[data-testid="providers-body"] nav li button', 'Codex');
    await wait(`!!document.querySelector('[data-testid="provider-homepage"]')`, 'Codex copy home page link renders');
    await check(`document.querySelector('[data-testid="provider-homepage"]')?.getAttribute('href') === 'https://developers.openai.com/codex/'`, 'a copied provider keeps its kind home page link');
    await click('#provider-enabled');
    await wait(`${rowOrder}==='Claude Code (copy),Pi (copy),OMP (copy),Hermes (copy),OpenCode (copy),Freehand (copy),Codex (copy)'`, 'disabling the first provider demotes it under the last enabled one');
    await saveProvidersClick();
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'demoted provider order saved');
    await check(`(await window.orc.listProviders()).map((p) => p.id).join(',')==='claude-2,pi-2,omp-2,hermes-2,opencode-2,freehand-2,codex-2' && (await window.orc.listProviders()).find((p) => p.id==='codex-2').enabled===false`, 'the demoted provider persists under the last enabled one');
    await check(`!document.querySelector('dialog, [popover]') && !document.querySelector('[popover-open]')`, 'no native dialog or popover elements remain');
}


