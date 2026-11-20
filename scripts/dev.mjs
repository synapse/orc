// Dev: Vite dev server with HMR + Electron pointed at it.
import { spawn } from 'node:child_process';
import { createServer } from 'vite';

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls.local[0];
const electron = spawn('npx', ['electron', '.'], { stdio: 'inherit', env: { ...process.env, ORC_DEV_URL: url } });
electron.on('exit', async (code) => { await server.close(); process.exit(code ?? 0); });
