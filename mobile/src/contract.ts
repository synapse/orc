// GENERATED FILE — do not edit. Source: src/core/companion-contract.ts
// Regenerate with: node scripts/sync-companion-contract.mjs
import { z } from 'zod';

/**
 * Canonical zod-only contract for the Orc companion HTTP API.
 *
 * This file is intentionally self-contained: no node:* imports, no React Native, no Electron. It is
 * mirrored verbatim into mobile/src/contract.ts by scripts/sync-companion-contract.mjs so the phone
 * and the desktop speak the exact same shapes.
 */

// ── Shared value shapes ──────────────────────────────────────────────────────────────────────────

export const RunStatus = z.enum(['running', 'succeeded', 'failed', 'cancelled']);
export const NodeStatus = z.enum(['pending', 'running', 'succeeded', 'failed', 'skipped', 'cancelled']);
export const AskKind = z.enum(['text', 'fileRead', 'filePath', 'singleChoice', 'multiChoice']);

export const ChoiceOption = z.object({
  value: z.string(),
  label: z.string(),
});
export type ChoiceOption = z.infer<typeof ChoiceOption>;

export const AskDefinition = z.object({
  key: z.string(),
  title: z.string(),
  kind: AskKind,
  options: z.array(ChoiceOption).optional(),
  varName: z.string().optional(),
});
export type AskDefinition = z.infer<typeof AskDefinition>;

export const WorkflowNode = z.looseObject({
  id: z.string(),
  type: z.string(),
  name: z.string().optional(),
  position: z.looseObject({ x: z.number(), y: z.number() }).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});
export type WorkflowNode = z.infer<typeof WorkflowNode>;

export const WorkflowEdge = z.looseObject({
  id: z.string(),
  source: z.string(),
  target: z.string(),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdge>;

export const Workflow = z.looseObject({
  schemaVersion: z.literal(1),
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  cwd: z.string().optional(),
  runInputs: z.record(z.string(), z.string()).optional(),
  runVars: z.record(z.string(), z.string()).optional(),
  nodes: z.array(WorkflowNode),
  edges: z.array(WorkflowEdge),
});
export type Workflow = z.infer<typeof Workflow>;

export const ProjectSummary = z.looseObject({
  id: z.string(),
  name: z.string(),
  cwd: z.string(),
  workflowCount: z.number(),
  workflows: z.array(z.object({ id: z.string(), name: z.string() })),
  updatedAt: z.string(),
});
export type ProjectSummary = z.infer<typeof ProjectSummary>;

// ── Approval forms ───────────────────────────────────────────────────────────────────────────────

export const ApprovalFieldType = z.enum(['string', 'number', 'boolean', 'enum', 'file', 'multiselect', 'slider', 'date', 'note']);
export type ApprovalFieldType = z.infer<typeof ApprovalFieldType>;

export const ApprovalField = z.looseObject({
  key: z.string(),
  label: z.string().default(''),
  type: ApprovalFieldType.default('string'),
  options: z.array(z.string()).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  required: z.boolean().default(false),
  defaultFrom: z.string().optional(),
  description: z.string().default(''),
  showWhen: z.object({
    key: z.string(),
    equals: z.union([z.string(), z.number(), z.boolean()]),
  }).optional(),
});
export type ApprovalField = z.infer<typeof ApprovalField>;

export const ApprovalWaitingForm = z.looseObject({
  title: z.string(),
  fields: z.array(ApprovalField),
  values: z.record(z.string(), z.string()),
});
export type ApprovalWaitingForm = z.infer<typeof ApprovalWaitingForm>;

export const WaitingState = z.looseObject({
  message: z.string(),
  text: z.string(),
  kind: z.enum(['approval', 'stopped']).optional(),
  form: ApprovalWaitingForm.optional(),
});
export type WaitingState = z.infer<typeof WaitingState>;

// ── Runs & events ────────────────────────────────────────────────────────────────────────────────

export const NodeRun = z.looseObject({
  status: NodeStatus,
  attempt: z.number().optional(),
  inputs: z.record(z.string(), z.unknown()).optional(),
  outputs: z.record(z.string(), z.string()).optional(),
  error: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
  exit: z.string().optional(),
  exitCode: z.number().nullable().optional(),
  waiting: WaitingState.optional(),
});
export type NodeRun = z.infer<typeof NodeRun>;

export const RunRecord = z.looseObject({
  id: z.string(),
  workflowId: z.string(),
  status: RunStatus,
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  error: z.string().optional(),
  snapshot: Workflow,
  nodes: z.record(z.string(), NodeRun),
});
export type RunRecord = z.infer<typeof RunRecord>;

const EventBase = { runId: z.string(), seq: z.number(), ts: z.string() };

export const RunEvent = z.union([
  z.looseObject({ ...EventBase, type: z.literal('run'), status: RunStatus, error: z.string().optional() }),
  z.looseObject({ ...EventBase, type: z.literal('node'), nodeId: z.string(), status: NodeStatus, attempt: z.number(), error: z.string().optional() }),
  z.looseObject({ ...EventBase, type: z.literal('stdout'), nodeId: z.string(), text: z.string() }),
  z.looseObject({ ...EventBase, type: z.literal('stderr'), nodeId: z.string(), text: z.string() }),
  z.looseObject({ ...EventBase, type: z.literal('text'), nodeId: z.string(), text: z.string() }),
  z.looseObject({ ...EventBase, type: z.literal('acp'), nodeId: z.string(), update: z.looseObject({ kind: z.string() }) }),
  z.looseObject({ ...EventBase, type: z.literal('loop'), nodeId: z.string(), target: z.string(), cycle: z.number(), maxCycles: z.number(), exhausted: z.boolean().optional() }),
]);
export type RunEvent = z.infer<typeof RunEvent>;

export const RunSummary = z.looseObject({
  id: z.string(),
  workflowId: z.string(),
  workflowName: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  status: RunStatus,
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  error: z.string().optional(),
  costUsd: z.number().nullable().optional(),
  waitingNodeIds: z.array(z.string()),
});
export type RunSummary = z.infer<typeof RunSummary>;

// ── HTTP request/response schemas ────────────────────────────────────────────────────────────────

export const PairRequest = z.strictObject({
  code: z.string().min(1).max(512),
  label: z.string().optional(),
});
export type PairRequest = z.infer<typeof PairRequest>;

export const PairResponse = z.strictObject({
  deviceId: z.string().min(1),
  sessionToken: z.string().min(1),
});
export type PairResponse = z.infer<typeof PairResponse>;

export const StatusResponse = z.looseObject({
  version: z.string(),
  companionEnabled: z.boolean(),
});
export type StatusResponse = z.infer<typeof StatusResponse>;

export const ProjectsResponse = z.looseObject({
  projects: z.array(ProjectSummary),
});
export type ProjectsResponse = z.infer<typeof ProjectsResponse>;

export const WorkflowResponse = z.looseObject({
  projectId: z.string(),
  workflow: Workflow,
  asks: z.array(AskDefinition),
});
export type WorkflowResponse = z.infer<typeof WorkflowResponse>;

export const RunsResponse = z.looseObject({
  runs: z.array(RunSummary),
});
export type RunsResponse = z.infer<typeof RunsResponse>;

export const StartRunRequest = z.strictObject({
  answers: z.record(z.string(), z.string()),
});
export type StartRunRequest = z.infer<typeof StartRunRequest>;

export const StartRunResponse = z.strictObject({
  runId: z.string().min(1),
});
export type StartRunResponse = z.infer<typeof StartRunResponse>;

export const FormAnswerValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);
export type FormAnswerValue = z.infer<typeof FormAnswerValue>;

export const ApprovalDecisionRequest = z.strictObject({
  approved: z.boolean(),
  form: z.record(z.string(), FormAnswerValue).optional(),
});
export type ApprovalDecisionRequest = z.infer<typeof ApprovalDecisionRequest>;

export const ApprovalResponse = z.looseObject({
  ok: z.literal(true),
  approved: z.boolean(),
});
export type ApprovalResponse = z.infer<typeof ApprovalResponse>;

export const CancelRunResponse = z.looseObject({
  ok: z.literal(true),
  runId: z.string().min(1),
});
export type CancelRunResponse = z.infer<typeof CancelRunResponse>;

export const RunDetailResponse = z.looseObject({
  run: RunRecord,
  events: z.array(RunEvent),
  earliestSeq: z.number().optional(),
  truncated: z.boolean(),
  order: z.array(z.string()),
});
export type RunDetailResponse = z.infer<typeof RunDetailResponse>;

export const ErrorResponse = z.looseObject({
  error: z.string(),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;

// ── Desktop pair/device state (shared by main and renderer; never exposes token hashes) ──────────

export const CompanionDevice = z.object({
  id: z.string().min(1),
  label: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CompanionDevice = z.infer<typeof CompanionDevice>;

export const CompanionDeviceSummary = z.object({
  id: z.string().min(1),
  label: z.string(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
});
export type CompanionDeviceSummary = z.infer<typeof CompanionDeviceSummary>;

export const CompanionPairing = z.object({
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  code: z.string().regex(/^[0-9a-f]{32}$/),
});
export type CompanionPairing = z.infer<typeof CompanionPairing>;

/** QR payload encoded by the desktop and scanned by the phone: `{ v: 1, host, port, code }`. */
export const CompanionQrPayload = z.strictObject({
  v: z.literal(1),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  code: z.string().regex(/^[0-9a-f]{32}$/),
});
export type CompanionQrPayload = z.infer<typeof CompanionQrPayload>;

export const CompanionStatus = z.looseObject({
  enabled: z.boolean(),
  listening: z.boolean(),
  port: z.number().int().min(0).max(65535),
  host: z.string().nullable(),
  hostCandidates: z.array(z.string()),
  pairing: CompanionPairing.optional(),
});
export type CompanionStatus = z.infer<typeof CompanionStatus>;
