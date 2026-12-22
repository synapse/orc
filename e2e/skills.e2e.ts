import type { SmokeEnv } from './utils.ts';
import { BUILTIN_SKILLS } from '../src/core/catalogs.ts';


export async function runSkills(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, snap, win,
    dropSkill, dropLibraryNode,
  } = env;


    await click('[data-testid="nav-rail"] [aria-label="Skills library"]');
    await check(`document.querySelectorAll('[data-testid="library-skill"]').length === ${BUILTIN_SKILLS.length}`, `${BUILTIN_SKILLS.length} independent skills render in their own library`);
    await check(`(() => { const byName = {}; for (const row of document.querySelectorAll('[data-testid="library-skill"]')) { const svg = row.querySelector('.node-icon svg'); if (svg) byName[row.querySelector('strong').textContent] = svg.outerHTML; } const shieldA = byName['Deployment verification']; const shieldB = byName['Untrusted input handling']; const distinct = [shieldA, byName['Cross-version compatibility'], byName["Karpathy's guidelines"], byName['Programming as Theory Building']]; return !!shieldA && shieldA === shieldB && distinct.every(Boolean) && new Set(distinct).size === 4; })()`, 'sidebar skill rows render distinct icons per skills.json icon (no Bot fallback)');
    await check(`(() => { const row=document.querySelector('[data-testid="library-skill"]'); return !!row && ['border','bg-card','text-card-foreground','rounded-lg','hover:bg-accent'].every((c)=>row.className.includes(c)) && !row.className.includes('shadow'); })()`, 'skill rows carry the rounded card background');
    await check(`(() => { const row=document.querySelector('[data-testid="library-skill"]'); const name=row.querySelector('strong').textContent; row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:new DataTransfer()})); const ghost=[...document.querySelectorAll('body > div')].find(d=>d.style.left==='-9999px' && d.textContent===name && d.querySelector('.node-icon')); row.dispatchEvent(new DragEvent('dragend',{bubbles:true})); return !!ghost; })()`, 'dragging a skill shows the compact icon-and-name ghost');
    await textClick('[data-testid="lib-item"]', 'Frontend UI engineering');
    await wait(`document.querySelector('[data-testid="skill-editor"][data-open]')`, 'skill editor');
    await snap('-skill-editor');
    await check(`document.querySelector('[data-testid="skill-editor"] [data-testid="prompt-textarea"]').value.includes('# Frontend UI Engineering') && !document.querySelector('[data-testid="skill-editor"] [aria-label="Model"]')`, 'skill editor contains instructions without execution settings');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await wait(`!document.querySelector('[data-testid="skill-editor"][data-open]')`, 'escape closes skill editor');
    await check(`document.activeElement?.classList.contains('lib-item')`, 'dialog restores focus to library item');
    await dropSkill('[data-testid="canvas-drop"]', 'skill-frontend-ui-engineering');
    await check(`document.querySelectorAll('[data-testid="canvas-node"]').length === 5 && !document.querySelector('[data-testid="node-editor"][data-open]')`, 'dropping a skill on empty canvas creates no node');
    await dropSkill('[data-node-id="echo"]', 'skill-frontend-ui-engineering');
    await wait(`!!([...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].find(el=>el.textContent.includes('skills cannot be attached')))`, 'script skill drop is rejected');
    await check(`document.querySelectorAll('[data-node-id="echo"] [data-testid="skill-chip"]').length === 0`, 'script node stays unchanged after rejected skill drop');
    await js(`const notice=[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].find(el=>el.textContent.includes('skills cannot be attached')); notice.querySelector('[data-close-button]').click();`);
    await dropLibraryNode('planner');
    await wait(`document.querySelectorAll('[data-testid="canvas-node"]').length === 6`, 'planner node added for skill drops');
    await dropSkill('[aria-label^="agent node Planner"][data-testid="canvas-node"]', 'skill-frontend-ui-engineering');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'skill drop attaches to an agent node');
    await dropSkill('[aria-label^="agent node Planner"][data-testid="canvas-node"]', 'skill-frontend-ui-engineering');
    await check(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'duplicate skill drop is ignored');
    await dropSkill('[aria-label^="agent node Planner"][data-testid="canvas-node"]', 'skill-code-review-and-quality');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 2`, 'multiple skills attach to one node');
    await check(`!document.querySelector('[aria-label^="agent node Planner"] [data-testid="skill-reference-label"]')`, 'node skills are active instructions');
    await click('[aria-label^="agent node Planner"]');
    await wait(`document.querySelector('[data-testid="node-inspector"] [data-testid="skill-attachments"]')`, 'inspector attachment controls');
    await click('[data-testid="node-inspector"] [aria-label="Move Code review and quality earlier"]');
    await wait(`document.querySelector('[data-testid="attached-skill-name"]').textContent.includes('Code review')`, 'skills can be reordered');
    await click('[data-testid="node-inspector"] [aria-label="Detach Frontend UI engineering"]');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'skill removal affects only the selected node');
    await click('[data-testid="node-inspector"] [data-testid="attach-skill-trigger"]');
    await wait(`document.querySelector('[data-testid="attach-skill-picker"] [data-slot="command-input"]')`, 'attach-skill combobox opens from the inspector trigger');
    await fill('[data-testid="attach-skill-picker"] [data-slot="command-input"]', 'Frontend UI');
    await wait(`[...document.querySelectorAll('[data-testid="attach-skill-option"]')].filter(el=>el.textContent.includes('Frontend UI engineering')).length === 1 && document.querySelectorAll('[data-testid="attach-skill-option"]').length === 1`, 'typing in the combobox filters the skill options');
    await textClick('[data-testid="attach-skill-option"]', 'Frontend UI engineering');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 2 && document.querySelector('[data-testid="attached-skill-list"]').textContent.includes('Frontend UI engineering') && !document.querySelector('[data-testid="attach-skill-picker"]')`, 'selecting a combobox option attaches the skill and closes the picker');
    await click('[data-testid="node-inspector"] [aria-label="Detach Frontend UI engineering"]');
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 1`, 'combobox-attached skill detaches to restore the smoke sequence');
    await click('[data-testid="nav-rail"] [aria-label="Skills library"]');
    await textClick('[data-testid="library-footer"] button', 'Create skill');
    await wait(`document.querySelector('[data-testid="skill-editor"][data-open]')`, 'custom skill creation');
    await fill('[data-testid="skill-editor"] [data-testid="field"] input', 'Smoke custom skill');
    await fill('[data-testid="skill-editor"] [data-testid="prompt-textarea"]', 'Original smoke instructions');
    await click('[data-testid="skill-editor"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`[...document.querySelectorAll('[data-testid="library-skill"]')].some(el=>el.textContent.includes('Smoke custom skill'))`, 'custom skill saved');
    await js(`const item=[...document.querySelectorAll('[data-testid="library-skill"]')].find(el=>el.textContent.includes('Smoke custom skill')); item.querySelector('[data-testid="icon-button"]').click();`);
    await wait(`document.querySelectorAll('[aria-label^="agent node Planner"] [data-testid="skill-chip"]').length === 2`, 'keyboard-accessible attach button uses selected node');
    await textClick('[data-testid="library-skill"] [data-testid="lib-item"]', 'Smoke custom skill');
    await fill('[data-testid="skill-editor"] [data-testid="field"] input', 'Updated smoke skill');
    await fill('[data-testid="skill-editor"] [data-testid="prompt-textarea"]', 'Updated smoke instructions');
    await click('[data-testid="skill-editor"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[aria-label^="agent node Planner"]').textContent.includes('Updated smoke skill')`, 'library edits update existing attachment labels');
    await snap('-attachments');
}





export async function runSkillIpc(env: SmokeEnv) {
  const {
    js, wait, check, fs, dialog, screenshot,
  } = env;


    // `more` echoes its stdin like `cat`, and ships in System32 on every Windows install (bare `cat` is not a Windows binary).
    const catCommand = process.platform === 'win32' ? 'more' : '/bin/cat';
    await js(`const skill=(await window.orc.getSkills()).find(s=>s.name==='Updated smoke skill');
      window.__skillRunId=await window.orc.startRun({workflow:{schemaVersion:1,id:'smoke-skills-runtime',name:'Skill execution',skills:[{...skill,instructions:'Stale embedded instructions'}],nodes:[
        {id:'start',type:'start',position:{x:0,y:0},config:{provider:'custom',command:${JSON.stringify(catCommand)},text:''},skillIds:[skill.id]},
        {id:'skill-agent',type:'agent',position:{x:150,y:0},config:{provider:'custom',command:${JSON.stringify(catCommand)},prompt:'Run'},skillIds:[skill.id]},
        {id:'end',type:'end',position:{x:300,y:0},skillIds:[skill.id]}
      ],edges:[{id:'lead',source:'start',target:'skill-agent'},{id:'finish',source:'skill-agent',target:'end'}]},answers:{}});`);
    await wait(`(await window.orc.getRun(window.__skillRunId)).run.status==='succeeded'`, 'run with attached skill executes through IPC');
    await check(`(await window.orc.getRun(window.__skillRunId)).run.nodes['skill-agent'].outputs.text.includes('Updated smoke instructions') && !(await window.orc.getRun(window.__skillRunId)).run.nodes['skill-agent'].outputs.text.includes('Stale embedded instructions')`, 'desktop runs resolve current library definitions instead of stale embedded copies');

    const markdownFile = screenshot.replace(/\.png$/, '-skill.md');
    const originalSaveDialog = dialog.showSaveDialog;
    const originalOpenDialog = dialog.showOpenDialog;
    try {
      dialog.showSaveDialog = (async (_window: unknown, options: Electron.SaveDialogOptions) => {
        if (options.defaultPath !== 'updated-smoke-skill.md' || options.filters?.[0].extensions.join() !== 'md') throw new Error('Skill export must offer a named Markdown file');
        return { canceled: false, filePath: markdownFile };
      }) as typeof dialog.showSaveDialog;
      dialog.showOpenDialog = (async (_window: unknown, options: Electron.OpenDialogOptions) => {
        if (options.filters?.[0].extensions.join() !== 'md') throw new Error('Skill import must accept Markdown');
        return { canceled: false, filePaths: [markdownFile] };
      }) as typeof dialog.showOpenDialog;
      await check(`await window.orc.exportSkill((await window.orc.getSkills()).find(s=>s.name==='Updated smoke skill'))`, 'skill export writes a named Markdown file through IPC');
      if (!fs.readFileSync(markdownFile, 'utf8').includes('Updated smoke instructions')) throw new Error('Exported Markdown lost skill instructions');
      await check(`(await window.orc.importSkill()).instructions===(await window.orc.getSkills()).find(s=>s.name==='Updated smoke skill').instructions`, 'Markdown skill import round-trips literal instructions through IPC');
      fs.writeFileSync(markdownFile, '# Plain Markdown\nFollow {{input}} literally.\n');
      await check(`(await window.orc.importSkill()).instructions==='# Plain Markdown\\nFollow {{input}} literally.\\n'`, 'plain Markdown skill imports through IPC');
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
      dialog.showSaveDialog = (async () => ({ canceled: true, filePath: '' })) as typeof dialog.showSaveDialog;
      await check(`await window.orc.importSkill()===null && await window.orc.exportSkill((await window.orc.getSkills())[0])===false`, 'cancelling Markdown skill dialogs preserves the library');
    } finally {
      dialog.showSaveDialog = originalSaveDialog;
      dialog.showOpenDialog = originalOpenDialog;
      fs.rmSync(markdownFile, { force: true });
    }
}

