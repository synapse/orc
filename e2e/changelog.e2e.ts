import { Menu } from 'electron';
import type { SmokeEnv } from './utils.ts';

/** The native menu callback is the same one the OS invokes. */
function clickChangelogMenu(env: SmokeEnv) {
  const item = Menu.getApplicationMenu()?.getMenuItemById('app-changelog');
  if (!item?.click) throw new Error('Missing Changelog... menu item');
  item.click(item, env.win, {} as Electron.KeyboardEvent);
}

export async function runChangelogNotice(env: SmokeEnv) {
  const { wait, check, click, app, snap } = env;
  await wait(`document.querySelector('[data-testid="changelog-dialog"][data-open]')`, 'changelog opens automatically after an update');
  await wait(`document.querySelector('[data-testid="changelog-markdown"]')`, 'changelog renders its release description');
  await check(`document.querySelector('[data-testid="changelog-dialog"]')?.textContent.includes(${JSON.stringify(`What’s new in Orc ${app.getVersion()}`)})`, 'changelog names the installed version');
  await check(`(() => { const body = document.querySelector('[data-testid="changelog-markdown"]'); const heading = body?.querySelector('h2'); return !!body && body.querySelectorAll('h2').length === 1 && body.querySelectorAll('ul li').length >= 2 && body.querySelectorAll('strong').length === 1 && body.querySelectorAll('code').length === 1 && body.querySelector('a[href="https://example.com/orc/changelog"]') && heading && getComputedStyle(heading).fontWeight === '600' && parseFloat(getComputedStyle(heading).fontSize) > parseFloat(getComputedStyle(body).fontSize); })()`, 'Markdown headings, lists, emphasis, code and links render');
  await check(`(() => { const body = document.querySelector('[data-testid="changelog-markdown"]'); return !!body && !body.querySelector('img, script') && body.textContent.includes('<script>') && !window.__orcChangelogPwned; })()`, 'release HTML is inert and remote images do not load automatically');
  await check(`(() => { const body = document.querySelector('[data-testid="changelog-body"]'); return !!body && body.scrollHeight > body.clientHeight; })()`, 'long release notes scroll in the dialog body');
  await check(`(() => {
    const dialog = document.querySelector('[data-testid="changelog-dialog"]');
    const close = document.querySelector('[data-testid="changelog-close"]');
    const body = document.querySelector('[data-testid="changelog-body"]');
    if (!dialog || !close || !body) return false;
    const d = dialog.getBoundingClientRect(), c = close.getBoundingClientRect(), b = body.getBoundingClientRect();
    return c.width > 0 && c.height > 0 && c.left + c.right > d.left + d.right && c.bottom > b.bottom && c.bottom <= d.bottom && close.textContent.trim() === 'Close';
  })()`, 'the Close button stays visible at the bottom right outside the scrolling body');
  await snap('-changelog');

  await click('[data-testid="changelog-close"]');
  await wait(`!document.querySelector('[data-testid="changelog-dialog"]')`, 'Close hides the changelog');
  await check(`document.querySelectorAll('[data-testid="changelog-dialog"]').length === 0`, 'only one changelog dialog is mounted');
}

/** Run last: restoring a hidden smoke window changes window focus for the rest of the sweep. */
export async function runChangelogMenu(env: SmokeEnv) {
  const { wait, check, win } = env;
  clickChangelogMenu(env);
  await wait(`document.querySelectorAll('[data-testid="changelog-dialog"]').length === 1`, 'Changelog... reopens the same dialog');
  await check(`document.querySelector('[data-testid="changelog-markdown"]')?.textContent.includes('Long release note paragraph 80')`, 'the menu reuses the installed version’s rendered notes');
  // Initial dialog focus lands on the next frame; Escape only reaches the dialog's dismiss
  // handler once focus is inside it rather than on the inert trigger behind it.
  await wait(`document.querySelector('[data-testid="changelog-dialog"]')?.contains(document.activeElement)`, 'Changelog dialog takes focus');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await wait(`!document.querySelector('[data-testid="changelog-dialog"]')`, 'Escape hides the changelog');
}
