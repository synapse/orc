import { app, dialog, nativeTheme, type BrowserWindow } from 'electron';
import { tooltipArrowIsOnEdge } from '../src/core/tooltip-arrow.ts';
import fs from 'node:fs';
import os from 'node:os';

/**
 * Shared context for the e2e smoke sweep.
 *
 * `runSmoke` builds one of these per sweep and passes it to each section file. Keeping
 * the helpers here means the per-section files hold the actual checks, not the machinery.
 */
export interface SmokeEnv {
  win: BrowserWindow;
  screenshot: string;
  errors: string[];
  dialog: typeof dialog;
  nativeTheme: typeof nativeTheme;
  app: typeof app;
  fs: typeof fs;
  os: typeof os;
  getStep(): string;
  js<T = unknown>(body: string): Promise<T>;
  wait(condition: string, label: string, attempts?: number): Promise<void>;
  check(condition: string, label: string): Promise<void>;
  /** Polls (not single-shot) until the open tooltip showing `expectedText` has its arrow
   *  on the anchor-facing edge, using the pure predicate in src/core/tooltip-arrow.ts. */
  checkTooltipArrow(expectedText: string, label: string): Promise<void>;
  click(selector: string): Promise<void>;
  textClick(selector: string, text: string): Promise<void>;
  fill(selector: string, value: string): Promise<void>;
  combobox(scope: string, label: string): string;
  selectField(scope: string, label: string, option: string): Promise<void>;
  selectOptions(scope: string, label: string): Promise<string[]>;
  acceptConfirm(): Promise<void>;
  cancelConfirm(): Promise<void>;
  focusWidget(selector: string): Promise<void>;
  press(selector: string): Promise<void>;
  pressText(selector: string, text: string): Promise<void>;
  snap(suffix: string): Promise<void>;
  renameViaSettings(name: string): Promise<void>;
  /** Drop a built-in library entry onto the canvas. */
  dropLibraryNode(entryId: string): Promise<void>;
  /** Drop a community library entry onto the canvas. */
  dropCommunityNode(entryId: string): Promise<void>;
  /** Drop a skill onto a target element (canvas node or a canvas area). */
  dropSkill(target: string, id: string): Promise<void>;
}

export function createSmokeEnv(win: BrowserWindow, screenshot: string, errors: string[]): SmokeEnv {
  let step = 'start';

  const getStep = () => step;

  const setStep = (label: string) => { step = label; };

  const js = <T = unknown>(body: string): Promise<T> =>
    win.webContents.executeJavaScript(`(async () => { ${body} })()`);

  const wait = async (condition: string, label: string, attempts = 100) => {
    setStep(label);
    for (let i = 0; i < attempts; i++) {
      if (await js<boolean>(`return !!(${condition})`)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out: ${label}`);
  };

  const check = async (condition: string, label: string) => {
    if (!await js<boolean>(`return !!(${condition})`)) throw new Error(label);
    setStep(label);
    console.log(`smoke: ${label}`);
  };

  const checkTooltipArrow = async (expectedText: string, label: string) => {
    // Poll via wait(): the opening transition animates rects, and a single-shot
    // check could measure a mid-transition popup. The predicate is injected from
    // src/core/tooltip-arrow.ts (self-contained, no imports) so the browser and
    // the unit tests exercise the same geometry rules.
    const geometry = `(() => {
      const content = [...document.querySelectorAll('[data-slot="tooltip-content"][data-open]')].find((e) => e.textContent.includes(${JSON.stringify(expectedText)}));
      if (!content) return false;
      const arrow = content.querySelector('div[aria-hidden="true"][data-side]');
      if (!arrow) return false;
      const side = arrow.getAttribute('data-side');
      const rtl = document.documentElement.dir === 'rtl';
      const physical = side === 'inline-start' ? (rtl ? 'right' : 'left') : side === 'inline-end' ? (rtl ? 'left' : 'right') : side;
      if (physical !== 'top' && physical !== 'bottom' && physical !== 'left' && physical !== 'right') return false;
      const p = content.getBoundingClientRect();
      const a = arrow.getBoundingClientRect();
      const texts = [];
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const range = document.createRange();
        range.selectNode(node);
        const t = range.getBoundingClientRect();
        texts.push({ left: t.left, top: t.top, right: t.right, bottom: t.bottom });
      }
      return (${tooltipArrowIsOnEdge.toString()})(
        { left: p.left, top: p.top, right: p.right, bottom: p.bottom },
        { left: a.left, top: a.top, right: a.right, bottom: a.bottom },
        physical,
        texts,
      );
    })()`;
    await wait(geometry, label);
  };

  const click = async (selector: string) => { await js(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('Missing '+${JSON.stringify(selector)}); el.focus(); el.click();`); }

  const textClick = async (selector: string, text: string) => { await js(`const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.includes(${JSON.stringify(text)})); if (!el) throw new Error('Missing '+${JSON.stringify(text)}); el.focus(); el.click();`); }

  const fill = async (selector: string, value: string) => { await js(`const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true }));`); }

  /** Fill the input/textarea of a field found by its exact label text. */
  const combobox = (scope: string, label: string) => `[...document.querySelectorAll('${scope} [data-testid="field"]')].find(el=>{ const text=el.querySelector('label')?.textContent ?? ''; return ${JSON.stringify(label)}.endsWith('*') ? text.startsWith(${JSON.stringify(label)}.slice(0,-1)) : text===${JSON.stringify(label)}; })?.querySelector('[role="combobox"]')`;

  /** Open a shadcn Select found by field label and click the option with this text. */
  const selectField = async (scope: string, label: string, option: string) => {
    await js(`const trigger=${combobox(scope, label)}; if(!trigger) throw new Error('Missing select field '+${JSON.stringify(label)}); trigger.focus(); trigger.click();`);
    await wait(`document.querySelector('[role="listbox"]')`, `options for ${label}`);
    await js(`const option=[...document.querySelectorAll('[role="option"]')].find(el=>el.textContent.trim()===${JSON.stringify(option)}); if(!option) throw new Error('Missing option '+${JSON.stringify(option)}); option.click();`);
    // Option clicks close the popup asynchronously; poll briefly before the hard wait.
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!await js<boolean>(`return !!document.querySelector('[role="listbox"]')`)) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await wait(`!document.querySelector('[role="listbox"][data-open]')`, `select closes for ${label}`);
  };

  /** Option values of a shadcn Select, read from an open listbox. */
  const selectOptions = async (scope: string, label: string) => {
    await js(`const trigger=${combobox(scope, label)}; if(!trigger) throw new Error('Missing select field '+${JSON.stringify(label)}); trigger.focus(); trigger.click();`);
    await wait(`document.querySelector('[role="listbox"]')`, `options for ${label}`);
    const values = await js<string[]>(`return [...document.querySelectorAll('[role="option"]')].map(el=>el.getAttribute('data-value'))`);
    // The dismiss listener attaches after the popup mounts, so re-send Escape until the
    // listbox unmounts instead of assuming the first dispatch lands.
    for (let attempt = 0; attempt < 6; attempt++) {
      if (!await js<boolean>(`return !!document.querySelector('[role="listbox"]')`)) break;
      await js(`document.querySelector('[role="listbox"]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await wait(`!document.querySelector('[role="listbox"][data-open]')`, `select closes for ${label}`);
    return values;
  };

  const acceptConfirm = async () => {
    await wait(`document.querySelector('[role="alertdialog"][data-open]')`, 'confirmation dialog');
    await click('[data-testid="confirm-accept"]');
    await wait(`!document.querySelector('[role="alertdialog"][data-open]')`, 'confirmation accepted');
  };

  const cancelConfirm = async () => {
    await wait(`document.querySelector('[role="alertdialog"][data-open]')`, 'confirmation dialog');
    await textClick('[role="alertdialog"][data-open] button', 'Cancel');
    await wait(`!document.querySelector('[role="alertdialog"][data-open]')`, 'confirmation cancelled');
  };

  /** Focus a control and wait until the renderer agrees, so key events land where intended. */
  const focusWidget = async (selector: string) => {
    for (let i = 0; i < 40; i++) {
      if (await js<boolean>(`const el=document.querySelector(${JSON.stringify(selector)}); if(!el) return false; el.focus(); return document.activeElement===el;`)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Could not focus ${selector}`);
  };

  const press = async (selector: string) => { await js(`const el=document.querySelector(${JSON.stringify(selector)}); if(!el) throw new Error('Missing '+${JSON.stringify(selector)}); el.focus(); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.click();`); }

  const pressText = async (selector: string, text: string) => { await js(`const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent.includes(${JSON.stringify(text)})); if(!el) throw new Error('Missing '+${JSON.stringify(text)}); el.focus(); el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0})); el.click();`); }

  const snap = async (suffix: string) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.writeFileSync(screenshot.replace(/\.png$/, `${suffix}.png`), (await win.webContents.capturePage()).toPNG());
  };

  // Workflow renaming happens in the Workflow settings dialog; it marks the project dirty.
  const renameViaSettings = async (name: string) => {
    await click('[aria-label="Workflow settings"]');
    await wait(`document.querySelector('[role="dialog"][data-open]')`, 'workflow settings dialog');
    await fill('input[aria-label="Workflow name"]', name);
    await textClick('[role="dialog"][data-open] [data-testid="dialog-footer"] button', 'Save changes');
    await wait(`!document.querySelector('[role="dialog"][data-open]')`, 'workflow settings saved');
  };

  const dropWithMime = (mime: string, entryId: string) => js(`const transfer = new DataTransfer(); transfer.setData(${JSON.stringify(mime)},${JSON.stringify(entryId)}); const canvas=document.querySelector('[data-testid="canvas-drop"]'), r=canvas.getBoundingClientRect(); canvas.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:r.x+200,clientY:r.y+200}));`);

  const dropLibraryNode = async (entryId: string) => { await dropWithMime('application/orc-lib', entryId); };

  const dropCommunityNode = async (entryId: string) => { await dropWithMime('application/orc-lib-community', entryId); };

  const dropSkill = async (target: string, id: string) => { await js(`const transfer=new DataTransfer(); transfer.setData('application/orc-skill',${JSON.stringify(id)}); const el=document.querySelector(${JSON.stringify(target)}); el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));`); };

  return {
    win, screenshot, errors, dialog, nativeTheme, app, fs, os,
    getStep, js, wait, check, checkTooltipArrow, click, textClick, fill, combobox,
    selectField, selectOptions, acceptConfirm, cancelConfirm,
    focusWidget, press, pressText, snap, renameViaSettings,
    dropLibraryNode, dropCommunityNode, dropSkill,
  };
}

