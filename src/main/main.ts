import { writerRoot, assertAvailable } from '../core/execution.ts';
import { BUILTIN_SKILLS, WORKFLOW_TEMPLATES } from '../core/catalogs.ts';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, screen, shell, type IpcMainInvokeEvent } from 'electron';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { adapters } from '../core/adapters.ts';
import { ACP_PACKAGES, acpSettingsFor } from '../core/acp-config.ts';
import { acpExecutable } from '../core/acp.ts';
import { runProject, type RunOptions } from '../core/engine.ts';
import { retryNodeStates, prepareRetry } from '../core/retry.ts';
import { validate } from '../core/graph.ts';
import { importWiresFormat, isWiresFormat } from '../core/import.ts';
import { BUILTIN_LIBRARY, LibraryEntry } from '../core/library.ts';
import { exportNodeDocument, importNodeDocument, exportSkillMarkdown, importSkillMarkdown, skillFilename } from '../core/sharing.ts';
import { bundleSkills, importSkills } from '../core/skills.ts';
import { runProcess, findExecutable } from '../core/process.ts';
import { ProviderDef, SkillDefinition, Workflow, type RunEvent, type RunRecord } from '../core/schema.ts';
import { createStore } from '../core/store.ts';
import { isVisibleOn } from './window-bounds.ts';
import { appleScriptNotification } from './desktop-notification.ts';
import { Project } from '../core/projects.ts';
import { assertAnswerKinds, fillAsks, findAskDefinitions } from '../core/asks.ts';
import { FILE_READ_EXTENSIONS, RunInputError, resolveFileReadAnswers, resolveRunInput } from '../core/fileInputs.ts';
import { buildAutomation } from '../core/schedule.ts';
import { buildWebhookTrigger } from '../core/webhook.ts';
import { clearPairingState, createPairingState, currentPairingCode, hostCandidates, issuePairingCode } from '../core/companion.ts';
import { CompanionDeviceSummary, type CompanionStatus } from '../core/companion-contract.ts';
import { createScheduler } from './schedule.ts';
import { createWebhookServer } from './webhook-server.ts';
import { createCompanionServer } from './companion-server.ts';
import { createSerializedRunner } from './serialized.ts';
import { seedCommunityFixture, seedSmoke, runSmoke } from './smoke.ts';
import { UpdateManager, trustedUpdateOrigin } from './update-manager.ts';
import { ChangelogController, jsonChangelogStorage } from './changelog.ts';
import { SMOKE_CHANGELOG_MARKDOWN } from './smoke-changelog.ts';
import { checkLatest, downloadUpdate, installedReleaseNotes } from './updates.ts';
import { installUpdate } from './install-update.ts';
import { installAcpAdapter } from './acp-install.ts';
import { desktopTarget } from './release-config.ts';
import { createCommunityFetcher } from './community.ts';
import type { CommunityKnownIds } from '../core/community.ts';

// Apps launched from Finder/Dock get a minimal PATH; borrow the login shell's so `claude`, `codex`, `pi` resolve.
// Use the account's login shell (passwd), not $SHELL, so we match what the user's terminal resolves.
// This probe runs asynchronously so app startup never waits on a slow login shell; callers
// (provider detection, spawn) await it before resolving executables against the PATH.
const loginShell = process.platform === 'win32' ? undefined : (os.userInfo().shell || process.env.SHELL);
const loginShellProbe = loginShell ? new Promise<void>((resolve) => {
  execFile(loginShell, ['-ilc', 'printenv PATH'], { encoding: 'utf8', timeout: 5000 }, (error, stdout) => {
    try {
      // The probe can still fail (timeout, non-shell shell) — keep the inherited PATH in that case.
      if (!error && stdout) {
        const shellPath = stdout.trim().split('\n').pop();
        if (shellPath) process.env.PATH = [...new Set([...shellPath.split(':'), ...(process.env.PATH ?? '').split(':')])].join(':');
      }
    } finally { resolve(); }
  });
}) : Promise.resolve();

const root = path.join(import.meta.dirname, '../..');
// Smoke mode never touches the user's real data.
if (process.env.ORC_SMOKE) app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'orc-smoke-')));
const store = createStore(path.join(app.getPath('userData'), 'data'));
if (process.env.ORC_SMOKE) {
  seedSmoke(store);
  process.env.ORC_COMMUNITY_DIR = seedCommunityFixture();
}
store.recoverStaleRuns();

const active = new Map<string, { root?: string; ac: AbortController; done: Promise<unknown>; retryOf?: string; workflowId: string; nodes: Map<string, AbortController> }>();
let win: BrowserWindow | undefined;
const downloads = new AbortController();
const smokeChangelog = !!process.env.ORC_SMOKE;
const changelogStorage = jsonChangelogStorage(path.join(app.getPath('userData'), 'changelog.json'));
if (smokeChangelog && !changelogStorage.read().baselineVersion) {
  // The smoke sweep starts as the launch after an update and never calls GitHub.
  changelogStorage.write({ ...changelogStorage.read(), baselineVersion: '0.0.0' });
}
const changelog = new ChangelogController({
  current: app.getVersion(),
  packaged: app.isPackaged || smokeChangelog,
  storage: changelogStorage,
  loadNotes: version => smokeChangelog
    ? Promise.resolve(SMOKE_CHANGELOG_MARKDOWN)
    : installedReleaseNotes(version, undefined, downloads.signal),
  publish: state => {
    if (win && !win.isDestroyed()) win.webContents.send('changelog:changed', state);
  },
});
const updates = new UpdateManager({
  current: app.getVersion(),
  packaged: app.isPackaged && !process.env.ORC_SMOKE,
  signal: downloads.signal,
  check: () => checkLatest(app.getVersion(), desktopTarget(), undefined, downloads.signal),
  download: update => downloadUpdate(update, path.join(app.getPath('userData'), 'updates'), undefined, downloads.signal),
  rememberNotes: update => {
    if (typeof update.notes === 'string') {
      try { changelog.rememberNotes(update.version, update.notes); }
      catch { /* A release description is auxiliary; never fail a verified update over it. */ }
    }
  },
  install: (file) => installUpdate({ archive: file, exe: app.getPath('exe'), pid: process.pid, appImage: process.env.APPIMAGE }),
  quit: () => app.quit(),
  reveal: file => shell.showItemInFolder(file),
  publish: state => {
    if (win && !win.isDestroyed()) win.webContents.send('updates:changed', state);
    updateMenu();
  },
});

function showChangelog() {
  if (!win || win.isDestroyed()) createWindow();
  else {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  changelog.openFromMenu();
}

function updateMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Orc', submenu: [
      { role: 'about', label: 'About Orc' },
      { label: updates.state.status === 'ready' ? `Update ${updates.state.version} ready…` : 'Check for updates…',
        enabled: !['checking', 'downloading'].includes(updates.state.status), click: () => void updates.check(true) },
      { label: 'Changelog...', id: 'app-changelog', click: showChangelog },
      { type: 'separator' },
      ...(process.platform === 'darwin' ? [{ role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, { type: 'separator' as const }] : []),
      { role: 'quit', label: 'Quit Orc' },
    ] },
    // The app owns undo/redo through the canvas hotkeys (⌘Z/⌘Y), so the Edit menu
    // keeps the clipboard commands but drops the undo/redo roles — as native menu
    // key equivalents they would consume those keystrokes before the renderer sees them.
    { label: 'Edit', submenu: [
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
      ...(process.platform === 'darwin' ? [{ role: 'pasteAndMatchStyle' as const }, { type: 'separator' as const }] : []),
      { role: 'delete' }, { type: 'separator' as const }, { role: 'selectAll' },
      ...(process.platform === 'darwin' ? [{ type: 'separator' as const }, { label: 'Speech', submenu: [{ role: 'startSpeaking' as const }, { role: 'stopSpeaking' as const }] }] : []),
    ] },
    { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
}
let dirty = false;
ipcMain.on('dirty', (_e, v) => { dirty = v === true; });

function createWindow() {
  // Restore the last window geometry when it still lands on a connected display; otherwise default.
  const saved = store.getPreferences().windowBounds;
  const restored = saved && screen.getAllDisplays().some((display) => isVisibleOn(saved, display.workArea));
  win = new BrowserWindow({
    ...(restored && saved
      ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
      : { width: 1440, height: 900 }),
    // Smoke sweeps drive the app through script, not eyes: keep the window off screen unless ORC_SMOKE_HEADED asks to watch.
    show: !process.env.ORC_SMOKE || !!process.env.ORC_SMOKE_HEADED,
    minWidth: 960,
    minHeight: 600,
    title: 'Orc',
    icon: path.join(root, 'assets/icons', process.platform === 'win32' ? 'orc.ico' : 'orc-1024.png'),
    // Native macOS chrome: inset traffic lights over our own toolbar, translucent sidebar.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 15 }, vibrancy: 'sidebar' as const, visualEffectState: 'followWindow' as const, backgroundColor: '#00000000' }
      : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !process.env.ORC_SMOKE, // smoke screenshots need fresh frames even when the window is behind others
    },
  });
  if (restored && saved?.maximized) win.maximize();
  // Block navigation / new windows: the renderer is our app only.
  win.on('close', (e) => {
    // Persist geometry on every close (including a quit that later cancels); never capture native fullscreen.
    if (!win!.isFullScreen()) {
      const bounds = win!.getBounds();
      store.savePreferences({ windowBounds: { ...bounds, maximized: win!.isMaximized() } });
    }
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win!, { type: 'warning', buttons: ['Discard changes', 'Cancel'], defaultId: 1, message: 'This workflow has unsaved changes.' });
    if (choice === 1) e.preventDefault();
    else dirty = false;
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // Links to the outside world open in the default browser; a new app window is never created.
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (['https:', 'http:'].includes(new URL(url).protocol)) void shell.openExternal(url);
    } catch { /* not a parseable URL; deny silently */ }
    return { action: 'deny' };
  });
  if (process.env.ORC_SMOKE) {
    win.webContents.once('did-finish-load', () => {
      void runSmoke(win!, process.env.ORC_SMOKE!).then(() => { if (!process.env.ORC_SMOKE_HOLD) app.exit(0); }).catch((error) => { console.error('SMOKE FAILED:', error); app.exit(1); });
    });
  }
  if (process.env.ORC_DEV_URL) win.loadURL(process.env.ORC_DEV_URL);
  else win.loadFile(path.join(root, 'dist/index.html'));
}

/** Every IPC payload is parsed by a zod schema before use. */
function handle<S extends z.ZodType>(channel: string, schema: S, fn: (arg: z.infer<S>, e: IpcMainInvokeEvent) => unknown) {
  ipcMain.handle(channel, (e, arg) => fn(schema.parse(arg), e));
}
const Id = z.string().regex(/^[\w-]+$/);
const None = z.undefined();
const InterfacePatchSchema = z.object({
  edgeType: z.enum(['default', 'straight', 'step', 'smoothstep']).optional(),
  animateRunEdges: z.boolean().optional(),
  showBackground: z.boolean().optional(),
  showMinimap: z.boolean().optional(),
  showControls: z.boolean().optional(),
  preventNodeCollision: z.boolean().optional(),
  focusRunningNode: z.boolean().optional(),
});

function assertUpdateSender(event: IpcMainInvokeEvent) {
  const application = process.env.ORC_DEV_URL ?? pathToFileURL(path.join(root, 'dist/index.html')).href;
  if (!win || event.sender !== win.webContents || !event.senderFrame ||
      event.senderFrame !== win.webContents.mainFrame || !trustedUpdateOrigin(event.senderFrame.url, application)) {
    throw new Error('Update controls are restricted to the app window.');
  }
}
handle('updates:state', None, (_arg, event) => {
  assertUpdateSender(event);
  return { ...updates.state };
});
handle('updates:action', z.enum(['check', 'install', 'show_download', 'dismiss']), async (action, event) => {
  assertUpdateSender(event);
  if (action === 'check') await updates.check(true);
  else if (action === 'install') {
    if (active.size) {
      const choice = dialog.showMessageBoxSync(win!, {
        type: 'warning',
        buttons: ['Cancel', 'Restart and update'],
        defaultId: 0,
        cancelId: 0,
        message: `${active.size} workflow run${active.size === 1 ? ' is' : 's are'} still active.`,
        detail: 'Restarting cancels active runs and their pending approvals. Saved workflows are not affected.',
      });
      if (choice !== 1) return;
    }
    await updates.install();
  }
  else if (action === 'show_download') updates.showDownload();
  else updates.dismiss();
});
handle('changelog:state', None, (_arg, event) => {
  assertUpdateSender(event);
  return { ...changelog.state };
});
handle('changelog:action', z.enum(['close', 'retry', 'presented']), (action, event) => {
  assertUpdateSender(event);
  if (action === 'close') changelog.close();
  else if (action === 'retry') changelog.retry();
  else changelog.presented();
});

handle('updates:preferences', None, (_arg, event) => {
  assertUpdateSender(event);
  return store.getPreferences();
});
handle('interface:preferences', None, () => store.getPreferences().interface);
handle('interface:set', InterfacePatchSchema, (patch) => store.savePreferences({ interface: patch }).interface);

handle('updates:set-auto', z.boolean(), (enabled, event) => {
  assertUpdateSender(event);
  const preferences = store.savePreferences({ autoUpdate: enabled });
  if (enabled) void updates.check();
  return preferences;
});

handle('catalog:get', None, () => ({ nodes: BUILTIN_LIBRARY, skills: BUILTIN_SKILLS, workflows: WORKFLOW_TEMPLATES }));

// Community feed: the listing is validated in main before it reaches the renderer; knownIds are recomputed per
// call so the listing sees the store as it stands now.
const knownIds = (): CommunityKnownIds => ({
  nodes: store.getLibrary(),
  skills: store.getSkills(),
  builtinNodeIds: new Set(BUILTIN_LIBRARY.map((n) => n.id)),
  builtinSkillIds: new Set(BUILTIN_SKILLS.map((skill) => skill.id)),
  builtinWorkflowIds: new Set(WORKFLOW_TEMPLATES.map((workflow) => workflow.id)),
});
const communityFetcher = createCommunityFetcher({ userDataDir: app.getPath('userData') });
// Log a fetch failure once per call, never crash the UI; the listing still returns with stale/empty content.
handle('community:list', None, async () => {
  const result = await communityFetcher.list(knownIds());
  if (result.error) console.error(`[community] ${result.error}`);
  return result;
});
handle('community:refresh', None, async () => {
  const result = await communityFetcher.list(knownIds(), { force: true });
  if (result.error) console.error(`[community] ${result.error}`);
  return result;
});

handle('project:list', None, () => store.listProjects());
handle('project:get', Id, (id) => store.getProject(id));
handle('project:delete', Id, (id) => {
  const project = store.getProject(id);
  if (store.listRuns().some((run) => run.status === 'running' && project.workflows.some((workflow) => workflow.id === run.workflowId))) {
    throw new Error('Wait for this project’s runs to finish, or stop them before removing the project.');
  }
  store.deleteProject(id);
});
handle('project:save', z.unknown(), (doc) => {
  const project = Project.parse(doc);
  if (!fs.statSync(project.cwd).isDirectory()) throw new Error('Choose an existing project folder');
  return store.saveProject(project);
});

handle('wf:list', None, () => store.listWorkflows());
handle('wf:get', Id, (id) => store.getWorkflow(id));
handle('wf:save', z.unknown(), (doc) => store.saveWorkflow(doc));
handle('wf:delete', Id, (id) => store.deleteWorkflow(id));
handle('wf:validate', z.unknown(), (doc) => validate(bundleSkills(doc, store.getSkills()), store.getProviders()).issues);

handle('wf:export', z.unknown(), async (doc) => {
  const w = bundleSkills(doc, store.getSkills());
  const r = await dialog.showSaveDialog(win!, { defaultPath: `${w.name.replace(/[^\w-]+/g, '-')}.json`, filters: [{ name: 'Workflow', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(w, null, 2));
  return true;
});
handle('wf:import', None, async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Workflow', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  const imported = importSkills(isWiresFormat(raw) ? importWiresFormat(raw, `wf-${randomUUID().slice(0, 8)}`) : raw, store.getSkills());
  store.saveSkills(imported.skills);
  return imported.document;
});
handle('dialog:dir', None, async () => {
  // Each picked folder gets its own directory so smoke projects never share a writer root.
  if (process.env.ORC_SMOKE) return fs.mkdtempSync(path.join(os.tmpdir(), 'orc-smoke-folder-'));
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
handle('dialog:file', None, async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile'] });
  return r.canceled ? null : r.filePaths[0];
});
// {{fileRead}}: pick a Markdown or text file and hand its path to the dialog, like {{filePath}}; the
// run reads the contents at fill time (fillRunAnswers). The picker filters to .md/.txt and that read
// enforces the same list, so a path typed into the dialog cannot slip through.
handle('dialog:fileRead', None, async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Markdown and Text', extensions: FILE_READ_EXTENSIONS }] });
  return r.canceled ? null : r.filePaths[0];
});

/** Probe a provider's executable with --version. Custom CLIs may not support it; that's reported, not fatal. */
async function detect(def: ProviderDef) {
  await loginShellProbe;
  if (def.enabled === false) return { id: def.id, available: false, version: 'Disabled' };
  const cmd = def.command || adapters[def.kind].defaultCommand;
  if (!cmd) return { id: def.id, available: false, version: 'executable set per node' }; // neutral: nothing to probe
  const p = await runProcess({ cmd, args: ['--version'], timeoutMs: 10_000 });
  const resolved = findExecutable(cmd);
  return { id: def.id, path: resolved, available: !p.error && p.exitCode === 0, version: (p.stdout || p.stderr).trim().split('\n')[0].slice(0, 120), error: p.error ?? (p.exitCode !== 0 ? `--version exited ${p.exitCode}` : undefined) };
}
// Single-node sharing: { format: 'orc-node', version: 1, node: <library entry> }.
handle('node:export', LibraryEntry, async (entry) => {
  const r = await dialog.showSaveDialog(win!, { defaultPath: `${entry.name.replace(/[^\w-]+/g, '-')}.orc-node.json`, filters: [{ name: 'Orc node', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(exportNodeDocument(entry, store.getSkills()), null, 2));
  return true;
});
handle('node:import', None, async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Orc node', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  const imported = importNodeDocument(raw, store.getSkills());
  store.saveSkills(imported.skills);
  return imported.node;
});
handle('skills:get', None, () => store.getSkills());
handle('skills:save', z.array(SkillDefinition), list => store.saveSkills(list));
handle('skill:export', SkillDefinition, async skill => {
  const result = await dialog.showSaveDialog(win!, { defaultPath: skillFilename(skill.name), filters: [{ name: 'Markdown skill', extensions: ['md'] }] });
  if (result.canceled || !result.filePath) return false;
  fs.writeFileSync(result.filePath, exportSkillMarkdown(skill));
  return true;
});
handle('skill:import', None, async () => {
  const result = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: 'Markdown skill', extensions: ['md'] }] });
  if (result.canceled || !result.filePaths[0]) return null;
  return importSkillMarkdown(fs.readFileSync(result.filePaths[0], 'utf8'), result.filePaths[0]);
});
handle('library:get', None, () => store.getLibrary());
handle('library:save', z.array(z.unknown()), (list) => store.saveLibrary(list));
handle('providers:list', None, () => store.getProviders());
handle('providers:save', z.array(ProviderDef), (list) => { store.saveProviders(list); return store.getProviders(); });
handle('providers:detect', None, () => Promise.all(store.getProviders().map(detect)));
handle('providers:test', ProviderDef, (def) => detect(def));
/** Is the provider's ACP command present? Presence only — initialization is verified when a run starts. */
handle('providers:acp-status', ProviderDef, async (def) => {
  await loginShellProbe;
  const settings = acpSettingsFor(def);
  if (!settings) return { available: false, command: '', error: 'No ACP command is configured for this provider.' };
  const executable = acpExecutable(settings.command);
  return {
    available: !!executable.path,
    command: settings.command,
    args: settings.args,
    ...(executable.path ? { path: executable.path } : { error: executable.error ?? `ACP executable not found: ${settings.command}` }),
  };
});
/** Install an adapter into Orc's data folder and return the node + bin command that runs it. */
const acpInstalls = new Set<string>();
handle('providers:acp-install', ProviderDef, async (def) => {
  await loginShellProbe;
  const pkg = ACP_PACKAGES[def.kind];
  if (!pkg) return { ok: false, error: 'This provider supports ACP natively; there is no adapter to install.' };
  if (acpInstalls.has(def.id)) return { ok: false, error: 'This adapter is already being installed.' };
  acpInstalls.add(def.id);
  try {
    return await installAcpAdapter({ pkg, dir: path.join(app.getPath('userData'), 'acp', def.id) });
  } finally {
    acpInstalls.delete(def.id);
  }
});

interface StartRunOptions {
  retry?: RunOptions['retry'];
  /** Set for a run started by a schedule; recorded on every state save of the run. */
  scheduledBy?: { automationId: string };
}

/**
 * Show a desktop notification. On macOS the stock (unsigned) Electron binary used in dev is
 * denied notification authorization (UNErrorDomain error 1) even though isSupported() is true,
 * and Electron reports that only via the `failed` event — so log it and fall back to a native
 * tool (osascript on macOS, notify-send on Linux), each under its own identity. Packaged builds
 * (signed, bundle id dev.orc.app) take the Electron path and never reach the fallback. Windows
 * has no fallback: Electron toasts are its native path, and a failure is at least logged.
 */
function showDesktopNotification(title: string, message: string): void {
  const body = message.slice(0, 300);
  const fallback = () => {
    const failed = (error: Error) => console.error('desktop notification fallback failed:', error.message);
    if (process.platform === 'darwin') {
      execFile('osascript', ['-e', appleScriptNotification(title, body)], (error) => { if (error) failed(error); });
    } else if (process.platform === 'linux') {
      execFile('notify-send', [title, body], (error) => { if (error) failed(error); });
    }
  };
  if (!Notification.isSupported()) { fallback(); return; }
  const notification = new Notification({ title, body });
  notification.once('failed', (_event, error) => {
    console.error('desktop notification failed:', error);
    fallback();
  });
  notification.show();
}

/** Fill a run's answers in main, where the filesystem is: each {{fileRead}} answer is a path, read to its contents before splicing so nodes and {{vars}} receive the same values the CLI produces. */
function fillRunAnswers(workflow: z.infer<typeof Workflow>, answers: Record<string, string>) {
  return fillAsks(workflow, resolveFileReadAnswers(findAskDefinitions(workflow), answers, workflow.cwd ?? process.cwd()));
}

function startRun(doc: unknown, send: (ch: string, v: unknown) => void, options: StartRunOptions = {}) {
  // A fresh run's {{filePath}} answers are normalized and required to name existing files, exactly like a
  // terminal answer: trimmed, dequoted, ~-expanded, resolved against the workflow folder — and stored back
  // resolved, so nodes receive the same absolute path the CLI would produce. A path typed into the run
  // dialog (or saved into an automation) otherwise reaches nodes unchecked. Retries reuse the original
  // run's recorded answers verbatim and stay exempt: the file may legitimately be gone by then, and the
  // retry replays the original run's inputs as they were.
  if (!options.retry) {
    const filled = doc as { cwd?: string; runInputs?: Record<string, string>; runInputKinds?: Record<string, string> };
    const runInputs = (filled.runInputs ??= {});
    for (const [key, kind] of Object.entries(filled.runInputKinds ?? {})) {
      if (kind !== 'filePath') continue;
      try {
        runInputs[key] = resolveRunInput('filePath', runInputs[key] ?? '', filled.cwd ?? process.cwd());
      } catch (error) {
        throw new RunInputError(`"${key}": {{filePath}} answer ${(error as Error).message}`);
      }
    }
  }
  const runId = randomUUID();
  const retry = options.retry;
  const ac = new AbortController();
  // F1: live Stop handles per node. A local map (not read back through `active`) because the first node
  // registers its controller synchronously, before `active.set` below has run.
  const nodes = new Map<string, AbortController>();
  // Events arrive per line — batch them into one IPC message every 100ms (and immediately for
  // terminal run events, which must not lag the UI) so the renderer is not woken by every line. The store keeps
  // appending one file line per event; only the IPC channel is batched.
  let eventBatch: RunEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const flushEventBatch = () => {
    if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
    if (!eventBatch.length) return;
    const batch = eventBatch;
    eventBatch = [];
    send('run:event', batch);
  };
  const enqueueEvent = (ev: RunEvent) => {
    eventBatch.push(ev);
    // Terminal run events (and a big enough batch) flush immediately so the UI never shows the run as still going.
    if (ev.type === 'run' && ev.status !== 'running') { flushEventBatch(); return; }
    if (eventBatch.length >= 100) { flushEventBatch(); return; }
    if (flushTimer === null) flushTimer = setTimeout(flushEventBatch, 100);
  };
  // F2: the run re-reads the saved workflow before each node, so live config edits reach not-yet-run nodes.
  const workflowId = (doc as { id?: string } | undefined)?.id;
  const root = writerRoot(doc as Parameters<typeof writerRoot>[0]);
  assertAvailable(root, active.values());
  const done = runProject(bundleSkills(doc, store.getSkills()), {
    runId, retry,
    signal: ac.signal,
    artifactDir: store.artifactDir(runId),
    providers: store.getProviders(),
    liveDoc: workflowId ? () => { try { return bundleSkills(store.getWorkflow(workflowId), store.getSkills()); } catch { return undefined; } } : undefined,
    onEvent: (ev) => { store.appendEvent(ev); enqueueEvent(ev); },
    onUpdate: (r) => {
      const record: RunRecord = options.scheduledBy ? { ...r, scheduledBy: options.scheduledBy } : r;
      store.saveRun(record);
      send('run:update', record);
    },
    onApproval: ({ runId: id, nodeId }) => new Promise((resolve) => {
      const key = `${id}/${nodeId}`;
      approvals.set(key, resolve);
      // Settle on abort too, so a run that ends mid-wait leaves no promise pending forever. The engine has
      // already rejected its await via the abort signal, so this resolve is a no-op — it just releases the slot.
      ac.signal.addEventListener('abort', () => { approvals.delete(key); resolve({ approved: false }); }, { once: true });
    }),
    // F1: Stop one node (abort its attempt) and "Start again" (release its pause). Mirrors the approvals pattern.
    onNodeAbort: (nodeId, abort) => { if (abort) nodes.set(nodeId, abort); else nodes.delete(nodeId); },
    onNodeStopped: (nodeId) => new Promise((resolve) => {
      const key = `${runId}/${nodeId}`;
      nodeStops.set(key, resolve);
      // As with approvals: settle on abort so a run that ends mid-pause leaves no promise pending forever.
      // The engine's await was already rejected via the abort signal; this resolve is a no-op that releases the slot.
      ac.signal.addEventListener('abort', () => { nodeStops.delete(key); resolve(); }, { once: true });
    }),
    loadWorkflow: (id) => bundleSkills(store.getWorkflow(id), store.getSkills()),
    notify: ({ title, message }) => showDesktopNotification(title, message),
  })
    .catch((err) => { enqueueEvent({ type: 'run', runId, seq: -1, ts: new Date().toISOString(), status: 'failed', error: String(err.message ?? err) }); })  // terminal events flush immediately
    .finally(() => {
      flushEventBatch();
      active.delete(runId);
      // Reflect the outcome on the schedule that started this run (the record itself is already saved).
      if (options.scheduledBy) {
        try {
          const automation = store.getAutomation(options.scheduledBy.automationId);
          const run = store.getRun(runId);
          store.saveAutomation({
            ...automation,
            lastRun: { runId, status: run.status, startedAt: run.startedAt },
            updatedAt: new Date().toISOString(),
          });
        } catch { /* automation deleted while its run was going */ }
      }
    });
  active.set(runId, { root, ac, done, retryOf: retry?.run.id, workflowId: workflowId ?? '', nodes });
  return runId;
}
handle('run:start', z.object({ workflow: Workflow, answers: z.record(z.string(), z.string()) }), async ({ workflow, answers }, e) => {
  await loginShellProbe;
  return startRun(fillRunAnswers(workflow, answers), (ch, v) => { if (!e.sender.isDestroyed()) e.sender.send(ch, v); });
});
handle('run:retry', z.object({ runId: z.string().uuid(), nodeId: Id, workflow: Workflow }), async ({ runId, nodeId, workflow }, e) => {
  await loginShellProbe;
  if (active.has(runId) || [...active.values()].some((entry) => entry.retryOf === runId)) throw new Error('This run is already active or being retried.');
  const source = store.getRun(runId);
  const { snapshot, executionNodes } = prepareRetry(source, bundleSkills(workflow, store.getSkills()), nodeId);
  const { issues, order } = validate(snapshot, store.getProviders(), executionNodes);
  const errors = issues.filter((issue) => issue.severity === 'error');
  if (errors.length) throw new Error(errors.map((issue) => issue.message).join('; '));
  if (!order) throw new Error('This workflow cannot be retried: its graph is invalid.');
  retryNodeStates(source, order!, nodeId);
  return startRun(workflow, (ch, v) => { if (!e.sender.isDestroyed()) e.sender.send(ch, v); }, { retry: { run: source, nodeId } });
});
handle('run:cancel', z.string().uuid(), (id) => active.get(id)?.ac.abort());
/** Approval nodes: the run waits until the person decides in the approval window. */
const approvals = new Map<string, (d: { approved: boolean; note?: string; text?: string; form?: Record<string, unknown> }) => void>();
/** F1: stopped nodes: the run waits until the human picks "Start again" (or the run is aborted). */
const nodeStops = new Map<string, () => void>();
handle('run:approve', z.object({
  runId: z.string().uuid(), nodeId: Id, approved: z.boolean(),
  note: z.string().max(20_000).optional(), text: z.string().optional(),
  form: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).optional(), // the form's answers
}), ({ runId, nodeId, approved, note, text, form }) => {
  const key = `${runId}/${nodeId}`;
  const resolve = approvals.get(key);
  if (!resolve) throw new Error('This step is no longer waiting for approval.');
  approvals.delete(key);
  resolve({ approved, note, text, ...(form ? { form } : {}) });
});
// F1: Stop one running node in place (not the whole run). A double stop is a no-op error, never a double kill.
handle('run:stop-node', z.object({ runId: z.string().uuid(), nodeId: Id }), ({ runId, nodeId }) => {
  const entry = active.get(runId);
  if (!entry) throw new Error('This run is not active.');
  const controller = entry.nodes.get(nodeId);
  if (!controller) throw new Error('That node is not running.');
  controller.abort();
});
// F1: "Start again" on a stopped node — releases the engine's pause so it re-runs just as a first start.
handle('run:restart-node', z.object({ runId: z.string().uuid(), nodeId: Id }), ({ runId, nodeId }) => {
  const key = `${runId}/${nodeId}`;
  const resolve = nodeStops.get(key);
  if (!resolve) throw new Error('That node is not stopped.');
  nodeStops.delete(key);
  resolve();
});
handle('run:list', Id.optional(), (wfId) => store.listRuns(wfId));
handle('run:artifacts', z.string().uuid(), (id) => store.listArtifacts(id));
handle('run:artifact-open', z.object({ runId: z.string().uuid(), name: z.string().max(500) }), async ({ runId, name }) => {
  const error = await shell.openPath(store.artifactFile(runId, name));
  if (error) throw new Error(error);
});
handle('run:artifacts-reveal', z.string().uuid(), async (id) => {
  const error = await shell.openPath(store.artifactDir(id));
  if (error) throw new Error(error);
});
handle('run:record', z.string().uuid(), (id) => store.getRun(id));
handle('run:get', z.string().uuid(), (id) => ({ run: store.getRun(id), events: store.getEvents(id) }));
/** Save-text-via-dialog shared by the log and run-report exports; false when the user cancels. */
const saveTextFile = async (defaultPath: string, filterName: string, extensions: string[], text: string) => {
  const r = await dialog.showSaveDialog(win!, { defaultPath, filters: [{ name: filterName, extensions }] });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, text);
  return true;
};
handle('run:export-logs', z.object({ name: z.string().max(200), text: z.string() }), async ({ name, text }) =>
  saveTextFile(`${name.replace(/[^\w-]+/g, '-') || 'run-output'}.log`, 'Log file', ['log', 'txt'], text));
handle('run:export-report', z.object({ name: z.string().max(200), text: z.string() }), async ({ name, text }) =>
  saveTextFile(`${name.replace(/[^\w-]+/g, '-') || 'run-report'}.md`, 'Markdown', ['md'], text));

// ── Automations: host-wide schedules that start a saved workflow through the same run pipeline. ──
/** A run started by the scheduler has no caller window to answer to; broadcast to the app window if there is one. */
const scheduledSend = (ch: string, v: unknown) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };

handle('automation:list', None, () => store.listAutomations());
handle('automation:save', z.unknown(), (draft) => {
  const id = (draft as { id?: unknown } | null)?.id;
  let existing;
  if (typeof id === 'string') {
    try { existing = store.getAutomation(id); } catch { existing = undefined; }
  }
  const automation = buildAutomation(draft, existing, new Date());
  const found = store.findWorkflow(automation.workflowId);
  if (!found) throw new Error('The workflow for this automation is no longer available.');
  // The project lookup is authoritative; the draft's denormalized copy can be stale after a move.
  const record = found.projectId === automation.projectId ? automation : { ...automation, projectId: found.projectId };
  if (store.listAutomations().some((item) => item.workflowId === record.workflowId && item.id !== record.id)) {
    throw new Error('This workflow already has a schedule. Edit it instead.');
  }
  return store.saveAutomation(record);
});
handle('automation:delete', Id, (id) => store.deleteAutomation(id));

// ── Webhooks: host-wide local HTTP endpoints that start a saved workflow through the same run pipeline. ──
const webhookServer = createWebhookServer({
  listWebhooks: () => store.listWebhooks(),
  saveWebhook: (trigger) => store.saveWebhook(trigger),
  findWorkflow: (workflowId) => store.findWorkflow(workflowId),
  isWorkflowActive: (workflowId) => [...active.values()].some((entry) => entry.workflowId === workflowId),
  // Same path as automations: answers fill the run's asks in main (the filesystem lives there), then
  // the normal run pipeline starts, so webhook runs show up in the app like any other.
  startWorkflow: (workflow, answers) => startRun(fillRunAnswers(workflow, answers), scheduledSend),
  onError: (error) => console.error('[webhook]', error),
});

handle('webhook:list', None, () => store.listWebhooks());
handle('webhook:save', z.unknown(), (draft) => {
  const id = (draft as { id?: unknown } | null)?.id;
  let existing;
  if (typeof id === 'string') {
    try { existing = store.getWebhook(id); } catch { existing = undefined; }
  }
  const trigger = buildWebhookTrigger(draft, existing, new Date());
  const found = store.findWorkflow(trigger.workflowId);
  if (!found) throw new Error('The workflow for this webhook is no longer available.');
  // The project lookup is authoritative; the draft's denormalized copy can be stale after a move.
  const record = found.projectId === trigger.projectId ? trigger : { ...trigger, projectId: found.projectId };
  return store.saveWebhook(record);
});
handle('webhook:delete', Id, (id) => store.deleteWebhook(id));
/** The bound port so the UI can render `http://127.0.0.1:<port>/webhooks/<id>` URLs — or null while
 *  the server is not listening (a busy port disabled it): the UI then shows its not-running
 *  placeholder instead of a link that leads nowhere. */
handle('webhook:port', None, () => (webhookServer.isListening() ? webhookServer.port() : null));

// ── Companion: opt-in LAN HTTP API for the phone app. Off by default; binds 0.0.0.0 only while enabled. ──
const companionPairing = createPairingState();
const companionServer = createCompanionServer({
  version: app.getVersion(),
  now: () => Date.now(),
  pairing: companionPairing,
  listDevices: () => store.listCompanionDevices(),
  saveDevice: (device) => store.saveCompanionDevice(device),
  deleteDeviceByTokenHash: (tokenHash) => {
    for (const device of store.listCompanionDevices()) {
      if (device.tokenHash === tokenHash) store.deleteCompanionDevice(device.id);
    }
  },
  listProjects: () => store.listProjects(),
  listRuns: () => store.listRuns(),
  getRun: (id) => store.getRun(id),
  tailEvents: (id, sinceSeq) => store.tailEvents(id, sinceSeq),
  findWorkflow: (workflowId) => store.findWorkflow(workflowId),
  isWorkflowActive: (workflowId) => [...active.values()].some((entry) => entry.workflowId === workflowId),
  // Same path as webhooks and automations: answers fill in main, then the normal run pipeline starts
  // synchronously so companion runs show up in the desktop UI like any other run.
  startWorkflow: (workflow, answers) => startRun(fillRunAnswers(workflow, answers), scheduledSend),
  resolveApproval: (runId, nodeId, decision) => {
    const key = `${runId}/${nodeId}`;
    const resolve = approvals.get(key);
    if (!resolve) throw new Error('This step is no longer waiting for approval.');
    approvals.delete(key);
    resolve(decision);
  },
  cancelRun: (runId) => {
    const entry = active.get(runId);
    if (!entry) return false;
    entry.ac.abort();
    return true;
  },
  // Smoke picks one free port for the whole Electron run so disable/re-enable behaves like the
  // fixed production port and a phone's stored session can reconnect after the offline flow.
  ...(process.env.ORC_SMOKE ? { port: Number(process.env.ORC_SMOKE_COMPANION_PORT ?? 0) } : {}),
  defaultPort: store.getPreferences().companion.port,
  onError: (error) => console.error('[companion]', error),
});

const companionHosts = () => hostCandidates(os.networkInterfaces());

function companionStatus(): CompanionStatus {
  const listening = companionServer.isListening();
  const candidates = companionHosts();
  const host = candidates[0] ?? null;
  const port = companionServer.port();
  const active = currentPairingCode(companionPairing);
  return {
    enabled: store.getPreferences().companion.enabled,
    listening,
    port,
    host,
    hostCandidates: candidates,
    ...(listening && host && active ? { pairing: { host, port, code: active.code } } : {}),
  };
}

const NO_LAN_HOST_MESSAGE = 'Connect this computer to Wi-Fi or a LAN, then try again: no LAN IPv4 address was found.';

handle('companion:status', None, () => companionStatus());

// Enable/disable sequences mutate the server, the pairing state, and the
// persisted preference; run them one at a time so a concurrent enable and
// disable cannot interleave into a persisted state the socket disagrees with.
const runSerializedSetEnabled = createSerializedRunner();
handle('companion:setEnabled', z.boolean(), (enabled) => runSerializedSetEnabled(async () => {
  await loginShellProbe;
  if (!enabled) {
    clearPairingState(companionPairing);
    store.savePreferences({ companion: { enabled: false } });
    await companionServer.stop();
    return companionStatus();
  }
  if (!companionHosts().length) {
    clearPairingState(companionPairing);
    if (!companionServer.isListening()) store.savePreferences({ companion: { enabled: false } });
    throw new Error(NO_LAN_HOST_MESSAGE);
  }
  if (!companionServer.isListening()) {
    try {
      await companionServer.start();
    } catch (error) {
      clearPairingState(companionPairing);
      store.savePreferences({ companion: { enabled: false } });
      throw error;
    }
  }
  if (!companionServer.isListening()) {
    clearPairingState(companionPairing);
    store.savePreferences({ companion: { enabled: false } });
    throw new Error(`Companion port ${companionServer.port()} is already in use.`);
  }
  store.savePreferences({ companion: { enabled: true } });
  if (!currentPairingCode(companionPairing)) issuePairingCode(companionPairing);
  return companionStatus();
}));

handle('companion:regenerateCode', None, async () => {
  await loginShellProbe;
  if (!companionServer.isListening()) throw new Error('Companion mode is not enabled.');
  if (!companionHosts().length) {
    clearPairingState(companionPairing);
    throw new Error(NO_LAN_HOST_MESSAGE);
  }
  issuePairingCode(companionPairing);
  return companionStatus();
});

/** Device list for the settings UI: explicitly strips token hashes so secrets never reach the renderer. */
handle('companion:devices', None, () =>
  CompanionDeviceSummary.array().parse(
    store.listCompanionDevices().map(({ id, label, createdAt, lastSeenAt }) => ({ id, label, createdAt, lastSeenAt })),
  ));

handle('companion:revokeDevice', Id, (id) => store.deleteCompanionDevice(id));

handle('automation:run', Id, async (id) => {
  await loginShellProbe;
  const automation = store.getAutomation(id);
  const found = store.findWorkflow(automation.workflowId);
  if (!found) throw new Error('The workflow for this automation is no longer available.');
  assertAnswerKinds(findAskDefinitions(found.workflow), automation.answersKinds);
  const runId = startRun(fillRunAnswers(found.workflow, automation.answers), scheduledSend, { scheduledBy: { automationId: automation.id } });
  const now = new Date().toISOString();
  store.saveAutomation({
    ...automation,
    lastRun: { runId, status: 'running', startedAt: now },
    deliveryCount: automation.deliveryCount + 1,
    updatedAt: now,
  });
  return runId;
});

const scheduler = createScheduler({
  listAutomations: () => store.listAutomations(),
  saveAutomation: (automation) => store.saveAutomation(automation),
  findWorkflow: (workflowId) => store.findWorkflow(workflowId),
  isWorkflowActive: (workflowId) => [...active.values()].some((entry) => entry.workflowId === workflowId),
  startWorkflow: (workflow, automation) => {
    assertAnswerKinds(findAskDefinitions(workflow), automation.answersKinds);
    return startRun(
      fillRunAnswers(workflow, automation.answers),
      scheduledSend,
      { scheduledBy: { automationId: automation.id } },
    );
  },
  onError: (error, automation) => console.error(`[automation] ${automation?.title ?? 'scheduler'}:`, error),
});

app.whenReady().then(async () => {
  app.dock?.setIcon(nativeImage.createFromPath(path.join(root, 'assets/icons/orc-1024.png')));
  createWindow();
  updateMenu();
  changelog.start();
  // Smoke runs must never start real workflows. Every other launch arms the in-app schedule once the
  // login-shell PATH probe has settled, so a due run can resolve `claude`/`codex` just like Run.
  await loginShellProbe;
  if (!process.env.ORC_SMOKE && !quitting) scheduler.start();
  // The webhook socket is optional surface: it starts after the PATH probe like the scheduler, never
  // in smoke runs, and a busy port only disables it (see createWebhookServer). Any other bind
  // failure — an out-of-range or privileged ORC_WEBHOOK_PORT — is reported here too: an unhandled
  // rejection would take the whole app down for an optional surface.
  if (!process.env.ORC_SMOKE && !quitting) void webhookServer.start().catch((error) => console.error('[webhook]', error));
  // Companion mode autostarts only when the user enabled it; smoke never autostarts it (the smoke
  // scenario enables it explicitly through IPC, using a reserved free port or an ephemeral fallback).
  if (!process.env.ORC_SMOKE && !quitting && store.getPreferences().companion.enabled) {
    void companionServer.start().then(() => {
      if (companionServer.isListening() && !currentPairingCode(companionPairing)) issuePairingCode(companionPairing);
    }).catch((error) => console.error('[companion]', error));
  }
  if (app.isPackaged && !process.env.ORC_SMOKE) {
    const check = () => { if (store.getPreferences().autoUpdate) void updates.check(); };
    const startup = setTimeout(check, 10_000);
    const periodic = setInterval(check, 6 * 60 * 60_000);
    startup.unref();
    periodic.unref();
    app.once('will-quit', () => { clearTimeout(startup); clearInterval(periodic); });
  }
});
app.once('will-quit', () => {
  quitting = true;
  scheduler.stop();
  void webhookServer.stop();
  clearPairingState(companionPairing);
  void companionServer.stop();
  downloads.abort();
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });

// Shutdown policy: cancel active runs (kills their process trees) and wait for them to record final state.
let quitting = false;
app.on('before-quit', (e) => {
  if (quitting || !active.size) return;
  e.preventDefault();
  quitting = true;
  const runs = [...active.values()];
  for (const r of runs) r.ac.abort();
  Promise.allSettled(runs.map((r) => r.done)).then(() => app.quit());
});
