import type { SmokeEnv } from './utils.ts';


export async function runPorts(env: SmokeEnv) {
  const {
    js, wait, check, click, press, snap, fs, dialog, screenshot,
  } = env;


    // Ports are inspectable: the run records the named values a node read, and both inspector tabs list them.
    // printf is POSIX-only; cmd's echo prints the same key=value line on Windows (cmd /d ignores AutoRun).
    const planSrcConfig = process.platform === 'win32'
      ? { command: 'cmd', args: ['/d', '/c', 'echo plan=THE PLAN'], outputs: ['plan', 'extra'] }
      : { command: '/usr/bin/printf', args: ['plan=THE PLAN\n'], outputs: ['plan', 'extra'] };
    const portDoc = {
      schemaVersion: 1, id: 'smoke-port-runtime', name: 'Port runtime', skills: [],
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 160 }, config: { text: 'Say hello to the dummy port demo.' } },
        { id: 'plan-src', type: 'script', position: { x: 300, y: 160 }, config: planSrcConfig },
        { id: 'reader', type: 'text', position: { x: 600, y: 160 }, config: { template: '{{in.plan}}' } },
        { id: 'end', type: 'end', position: { x: 900, y: 160 }, config: {} },
      ],
      edges: [
        { id: 'a', source: 'start', target: 'plan-src' },
        { id: 'b', source: 'plan-src', target: 'reader', targetPort: 'plan' },
        { id: 'c', source: 'reader', target: 'end' },
      ],
    };
    await js(`window.__portRunId = await window.orc.startRun({ workflow: ${JSON.stringify(portDoc)}, answers: {} });`);
    await wait(`(await window.orc.getRun(window.__portRunId)).run.status === 'succeeded'`, 'port workflow runs through IPC');
    await check(`(await window.orc.getRun(window.__portRunId)).run.nodes.reader.ports.plan === 'THE PLAN'`, 'the run records the named value the node read');
    const portFile = screenshot.replace(/\.png$/, '-port.json');
    fs.writeFileSync(portFile, JSON.stringify({ ...portDoc, id: 'port-inspection', name: 'Port inspection' }, null, 2));
    const originalPortDialog = dialog.showOpenDialog;
    try {
      dialog.showOpenDialog = (async (_window: unknown, options: Electron.OpenDialogOptions) => {
        if (options.filters?.[0].extensions.join() !== 'json') throw new Error('Workflow import must accept JSON');
        return { canceled: false, filePaths: [portFile] };
      }) as typeof dialog.showOpenDialog;
      await click('[data-testid="nav-rail"] [aria-label="Workflows"]');
      await click('[data-panel-id="orc-library"] button[aria-label="Import workflow"]');
      await wait(`document.querySelector('[data-testid="workflow-title"]')?.textContent.trim() === 'Port inspection'`, 'imported port workflow opens');
    } finally {
      dialog.showOpenDialog = originalPortDialog;
      fs.rmSync(portFile, { force: true });
    }
    const succeededBefore = await js<number>(`return (await window.orc.listRuns()).filter((run) => run.status === 'succeeded').length`);
    await click('[data-testid="run-button"]');
    await wait(`document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'run dialog for the imported port workflow');
    await click('[data-testid="run-dialog"] [data-testid="dialog-footer"] [data-testid="primary-action"]');
    await wait(`!document.querySelector('[data-testid="run-dialog"][data-state="open"]')`, 'port workflow launched');
    await wait(`(await window.orc.listRuns()).filter((run) => run.status === 'succeeded').length === ${succeededBefore + 1}`, 'imported port workflow completes');
    await click('[data-node-id="reader"]');
    await press('[data-testid="node-inspector"] [data-node-tab="input"]');
    await wait(`document.querySelector('[data-testid="node-ports-input"] [data-testid="node-port-value"]')?.textContent === 'THE PLAN'`, 'the Input tab lists the named value the node read');
    await check(`document.querySelector('[data-testid="node-ports-input"] [data-testid="node-port-name"]')?.textContent === 'plan' && document.querySelector('[data-testid="node-ports-input"]')?.textContent.includes('from plan-src')`, 'the named input names its port and source');
    await click('[data-node-id="plan-src"]');
    await press('[data-testid="node-inspector"] [data-node-tab="output"]');
    await wait(`[...document.querySelectorAll('[data-testid="node-port"]')].some((row) => row.querySelector('[data-testid="node-port-name"]')?.textContent === 'plan' && row.querySelector('[data-testid="node-port-value"]')?.textContent === 'THE PLAN')`, 'the Output tab lists the named value the node published');
    await check(`[...document.querySelectorAll('[data-testid="node-port"]')].some((row) => row.querySelector('[data-testid="node-port-name"]')?.textContent === 'extra' && /published no value/.test(row.textContent ?? ''))`, 'a declared port with no value says so');
    await snap('-port-tabs');
}


