import type { SmokeEnv } from './utils.ts';


export async function runApproval(env: SmokeEnv) {
  const {
    js, wait, check, click, textClick, fill, pressText, snap,
  } = env;


    // Approval nodes open a window with the full text; deciding passes the edited payload on.
    await click('[data-testid="new-workflow-tab"]');
    await wait(`document.querySelector('[data-testid="workflow-picker"][data-state="open"]')`, 'approval workflow picker');
    await js(`[...document.querySelectorAll('[data-testid="workflow-picker"] [data-testid="workflow-card"]')].find(el=>el.textContent.includes('Approval check')).querySelector('[data-testid="add-workflow"]').click()`);
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Approval check'`, 'approval workflow added');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'approval run setup');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'approval window opens automatically');
    await check(`document.querySelector('[data-testid="approval-message"]').textContent.includes('Line 40: release note detail')`, 'approval window shows the full text');
    await check(`(() => { const el = document.querySelector('[data-testid="approval-message"]'); el.scrollTop = 40; return el.scrollTop > 0 && el.scrollHeight > el.clientHeight; })()`, 'long approval text scrolls instead of clipping');
    await check(`!document.querySelector('[data-node-id="signoff"]').textContent.includes('Line 40')`, 'the node card no longer inlines the approval text');
    await check(`document.querySelectorAll('[data-testid="approval-dialog"] [data-testid="approval-fields"] [data-testid="field"]').length >= 7`, 'approval form renders the richer field set');
    await check(`!!document.querySelector('[data-testid="approval-dialog"] input[type="range"]') && !!document.querySelector('[data-testid="approval-dialog"] input[type="date"]') && document.querySelectorAll('[data-testid="approval-dialog"] [role="group"] [role="checkbox"]').length === 2 && document.querySelector('[data-testid="approval-dialog"]').textContent.includes('No answer needed.')`, 'slider, date, multiselect and note fields render');
    await check(`![...document.querySelectorAll('[data-testid="approval-dialog"] [data-testid="field"] [data-testid="field-heading"] label')].some((label) => label.textContent === 'Channel')`, 'showWhen hides a field until its trigger matches');
    await js(`document.querySelector('[data-testid="approval-dialog"] #approval-notify')?.click()`);
    await wait(`[...document.querySelectorAll('[data-testid="approval-dialog"] [data-testid="field"] [data-testid="field-heading"] label')].some((label) => label.textContent === 'Channel')`, 'showWhen reveals the dependent field');

    await textClick('[data-testid="approval-dialog"] [data-testid="dialog-footer"] button', 'Decide later');
    await wait(`!document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'approval window can be postponed');
    await check(`(await window.orc.listRuns()).some(r=>r.status==='running') && !!document.querySelector('[data-node-id="signoff"] [data-testid="approval-waiting"]')`, 'postponing keeps the run waiting with a Review approval button');
    await check(`(() => { const node=document.querySelector('[data-node-id="signoff"]'); const bar=node.querySelector('[data-testid="approval-waiting"]'); if (!bar) return false; const n=node.getBoundingClientRect(), b=bar.getBoundingClientRect(); return getComputedStyle(node).display!=='none' && b.left>=n.left-1 && b.right<=n.right+1 && b.top>=n.top; })()`, 'approval waiting bar stays inside the node card');
    await snap('-approval-waiting');
    await click('[aria-label="Review approval for Approve release"]');
    await wait(`document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'Review approval reopens the window');
    await fill('[data-testid="approval-dialog"] textarea[aria-label="Approval response"]', 'Release notes approved with edits');
    await snap('-approval');
    await click('[data-testid="approval-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`!document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'approval window closes after deciding');
    const approvalWorkflowId = await js<string>(`const project=await window.orc.getProject(document.querySelector('[data-testid="project-name"]').dataset.projectId); return project.workflows.find(w=>w.name==='Approval check').id;`);
    await wait(`(await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})).some(r=>r.status==='succeeded')`, 'approved run completes');
    const approvedRunId = await js<string>(`return (await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})).find(r=>r.status==='succeeded').id;`);
    await check(`(await window.orc.getRun(${JSON.stringify(approvedRunId)})).run.nodes.signoff.outputs.text==='Release notes approved with edits' && (await window.orc.getRun(${JSON.stringify(approvedRunId)})).run.nodes.signoff.exit==='approve'`, 'approving saves the edited text on the approval node');
    await check(`(await window.orc.getRun(${JSON.stringify(approvedRunId)})).run.nodes.publish.outputs.text==='Published: Release notes approved with edits'`, 'edited approval text reaches the next node');
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'second approval run setup');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'second approval window');
    await fill('[data-testid="approval-dialog"] textarea[aria-label="Approval response"]', 'Needs a shorter summary');
    await textClick('[data-testid="approval-dialog"] [data-testid="dialog-footer"] button', 'Reject');
    await wait(`!document.querySelector('[data-testid="approval-dialog"][data-state="open"]')`, 'reject closes the approval window');
    await wait(`(await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})).filter(r=>r.status==='succeeded').length>=2`, 'rejected run completes through its reject exit');
    const rejectedRunId = await js<string>(`for (const summary of await window.orc.listRuns(${JSON.stringify(approvalWorkflowId)})) { const { run } = await window.orc.getRun(summary.id); if (run.nodes.signoff?.exit==='reject') return run.id; } throw new Error('No rejected approval run');`);
    await check(`(await window.orc.getRun(${JSON.stringify(rejectedRunId)})).run.nodes.signoff.outputs.note==='Needs a shorter summary'`, 'reject keeps the note with the approval output');
    await check(`(await window.orc.getRun(${JSON.stringify(rejectedRunId)})).run.nodes.signoff.outputs.text.includes('Line 40') && (await window.orc.getRun(${JSON.stringify(rejectedRunId)})).run.nodes.publish.status==='skipped'`, 'reject passes the default payload on and skips the approve branch');
    await pressText('[data-testid="workflow-tab"]', 'Failure example');
    await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Failure example'`, 'return to the failed workflow after approval checks');
    await click('[data-node-id="comments"]');
    await wait(`document.querySelector('[data-testid="node-inspector"]')`, 'node inspector restored after approval checks');
}


