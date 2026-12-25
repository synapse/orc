import type { Project, ProjectSummary } from '../core/projects.ts';
import type { Issue } from '../core/graph.ts';
import type { ArtifactFile, WorkflowSummary } from '../core/store.ts';
import type { LibraryEntry } from '../core/library.ts';
import type { DesktopUpdateAction, DesktopUpdateState } from '../core/updates.ts';
import type { DesktopChangelogAction, DesktopChangelogState } from '../core/changelog.ts';
import type { AppPreferences, InterfacePreferences } from '../core/preferences.ts';
import type { Automation } from '../core/schedule.ts';
import type { WebhookTrigger } from '../core/webhook.ts';
import type { CompanionDeviceSummary, CompanionStatus } from '../core/companion-contract.ts';
export type { ArtifactFile, WorkflowSummary, CompanionDeviceSummary, CompanionStatus };
import type { SkillDefinition, ProviderDef, RunEvent, RunRecord, RunStatus, Workflow } from '../core/schema.ts';
import type { CommunityResult } from '../core/community.ts';

export interface RunSummary {
  id: string;
  workflowId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  costUsd?: number | null;
}
export interface ProviderInfo { id: string; available: boolean; version: string; path?: string; error?: string }
/** Presence of a provider's ACP launch command. Protocol initialization happens when a run starts. */
export interface AcpStatus { available: boolean; command: string; args?: string[]; path?: string; error?: string }
/** Result of installing an ACP adapter locally. `command`/`args` are the node launch that replaces npx. */
export interface AcpInstallResult { ok: boolean; command?: string; args?: string[]; env?: Record<string, string>; error?: string; output?: string }

/** Typed view of the bridge exposed by src/main/preload.cjs. */
export interface OrcApi {
  getChangelogState(): Promise<DesktopChangelogState>;
  changelogAction(action: DesktopChangelogAction): Promise<void>;
  onChangelogState(cb: (state: DesktopChangelogState) => void): () => void;
  getUpdateState(): Promise<DesktopUpdateState>;
  updateAction(action: DesktopUpdateAction): Promise<void>;
  getUpdatePreferences(): Promise<AppPreferences>;
  setAutoUpdate(enabled: boolean): Promise<AppPreferences>;
  getInterfacePreferences(): Promise<InterfacePreferences>;
  setInterfacePreferences(patch: Partial<InterfacePreferences>): Promise<InterfacePreferences>;
  onUpdateState(cb: (state: DesktopUpdateState) => void): () => void;
  getBuiltinCatalog(): Promise<{ nodes: LibraryEntry[]; skills: SkillDefinition[]; workflows: Workflow[] }>;
  getCommunity(): Promise<CommunityResult>;
  refreshCommunity(): Promise<CommunityResult>;
  listProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project>;
  saveProject(doc: unknown): Promise<Project>;
  deleteProject(id: string): Promise<void>;
  listWorkflows(): Promise<WorkflowSummary[]>;
  getWorkflow(id: string): Promise<Workflow>;
  saveWorkflow(doc: unknown): Promise<Workflow>;
  deleteWorkflow(id: string): Promise<void>;
  validate(doc: unknown): Promise<Issue[]>;
  exportWorkflow(doc: unknown): Promise<boolean>;
  importWorkflow(): Promise<Workflow | null>;
  pickDirectory(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  /** Pick a Markdown or text file with the native picker and return its path (null when canceled). */
  pickFileRead(): Promise<string | null>;
  exportNode(entry: LibraryEntry): Promise<boolean>;
  importNode(): Promise<LibraryEntry | null>;
  getSkills(): Promise<SkillDefinition[]>;
  saveSkills(list: SkillDefinition[]): Promise<SkillDefinition[]>;
  importSkill(): Promise<SkillDefinition | null>;
  exportSkill(skill: SkillDefinition): Promise<boolean>;
  getLibrary(): Promise<LibraryEntry[]>;
  saveLibrary(list: LibraryEntry[]): Promise<LibraryEntry[]>;
  listProviders(): Promise<ProviderDef[]>;
  saveProviders(list: ProviderDef[]): Promise<ProviderDef[]>;
  detectProviders(): Promise<ProviderInfo[]>;
  testProvider(def: ProviderDef): Promise<ProviderInfo>;
  acpStatus(def: ProviderDef): Promise<AcpStatus>;
  installAcpAdapter(def: ProviderDef): Promise<AcpInstallResult>;
  startRun(request: { workflow: unknown; answers: Record<string, string> }): Promise<string>;
  retryRun(request: { runId: string; nodeId: string; workflow: Workflow }): Promise<string>;
  cancelRun(id: string): Promise<void>;
  approveRun(decision: { runId: string; nodeId: string; approved: boolean; note?: string; text?: string; form?: Record<string, string | number | boolean | string[]> }): Promise<void>;
  stopNode(request: { runId: string; nodeId: string }): Promise<void>;
  restartNode(request: { runId: string; nodeId: string }): Promise<void>;
  listRuns(workflowId?: string): Promise<RunSummary[]>;
  getRunRecord(id: string): Promise<RunRecord>;
  getRun(id: string): Promise<{ run: RunRecord; events: RunEvent[] }>;
  listArtifacts(runId: string): Promise<ArtifactFile[]>;
  openArtifact(request: { runId: string; name: string }): Promise<void>;
  revealArtifacts(runId: string): Promise<void>;
  exportLogs(request: { name: string; text: string }): Promise<boolean>;
  exportReport(request: { name: string; text: string }): Promise<boolean>;
  listAutomations(): Promise<Automation[]>;
  saveAutomation(draft: unknown): Promise<Automation>;
  deleteAutomation(id: string): Promise<void>;
  runAutomation(id: string): Promise<string>;
  listWebhooks(): Promise<WebhookTrigger[]>;
  saveWebhook(draft: unknown): Promise<WebhookTrigger>;
  deleteWebhook(id: string): Promise<void>;
  /** The port the loopback webhook server bound, or null while it is not listening (a busy or
   *  unusable port disables it); the UI then shows its not-running placeholder. */
  webhookPort(): Promise<number | null>;
  companionStatus(): Promise<CompanionStatus>;
  setCompanionEnabled(enabled: boolean): Promise<CompanionStatus>;
  regenerateCompanionCode(): Promise<CompanionStatus>;
  listCompanionDevices(): Promise<CompanionDeviceSummary[]>;
  revokeCompanionDevice(id: string): Promise<void>;
  /** Called with one batch of events per ~100ms flush. */
  onRunEvent(cb: (events: RunEvent[]) => void): () => void;
  onRunUpdate(cb: (r: RunRecord) => void): () => void;
  setDirty(v: boolean): void;
}

export const orc = (window as unknown as { orc: OrcApi }).orc;
