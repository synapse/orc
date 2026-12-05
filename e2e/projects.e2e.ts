import type { SmokeEnv } from './utils.ts';


export async function runProjectCreate(env: SmokeEnv) {
  const {
    wait, check, click, textClick, fill, snap,
  } = env;


    // A folder selection returns a temporary directory only in smoke mode.
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await textClick('[data-testid="library-footer"] button', 'New project');
    await wait(`document.querySelector('[data-testid="project-dialog"][data-state="open"]')`, 'named project creation dialog');
    await snap('-project-dialog');
    await fill('[data-testid="project-dialog"] input', 'Named smoke project');
    await click('[data-testid="project-dialog"] [data-testid="folder-picker"]');
    await wait(`document.querySelector('[data-testid="project-dialog"] [data-testid="primary-action"]:not(:disabled)')`, 'project folder selected');
    await click('[data-testid="project-dialog"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="workspace-empty"] h1')?.textContent === 'Build your first workflow'`, 'folder project creation');
    await check(`document.querySelector('[data-testid="project-name"]').textContent === 'Named smoke project'`, 'project uses the supplied name');
    await check(`!document.querySelector('[aria-label="Project workflows"]') && !document.querySelector('[data-testid="new-workflow-tab"]')`, 'a project without workflows shows no empty workflow tab strip');
    await check(`(() => { const empty = document.querySelector('[data-testid="workspace-empty"]'); const canvas = document.querySelector('[data-testid="canvas-drop"]'); if (!empty || !canvas) return false; const a = empty.getBoundingClientRect(); const b = canvas.getBoundingClientRect(); return Math.abs(a.left - b.left) <= 1 && Math.abs(a.width - b.width) <= 1; })()`, 'the empty workspace state fills and centers in the canvas');
}





export async function runProjectRemove(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, pressText, snap,
  } = env;


    // Remove through the UI and real IPC without touching the linked folder.
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await textClick('[data-testid="library-footer"] button', 'New project');
    await wait(`document.querySelector('[data-testid="project-dialog"][data-state="open"]')`, 'removable project dialog');
    await fill('[data-testid="project-dialog"] input', 'Removable project');
    await click('[data-testid="project-dialog"] [data-testid="folder-picker"]');
    await wait(`document.querySelector('[data-testid="project-dialog"] [data-testid="primary-action"]:not(:disabled)')`, 'removal folder picked');
    await click('[data-testid="project-dialog"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="project-name"]').textContent === 'Removable project'`, 'removable project selected');
    await click('[data-testid="nav-rail"] [aria-label="Projects"]');
    await click('[aria-label="Remove Removable project"]');
    await wait(`document.querySelector('[role="dialog"][data-state="open"] [data-variant="destructive"]')`, 'project removal confirmation');
    await check(`document.querySelector('[role="dialog"][data-state="open"]').textContent.includes('files will be kept')`, 'project removal explains folder preservation');
    await textClick('[role="dialog"][data-state="open"] [data-testid="dialog-footer"] button', 'Cancel');
    await check(`(await window.orc.listProjects()).some(p=>p.name==='Removable project')`, 'cancel preserves the project');
    await click('[aria-label="Remove Removable project"]');
    await click('[role="dialog"][data-state="open"] [data-variant="destructive"]');
    await wait(`!(await window.orc.listProjects()).some(p=>p.name==='Removable project')`, 'project removal reaches persistent store');
    await wait(`document.querySelector('[data-testid="project-name"]') && document.querySelector('[data-testid="project-name"]').textContent !== 'Removable project'`, 'removing current project selects a remaining project');
    await js(`[...document.querySelectorAll('[data-testid="project-card-open"]')].find(el=>el.textContent.includes('Orc demo')).click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Plan & build'`, 'restored demo after removal');
    await click('[data-testid="nav-rail"] [aria-label="Workflows"]');

    await click('[data-testid="nav-rail"] [aria-label="Nodes library"]');
    await pressText('[data-testid="activity-tabs"] button', 'Output');
    await js(`document.querySelectorAll('[data-sonner-toast] [data-close-button]').forEach(button=>button.click()); document.querySelector('[data-testid="library-scroll"]').scrollTop=0;`);
    await snap('-workspace');
}


