// Sandboxed preload (must be CommonJS). Exposes a narrow API; no Node or ipcRenderer access leaks to the page.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (arg) => ipcRenderer.invoke(ch, arg);
const listen = (ch) => (cb) => {
  const fn = (_e, v) => cb(v);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('orc', {
  getUpdateState: invoke('updates:state'),
  updateAction: invoke('updates:action'),
  getUpdatePreferences: invoke('updates:preferences'),
  setAutoUpdate: invoke('updates:set-auto'),
  onUpdateState: listen('updates:changed'),
  getBuiltinCatalog: invoke('catalog:get'),
  listProjects: invoke('project:list'),
  getProject: invoke('project:get'),
  saveProject: invoke('project:save'),
  deleteProject: invoke('project:delete'),
  listWorkflows: invoke('wf:list'),
  getWorkflow: invoke('wf:get'),
  saveWorkflow: invoke('wf:save'),
  deleteWorkflow: invoke('wf:delete'),
  validate: invoke('wf:validate'),
  exportWorkflow: invoke('wf:export'),
  importWorkflow: invoke('wf:import'),
  pickDirectory: invoke('dialog:dir'),
  exportNode: invoke('node:export'),
  importNode: invoke('node:import'),
  getSkills: invoke('skills:get'),
  saveSkills: invoke('skills:save'),
  importSkill: invoke('skill:import'),
  exportSkill: invoke('skill:export'),
  getLibrary: invoke('library:get'),
  saveLibrary: invoke('library:save'),
  listProviders: invoke('providers:list'),
  saveProviders: invoke('providers:save'),
  detectProviders: invoke('providers:detect'),
  testProvider: invoke('providers:test'),
  acpStatus: invoke('providers:acp-status'),
  installAcpAdapter: invoke('providers:acp-install'),
  startRun: invoke('run:start'),
  retryRun: invoke('run:retry'),
  cancelRun: invoke('run:cancel'),
  approveRun: invoke('run:approve'),
  stopNode: invoke('run:stop-node'),
  restartNode: invoke('run:restart-node'),
  listRuns: invoke('run:list'),
  getRun: invoke('run:get'),
  listArtifacts: invoke('run:artifacts'),
  openArtifact: invoke('run:artifact-open'),
  revealArtifacts: invoke('run:artifacts-reveal'),
  exportLogs: invoke('run:export-logs'),
  onRunEvent: listen('run:event'),
  onRunUpdate: listen('run:update'),
  listAutomations: invoke('automation:list'),
  saveAutomation: invoke('automation:save'),
  deleteAutomation: invoke('automation:delete'),
  runAutomation: invoke('automation:run'),
  setDirty: (v) => ipcRenderer.send('dirty', v === true),
});
