import { memo, useContext, useState } from 'react';
import { Handle, Position, useNodeConnections, type NodeProps } from '@xyflow/react';
import { ERROR_EXIT, EXHAUSTED_EXIT, canTakeExhaustedExit, exitsOf, isAgentType, type NodeStatus, type NodeType } from '../../core/schema.ts';
import { retryableNode } from '../../core/retry-visibility.ts';
import { SKILL_DRAG, SkillsContext } from './skills/SkillsContext.tsx';
import { Icon } from './Icon.tsx';
import { RunCtx } from './RunContext.tsx';
import { orc } from '../api.ts';
import './node-colors.css';
import './OrcNode.css';
import { PORT_HANDLE, approvalWaiting, exitTone, KIND, STATUS, TYPE_LABEL, portHandles, type Data, type FNode } from './workflow-model.ts';
import { Elapsed, formatElapsed } from './elapsed.tsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** One labelled connection point: a named exit, a declared output port, the error exit, or the plain output. */
type Anchor = {
  handle?: string;
  label: string;
  tone: 'good' | 'bad' | 'warn' | 'route' | 'port';
};

const TONE_TEXT: Record<Anchor['tone'], string> = { good: 'text-success', bad: 'text-destructive', warn: 'text-warning', route: 'text-info', port: 'text-info' };

type NodeRunLike = { outputs?: Record<string, string> };

/** Keyboard- and pointer-accessible help for a connection point. */
function SocketHint({ hint, children }: { hint: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-60 whitespace-pre-line text-[11px] leading-normal">{hint}</TooltipContent>
    </Tooltip>
  );
}

/** What a socket hands over. Ports need a second line: the reference that reads them. */
const socketHint = (anchor: Anchor) => anchor.tone === 'port'
  ? `Published as "${anchor.label}" for wires dragged from it.\nThe next node reads it as {{in.${anchor.label}}}.`
  : anchor.handle === ERROR_EXIT
  ? 'Taken when this node fails. The next step reads the failure as {{input}}.'
  : anchor.handle
  ? `Taken when the node takes the "${anchor.label}" route. The next step reads the reply as {{input}}.`
  : "This node's reply. The next step reads it as {{input}}.";

const GATE_STATE_TONE: Record<string, string> = {
  APPROVED: 'text-success border-success/40 bg-success/10',
  NEEDS_REFINEMENT: 'text-warning border-warning/40 bg-warning/10',
  BLOCKED: 'text-destructive border-destructive/40 bg-destructive/10',
  FAILED: 'text-destructive border-destructive/40 bg-destructive/10',
  VALIDATING: 'text-info border-info/40 bg-info/10',
  PENDING: 'text-muted-foreground border-border bg-secondary',
};

/** Secondary line on the card: provider for start/agent nodes, otherwise a node-specific summary. */
function subtitleFor(type: NodeType, data: Data, providerNames: Record<string, string>, providerId: string): string {
  if (type === 'start' || isAgentType(type)) return providerNames[providerId] ?? providerId;
  if (type === 'script') return data.config.command.split('/').pop() ?? '';
  if (type === 'code') return data.config.language;
  if (type === 'vote') return `×${data.config.count}`;
  if (type === 'loop') return `×${data.config.maxCycles}`;
  return '';
}

/** The gate's own status line: level, iteration, unresolved count, and a link to the report. */
function GateFooter({ node, config, runId }: { node: NodeRunLike | undefined; config: any; runId: string | null }) {
  if (!node) return null;
  const outputs = node.outputs ?? {};
  const state = outputs.state ?? 'PENDING';
  const report = config.reportName ?? 'design-quality-gate-report.md';
  const openReport = () => { if (runId) void orc.openArtifact({ runId, name: report }).catch(() => {}); };
  return (
    <div className="gate-footer flex flex-col gap-1 rounded-md border px-2 py-1.5 text-[10px]">
      <div className="flex items-center justify-between gap-2">
        <span className={cn('rounded border px-1.5 py-0.5 font-semibold', GATE_STATE_TONE[state] ?? 'text-muted-foreground border-border bg-secondary')}>{state}</span>
        <Button variant="outline" size="xs" className="h-5" disabled={!runId} title={runId ? 'Open the quality gate report' : 'Report appears after the run writes its artifacts'} onClick={openReport}>
          <Icon name="file-text" size={10} /> Report
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
        <span>{(outputs.validationLevel ?? config.validationLevel ?? 'standard')}</span>
        <span>·</span>
        <span>iter {outputs.iterations ?? '0'}</span>
        <span>·</span>
        <span>{outputs.unresolved ?? '0'} unresolved</span>
      </div>
    </div>
  );
}

const STATUS_TEXT: Record<NodeStatus, string> = {
  running: 'text-info',
  succeeded: 'text-success',
  failed: 'text-destructive',
  pending: 'text-muted-foreground',
  cancelled: 'text-muted-foreground',
  skipped: 'text-muted-foreground',
};

function OrcNode({ id, type, data, selected }: NodeProps<FNode>) {
  const { nodes, issues, defaultProvider, providerNames = {}, onRetry, retrying, onReviewApproval, runId } = useContext(RunCtx);
  const { skills, onAttach, onEdit } = useContext(SkillsContext);
  const [skillOver, setSkillOver] = useState(false);

  const run = nodes[id];
  const status = run?.status;
  const skillIds = data.skillIds ?? [];
  const referenceOnly = !isAgentType(type);
  const providerId = data.config.provider ?? defaultProvider;
  // Workflow settings own the default provider; agents without an override resolve to it.
  const sub = subtitleFor(type, data, providerNames, providerId);
  const exits = exitsOf({ type, config: data.config });
  // Only nodes that can hand a loop over offer the exhausted exit. An Approval edge saved before this rule keeps its
  // handle, so it stays visible and can be removed; validation reports it.
  const legacyExhausted = useNodeConnections({ id, handleType: 'source' }).some((connection) => connection.sourceHandle === EXHAUSTED_EXIT);
  const offersExhausted = canTakeExhaustedExit({ type, config: data.config }) || legacyExhausted;
  // Every output sits on the card's right edge: named exits, then declared ports, then the error exit. The port name
  // becomes the wire's label, so a wire dragged from one hands that value to {{in.<port>}} at its target.
  const anchors: Anchor[] = [
    ...(exits ? (offersExhausted ? [...exits, EXHAUSTED_EXIT] : exits).map((exit) => ({ handle: exit, label: exit, tone: exitTone(exit) ?? 'route' }))
      : type === 'end' ? [] : [{ label: 'out', tone: 'route' as const }]),
    ...portHandles(data.config).map((handle) => ({ handle, label: handle.slice(PORT_HANDLE.length), tone: 'port' as const })),
    ...(data.config.errorExit ? [{ handle: ERROR_EXIT, label: ERROR_EXIT, tone: 'bad' as const }] : []),
  ];
  const elapsed = !run?.startedAt ? undefined
    : status === 'running' ? <Elapsed since={run.startedAt} />
    : run.finishedAt ? formatElapsed(new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime())
    : undefined;
  const details = [
    run?.attempt && run.attempt > 1 ? `try ${run.attempt}` : '',
    run?.exit ?? run?.outputs?.verdict ?? '',
    run?.history?.length ? `round ${run.history.length + 1}` : '',
  ].filter(Boolean).join(' · ');
  const waiting = run ? approvalWaiting(run) : undefined;
  // F1: a node the human stopped keeps its internal 'cancelled' status but pauses for "Start again", so the card says "Stopped".
  const stopped = run?.waiting?.kind === 'stopped';
  const description = data.description?.trim();
  const retryable = retryableNode(run) && !!onRetry;
  const hasFooter = skillIds.length > 0 || !!status || !!run?.reusedFromRunId || (!status && issues.has(id)) || (!!waiting && !!onReviewApproval) || retryable;

  const dragOver = (event: React.DragEvent) => {
    if (event.dataTransfer.types.includes(SKILL_DRAG)) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'copy';
      setSkillOver(true);
    }
  };
  const dragLeave = (event: React.DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node)) setSkillOver(false); };
  const drop = (event: React.DragEvent) => {
    const skillId = event.dataTransfer.getData(SKILL_DRAG);
    if (skillId) {
      event.preventDefault();
      event.stopPropagation();
      setSkillOver(false);
      onAttach(id, skillId);
    }
  };

  const ariaLabel = `${type} node ${data.name || id}${status ? `, ${stopped ? 'Stopped' : STATUS[status].label}` : ''}${issues.has(id) ? ', has problems' : ''}`;

  return (
    <Card
      data-testid="canvas-node"
      data-node-id={id}
      data-selected={selected ? 'true' : undefined}
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={drop}
      className={cn(
        `c-${data.ui?.color ?? 'slate'}`,
        'node w-56 gap-0 overflow-visible rounded-lg border py-0 text-foreground shadow-none transition-[border-color,box-shadow] hover:border-(--nc)',
        // Without a footer the last socket row needs the same breathing room the footer's bottom padding gives it.
        !hasFooter && 'pb-2',
        skillOver && 'ring-2 ring-info/70',
        selected && 'border-(--node-selection) ring-2 ring-(--node-selection)/25',
        status === 'running' && 'border-info/60',
        status === 'succeeded' && 'border-success/60',
        status === 'failed' && 'border-destructive/60',
      )}
      aria-label={ariaLabel}
    >
      <div className="node-header flex items-center gap-1.5 px-2.5 py-1">
        <Icon name={data.ui?.icon ?? KIND[type]} size={12} className="shrink-0 text-(--nc)" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11px] leading-tight font-semibold">{data.name || id}</span>
          <span className="block truncate text-[9px] leading-tight capitalize text-muted-foreground">{TYPE_LABEL[type]}{sub ? ` · ${sub}` : ''}</span>
        </span>
        {/* Community provenance is in-memory only; the globe marks the node and never persists. */}
        {data.source && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="community-node-badge nodrag nopan shrink-0 cursor-help text-amber-600 hover:text-amber-700 dark:text-amber-400" data-testid="community-node-badge" aria-label={`Community node. Review ${data.name || id} before use`}>
                <Icon name="globe" size={12} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-64 text-[11px] leading-normal">Community node</TooltipContent>
          </Tooltip>
        )}
        {description && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="node-info nodrag nopan shrink-0 cursor-help text-muted-foreground hover:text-foreground" data-testid="node-info" aria-label={`About ${data.name || id}`}>
                <Icon name="info" size={12} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-64 text-[11px] leading-normal">{description}</TooltipContent>
          </Tooltip>
        )}
      </div>
      {/* Connection points sit between the header and the footer, so the footer stays at the bottom. */}
      {(type !== 'start' || anchors.length > 0) && (
        <div className="node-sockets flex flex-col py-0.5">
          {type !== 'start' && (
            <div className="node-socket nodrag nopan relative flex w-full items-center gap-1 px-3 py-0.5 text-left text-[9px] text-muted-foreground" data-testid="node-socket">
              <SocketHint hint="What earlier steps hand over. The prompt reads it as {{input}}.">
                <Handle type="target" position={Position.Left} tabIndex={0} aria-label="Node input" data-testid="node-handle" />
              </SocketHint>
              <span>in</span>
            </div>
          )}
          {anchors.map((anchor) => (
            <div key={anchor.handle ?? anchor.label} className="node-socket nodrag nopan relative flex w-full items-center justify-end gap-1 px-3 py-0.5 text-[9px] text-muted-foreground" data-testid="node-socket">
              <span className={TONE_TEXT[anchor.tone]}>{anchor.label}</span>
              <SocketHint hint={socketHint(anchor)}>
                <Handle type="source" id={anchor.handle} position={Position.Right} className={`h-${anchor.tone}`} tabIndex={0} aria-label={`${anchor.label} output`} data-testid="node-handle" />
              </SocketHint>
            </div>
          ))}
        </div>
      )}
      {hasFooter && (
        <div className="node-footer flex flex-col gap-1.5 border-t px-3 py-2" data-testid="node-footer">
          {skillIds.length > 0 && (
            <div className="node-skills nodrag nopan flex flex-wrap gap-1" aria-label={referenceOnly ? 'Reference-only skills' : 'Attached skills'}>
              {referenceOnly && <span className="skill-reference-label w-full text-[9px] text-muted-foreground" data-testid="skill-reference-label">Reference only</span>}
              {skillIds.slice(0, 3).map((skillId) => {
                const skill = skills.find((item) => item.id === skillId);
                return (
                  <Button
                    variant="outline"
                    size="xs"
                    key={skillId}
                    className={cn('skill-chip h-5 justify-start rounded-md px-1.5 text-[9px] font-normal', !skill && 'text-destructive')} data-testid="skill-chip"
                    title={skill ? `${skill.name}: ${skill.description}` : `Missing skill: ${skillId}`}
                    onClick={(event) => { event.stopPropagation(); if (skill) onEdit(skill); }}
                  >
                    <Icon name={skill?.icon ?? 'circle-alert'} size={10} />{skill?.name ?? 'Missing skill'}
                  </Button>
                );
              })}
              {skillIds.length > 3 && (
                <Badge variant="secondary" className="skill-chip h-5 rounded-md px-1.5 text-[9px] font-normal" data-testid="skill-chip" title="Select the node to manage all attached skills">
                  +{skillIds.length - 3} more
                </Badge>
              )}
            </div>
          )}
          {type === 'quality-gate' && <GateFooter node={run} config={data.config} runId={runId ?? null} />}
          {(status || run?.reusedFromRunId || (!status && issues.has(id))) && (
            <div className="node-status flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground">
              {status && (stopped
                ? <span className="inline-flex items-center gap-1 text-warning"><span>⏸</span>Stopped</span>
                : <span className={cn('inline-flex items-center gap-1', STATUS_TEXT[status])}>
                    <span className={status === 'running' ? 'inline-block animate-spin' : ''}>{STATUS[status].icon}</span>{STATUS[status].label}
                  </span>)}
              {elapsed && <span className="tabular-nums">{elapsed}</span>}
              {details && <span>{details}</span>}
              {run?.reusedFromRunId && <span className="node-reused inline-flex items-center gap-1" data-testid="node-reused"><Icon name="copy" size={10} />Saved output reused</span>}
              {!status && issues.has(id) && <span className="text-warning">⚠ Needs attention</span>}
            </div>
          )}
          {waiting && onReviewApproval && (
            <div className="approval-waiting nodrag nopan flex items-center gap-1.5 rounded-md bg-info/10 px-1.5 py-1 text-[10px] text-info" data-testid="approval-waiting" onClick={(event) => event.stopPropagation()}>
              <span className="min-w-0 flex-1 truncate">Approval needed</span>
              <Button size="xs" className="primary h-5 px-2 text-[9px]" aria-label={`Review approval for ${data.name || id}`} onClick={() => onReviewApproval(id)}>Review approval</Button>
            </div>
          )}
          {retryable && (
            <Button
              variant="outline"
              size="sm"
              className="node-retry nodrag nopan self-stretch h-6 px-2 text-[10px]" data-testid="node-retry"
              disabled={retrying}
              aria-label={`Retry node ${data.name || id}`}
              title="Retry with saved upstream context and current node settings"
              onClick={(event) => { event.stopPropagation(); onRetry!(id); }}
            >
              <Icon name="refresh-cw" size={11} /> Retry node
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

const MemoizedOrcNode = memo(OrcNode);
export const nodeTypes = Object.fromEntries(Object.keys(KIND).map((type) => [type, MemoizedOrcNode])) as Record<NodeType, typeof MemoizedOrcNode>;
