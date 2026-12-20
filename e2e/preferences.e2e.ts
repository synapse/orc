import type { SmokeEnv } from './utils.ts';


export async function runPreferences(env: SmokeEnv) {
  const {
    js, wait, check, click, fill, selectOptions, focusWidget, press, pressText, snap, nativeTheme,
  } = env;


    await click('[aria-label="Preferences"]');
    await wait(`document.querySelector('[data-testid="preferences-dialog"][data-open]')`, 'preferences open');
    await check(`document.querySelector('#preferences-general-tab').getAttribute('aria-selected')==='true' && document.querySelector('#preferences-appearance').hidden && document.querySelector('#preferences-providers').hidden && document.querySelector('#preferences-support').hidden`, 'General is the default preferences section');
    await press('#preferences-general-tab');
    await focusWidget('#preferences-general-tab');
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    await wait(`document.activeElement?.id==='preferences-appearance-tab'`, 'ArrowRight moves focus to the Appearance tab');
    await press('#preferences-providers-tab');
    await wait(`document.querySelector('#preferences-providers-tab').getAttribute('aria-selected')==='true'`, 'Providers section opens');
    await check(`document.querySelector('#preferences-general').hidden && !document.querySelector('#preferences-providers').hidden`, 'only selected preferences panel is visible');
    await press('#preferences-support-tab');
    await wait(`document.querySelector('#preferences-support-tab').getAttribute('aria-selected')==='true'`, 'Support section opens');
    await check(`(() => { const panel = document.querySelector('#preferences-support'); const img = panel?.querySelector('img'); const card = img?.parentElement; if (!panel || !img || !card) return false; const r = img.getBoundingClientRect(), p = panel.getBoundingClientRect(), c = card.getBoundingClientRect(); return Math.round(r.width) === 100 && Math.round(r.height) === 100 && Math.abs((c.left + c.right) / 2 - (p.left + p.right) / 2) < 12 && Math.abs((c.top + c.bottom) / 2 - (p.top + p.bottom) / 2) < 12; })()`, 'Support page is centered with a 100px logo');
    await check(`(() => { const panel = document.querySelector('#preferences-support'); const link = panel?.querySelector('a[href="https://github.com/synapse/orc-community"]'); return !!link && (panel?.textContent ?? '').includes('Contribute to the community library') && (panel?.textContent ?? '').includes('workflow, node or skill'); })()`, 'Support ends with a community contribution invite');
    await snap('-support');
    await press('#preferences-appearance-tab');
    await wait(`document.querySelector('#preferences-appearance-tab').getAttribute('aria-selected')==='true'`, 'Appearance section opens');
    await check(`document.querySelectorAll('[data-testid^="light-theme-"]').length===10 && document.querySelectorAll('[data-testid^="dark-theme-"]').length===10`, 'Appearance offers ten light and ten dark themes');
    await check(`getComputedStyle(document.querySelector('[data-testid="preview-light-sage"]')).backgroundColor==='rgb(244, 248, 243)' && getComputedStyle(document.querySelector('[data-testid="preview-dark-forest"]')).backgroundColor==='rgb(7, 18, 12)'`, 'previews render each palette inside their own subtree');
    await click('[data-testid="mode-dark"]');
    await check(`document.documentElement.dataset.theme==='neutral' && document.documentElement.classList.contains('dark') && JSON.parse(localStorage.getItem('orc-theme')).mode==='dark'`, 'dark mode applies and persists immediately');
    await check(`getComputedStyle(document.body).backgroundColor==='rgb(10, 10, 10)'`, 'shadcn dark tokens apply alongside the theme attribute');
    await click('[data-testid="light-theme-sage"]');
    await click('[data-testid="dark-theme-forest"]');
    await click('[data-testid="mode-light"]');
    await check(`document.documentElement.dataset.theme==='sage' && !document.documentElement.classList.contains('dark') && document.querySelector('[data-testid="light-theme-sage"]').hasAttribute('data-checked') && getComputedStyle(document.body).backgroundColor==='rgb(244, 248, 243)'`, 'light mode uses the selected light theme');
    await snap('-preferences-light');
    await click('[data-testid="mode-dark"]');
    await check(`document.documentElement.dataset.theme==='forest' && document.documentElement.classList.contains('dark') && document.querySelector('[data-testid="dark-theme-forest"]').hasAttribute('data-checked') && getComputedStyle(document.body).backgroundColor==='rgb(7, 18, 12)'`, 'dark mode uses the selected dark theme');
    await snap('-preferences-dark');
    await press('#preferences-general-tab');
    await check(`document.querySelector('[data-testid="update-actions"] button').textContent==='Check for updates'`, 'update controls render in General preferences');
    await wait(`document.querySelector('[data-testid="auto-update"][role="checkbox"]')?.getAttribute('aria-checked')==='true'`, 'automatic updates default on');
    await click('[data-testid="auto-update"]');
    await wait(`document.querySelector('[data-testid="auto-update"][role="checkbox"]').getAttribute('aria-checked')==='false'`, 'automatic updates can be disabled from General preferences');
    await click('[data-testid="update-actions"] button');
    await wait(`document.querySelector('[data-testid="update-status"]').textContent.includes('packaged builds')`, 'manual update check reports development/smoke mode without network access');
    await check(`[...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('packaged builds'))`, 'update state reaches the notification through the preload bridge');
    await check(`[...document.querySelectorAll('[data-sonner-toast]')].find(el=>el.textContent.includes('packaged builds'))?.querySelector('[data-close-button]') && ![...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('Dismiss'))`, 'update notice is a standard toast with a close button and no Dismiss button');
    await js(`[...document.querySelectorAll('[data-sonner-toast]')].find(el=>el.textContent.includes('packaged builds'))?.querySelector('[data-close-button]')?.click()`);
    await wait(`![...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.textContent.includes('packaged builds'))`, 'update notification can be dismissed with the toast close button');
    await check(`!(await window.orc.getUpdateState()).visible`, 'update dismissal persists in the main process');
    await press('#preferences-providers-tab');
    await wait(`document.querySelector('#preferences-providers-tab').getAttribute('aria-selected')==='true'`, 'Providers section opens');
    await check(`new Set([...document.querySelectorAll('[data-testid="providers-body"] nav [data-testid="pname"]')].map(el=>Math.round(el.getBoundingClientRect().left))).size===1`, 'provider names have consistent left alignment');
      await pressText('[data-testid="provider-tabs"] button', 'Models');
      const providerPermissionValues = await selectOptions('[data-testid="providers-body"]', 'Default *');
  const catalogPermissionValues = await js<string[]>(`return (await window.orc.listProviders())[0].permissions`);
  await check(`JSON.stringify(${JSON.stringify(providerPermissionValues.slice(1))})===JSON.stringify(${JSON.stringify(catalogPermissionValues)})`, 'provider permission choices come from the JSON catalog');
    await pressText('[data-testid="provider-tabs"] button', 'ACP');
    await check(`!!document.querySelector('[data-testid="provider-acp"]')`, 'ACP settings live in their own tab');
    await check(`[...document.querySelectorAll('[data-testid="provider-acp"] button')].some((button) => button.textContent.includes('Install ACP adapter'))`, 'ACP adapter install action is available');
    await snap('-provider-acp');
    await pressText('[data-testid="provider-tabs"] button', 'Execution');
    await wait(`document.querySelector('[data-testid="provider-tabs"] [aria-selected="true"]')?.textContent.trim() === 'Execution'`, 'Execution tab is active');
    const providerTabScroll = await js<{ has: boolean; moved: boolean; top: number; after: number }>(`return (() => {
      const tabs = document.querySelector('[data-testid="provider-tabs"]');
      const list = tabs?.querySelector('[data-slot="tabs-list"]');
      const viewport = tabs?.querySelector('[data-slot="tabs-content"] [data-slot="scroll-area-viewport"]');
      if (!tabs || !list || !viewport) return { has: false, moved: false, top: 0, after: 0 };
      const top = list.getBoundingClientRect().top;
      viewport.scrollTop = 240;
      const after = list.getBoundingClientRect().top;
      const moved = viewport.scrollTop > 0;
      viewport.scrollTop = 0;
      return { has: true, moved, top, after };
    })()`);
    await check(`(() => { const r = ${JSON.stringify(providerTabScroll)}; return r.has && Math.abs(r.after - r.top) < 1; })()`, 'provider tab content has its own scroller and the tab strip stays fixed');
    await snap('-provider-execution');
    await wait(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('discovered skills'))?.parentElement?.querySelector('[role="checkbox"]')`, 'CLI skill switch renders');
    await check(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('discovered skills'))?.parentElement?.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')!=='true'`, 'automatic CLI skill loading is off by default');
    await click('#use-cli-skills');
    await press('#preferences-general-tab');
    await press('#preferences-providers-tab');
    await wait(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('discovered skills'))?.parentElement?.querySelector('[role="checkbox"]')`, 'CLI skill switch is back after tab switching');
    await check(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('discovered skills'))?.parentElement?.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')==='true'`, 'CLI skill opt-in survives preferences tab switching');
    await click('#use-cli-skills');
    await pressText('[data-testid="provider-tabs"] button', 'General');
    const originalProviderName = await js<string>(`return document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input').value`);
    await fill('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input', 'Unsaved provider draft');
    await press('#preferences-general-tab');
    await press('#preferences-providers-tab');
    await check(`document.querySelector('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input').value==='Unsaved provider draft'`, 'provider drafts survive tab switching');
    await fill('[data-testid="providers-body"] [data-testid="provider-pane"] [data-testid="field"] input', originalProviderName);
    await snap('-providers');
    await press('#preferences-appearance-tab');
    const previousSystemTheme = nativeTheme.themeSource;
    try {
      await click('[data-testid="mode-auto"]');
      nativeTheme.themeSource = 'dark';
      await wait(`document.documentElement.dataset.theme==='forest' && document.documentElement.classList.contains('dark')`, 'Auto follows system dark appearance with the dark theme');
      nativeTheme.themeSource = 'light';
      await wait(`document.documentElement.dataset.theme==='sage' && !document.documentElement.classList.contains('dark')`, 'Auto follows system light appearance with the light theme');
      await click('[data-testid="dark-theme-neutral"]');
      await click('[data-testid="light-theme-neutral"]');
      await click('[data-testid="mode-dark"]');
      await check(`document.documentElement.dataset.theme==='neutral' && document.documentElement.classList.contains('dark')`, 'explicit dark mode restores the neutral workspace theme');
    } finally { nativeTheme.themeSource = previousSystemTheme; }
    await click('[aria-label="Close preferences"]');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences close');
    await snap('-workspace-dark');
    await check(`(() => { const tab = document.querySelector('[data-testid="workflow-tab"][aria-selected="true"]'); const list = tab && tab.closest('[data-slot="tabs-list"]'); if (!tab || !list) return false; const ctx = document.createElement('canvas').getContext('2d'); const rgba = (value) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; }; const over = (fg, bg) => [0, 1, 2].map((i) => Math.round(fg[i] * (fg[3] / 255) + bg[i] * (1 - fg[3] / 255))); const lum = ([r, g, b]) => { const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); }; const page = over(rgba(getComputedStyle(document.body).backgroundColor), [255, 255, 255]); const listBg = over(rgba(getComputedStyle(list).backgroundColor), page); const tabBg = over(rgba(getComputedStyle(tab).backgroundColor), listBg); const [hi, lo] = [lum(tabBg), lum(listBg)].sort((a, b) => b - a); return (hi + 0.05) / (lo + 0.05) >= 1.25; })()`, 'the selected workflow tab keeps its own surface against the dark tab strip');
    await click('[aria-label="Preferences"]');
    await press('#preferences-appearance-tab');
    await check(`document.querySelector('[data-testid="mode-dark"]').hasAttribute('data-pressed')`, 'appearance selection survives reopening preferences');
    await click('[data-testid="mode-light"]');
    await click('[aria-label="Close preferences"]');
}


