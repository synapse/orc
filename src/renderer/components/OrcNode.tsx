import { useContext, useState } from 'react';
import { Handle, Position, useNodeConnections, type NodeProps } from '@xyflow/react';
import { EXHAUSTED_EXIT, canTakeExhaustedExit, exitsOf, isAgentType, type NodeType } from '../../core/schema.ts';
import { SKILL_DRAG, SkillsContext } from './skills/SkillsContext.tsx';
import { Icon } from './Icon.tsx';
import { RunCtx } from './RunContext.tsx';
import './node-colors.css';
import './OrcNode.css';
import { PORT_HANDLE, approvalWaiting, exitTone, KIND, STATUS, TYPE_LABEL, portHandles, type FNode } from './workflow-model.ts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

function OrcNode({ id, type, data, selected }: NodeProps<FNode>) {
  const { nodes, issues, defaultProvider, providerNames = {}, onRetry, retrying, onReviewApproval } = useContext(RunCtx);
  const status = nodes[id]?.status;
  const { skills, onAttach, onEdit } = useContext(SkillsContext);
  const [skillOver, setSkillOver] = useState(false);
  const skillIds = data.skillIds ?? [];
  const referenceOnly = !isAgentType(type);
  const providerId = data.config.provider ?? defaultProvider;
  // Start's provider is shown as the workflow default; agents without their own resolve to the same one.
  const sub = type === 'start' || isAgentType(type) ? providerNames[providerId] ?? providerId
    : type === 'script' ? data.config.command.split('/').pop()
    : type === 'code' ? data.config.language
    : type === 'vote' ? `×${data.config.count}`
    : type === 'loop' ? `×${data.config.maxCycles}`
    : '';
  const exits = exitsOf({ type, config: data.config });
  // Only nodes that can hand a loop over offer the exhausted exit. An Approval edge saved before this rule keeps its
  // handle, so it stays visible and can be removed; validation reports it.
  const legacyExhausted = useNodeConnections({ id, handleType: 'source' }).some((connection) => connection.sourceHandle === EXHAUSTED_EXIT);
  const offersExhausted = canTakeExhaustedExit({ type, config: data.config }) || legacyExhausted;
  const handles = exits && (offersExhausted ? [...exits, EXHAUSTED_EXIT] : exits);
  // Declared output ports get their own handles: a wire dragged from one carries that port's value to {{in.<port>}}.
  const ports = portHandles(data.config);
  const waiting = nodes[id] ? approvalWaiting(nodes[id]) : undefined;

  return (
    <Card
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(SKILL_DRAG)) {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'copy';
          setSkillOver(true);
        }
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as globalThis.Node)) setSkillOver(false); }}
      onDrop={(event) => {
        const skillId = event.dataTransfer.getData(SKILL_DRAG);
        if (skillId) {
          event.preventDefault();
          event.stopPropagation();
          setSkillOver(false);
          onAttach(id, skillId);
        }
      }}
      className={cn(
        'node w-56 gap-0 overflow-visible rounded-lg border py-0 text-foreground shadow-none transition-[border-color,box-shadow] hover:border-(--nc)',
        skillOver && 'ring-2 ring-info/70',
        selected && 'border-(--node-selection) ring-2 ring-(--node-selection)/25',
        status === 'running' && 'border-info/60',
        status === 'succeeded' && 'border-success/60',
        status === 'failed' && 'border-destructive/60',
      )}
      style={handles && handles.length > 2 ? { minHeight: handles.length * 24 + 12 } : undefined}
      aria-label={`${type} node ${data.name || id}${status ? `, ${STATUS[status].label}` : ''}${issues.has(id) ? ', has problems' : ''}`}
    >
      {type !== 'start' && <Handle type="target" position={Position.Left} />}
      <div className="flex items-center gap-2.5 py-2.5 pr-2 pl-3">
        <span className={cn('node-icon size-8 rounded-md', `c-${data.ui?.color ?? 'slate'}`)}><Icon name={data.ui?.icon ?? KIND[type]} size={17} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold">{data.name || id}</span>
          <span className="block text-[10px] capitalize text-muted-foreground">{TYPE_LABEL[type]}{sub ? ` · ${sub}` : ''}</span>
        </span>
      </div>
      {data.description?.trim() && <p className="node-footer node-description border-t px-3 py-2 text-[10px] leading-normal text-muted-foreground">{data.description}</p>}
      {skillIds.length > 0 && (
        <div className="node-skills nodrag nopan flex flex-wrap gap-1 px-3 py-2" aria-label={referenceOnly ? 'Reference-only skills' : 'Attached skills'}>
          {referenceOnly && <span className="skill-reference-label w-full text-[9px] text-muted-foreground">Reference only</span>}
          {skillIds.slice(0, 3).map((skillId) => {
            const skill = skills.find((item) => item.id === skillId);
            return (
              <Button
                variant="outline"
                size="xs"
                key={skillId}
                className={cn('skill-chip h-5 justify-start rounded-md px-1.5 text-[9px] font-normal', !skill && 'text-destructive')}
                title={skill ? `${skill.name}: ${skill.description}` : `Missing skill: ${skillId}`}
                onClick={(event) => { event.stopPropagation(); if (skill) onEdit(skill); }}
              >
                <Icon name={skill?.icon ?? 'circle-alert'} size={10} />{skill?.name ?? 'Missing skill'}
              </Button>
            );
          })}
          {skillIds.length > 3 && <Badge variant="secondary" className="skill-chip h-5 rounded-md px-1.5 text-[9px] font-normal" title="Select the node to manage all attached skills">+{skillIds.length - 3} more</Badge>}
        </div>
      )}
      {status && (
        <div className={cn(
          'node-status border-t px-3 py-1.5 text-[10px]',
          status === 'running' && 'text-info',
          status === 'succeeded' && 'text-success',
          status === 'failed' && 'text-destructive',
          (status === 'cancelled' || status === 'skipped' || status === 'pending') && 'text-muted-foreground',
        )}>
          <span className={status === 'running' ? 'inline-block animate-spin' : ''}>{STATUS[status].icon}</span> {STATUS[status].label}{nodes[id].attempt > 1 ? ` (try ${nodes[id].attempt})` : ''}{nodes[id].exit ?? nodes[id].outputs?.verdict ? ` · ${nodes[id].exit ?? nodes[id].outputs!.verdict}` : ''}{nodes[id].history?.length ? ` · round ${nodes[id].history!.length + 1}` : ''}
        </div>
      )}
      {nodes[id]?.reusedFromRunId && <div className="node-status node-reused flex items-center gap-1 border-t px-3 py-1.5 text-[10px] text-muted-foreground"><Icon name="copy" size={10} /> Saved output reused</div>}
      {(status === 'failed' || status === 'cancelled') && onRetry && (
        <Button
          variant="outline"
          size="sm"
          className="node-retry nodrag nopan mx-2.5 mb-2.5 h-6 px-2 text-[10px]"
          disabled={retrying}
          aria-label={`Retry node ${data.name || id}`}
          title="Retry with saved upstream context and current node settings"
          onClick={(event) => { event.stopPropagation(); onRetry(id); }}
        >
          <Icon name="refresh-cw" size={11} /> Retry node
        </Button>
      )}
      {!status && issues.has(id) && <div className="node-status border-t px-3 py-1.5 text-[10px] text-warning">⚠ Needs attention</div>}
      {waiting && onReviewApproval && (
        <div className="approval-waiting nodrag nopan flex items-center gap-1.5 border-t bg-info/10 px-3 py-1.5 text-[10px] text-info" onClick={(event) => event.stopPropagation()}>
          <span className="min-w-0 flex-1 truncate">Approval needed</span>
          <Button size="xs" className="primary h-5 px-2 text-[9px]" aria-label={`Review approval for ${data.name || id}`} onClick={() => onReviewApproval(id)}>Review approval</Button>
        </div>
      )}
      {handles ? handles.map((exit, index) => {
        const top = `${Math.round((100 * (index + 1)) / (handles.length + 1))}%`;
        const tone = exitTone(exit);
        const glyph = tone === 'good' ? '✓' : tone === 'bad' ? '✕' : tone === 'warn' ? '!' : '';
        const toneText = tone === 'good' ? 'text-success' : tone === 'bad' ? 'text-destructive' : tone === 'warn' ? 'text-warning' : 'text-info';
        return (
          <span key={exit}>
            <Handle type="source" id={exit} position={Position.Right} style={{ top }} className={`h-${tone}`} />
            {glyph
              // Toned exits keep just their mark; the name is one hover away.
              ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span aria-label={`${exit} exit`} className={`nodrag nopan absolute right-1.5 -translate-y-1/2 cursor-help text-[9px] ${toneText}`} style={{ top }}>{glyph}</span>
                  </TooltipTrigger>
                  <TooltipContent side="right">{exit}</TooltipContent>
                </Tooltip>
              )
              : <span className={`absolute right-1.5 -translate-y-1/2 text-[9px] pointer-events-none ${toneText}`} style={{ top }}>{exit}</span>}
          </span>
        );
      }) : type !== 'end' && <Handle type="source" position={Position.Right} />}
      {ports.length > 0 && (
        <div className="node-ports nodrag nopan flex flex-wrap gap-1 border-t px-3 py-1.5" aria-label="Output ports">
          {ports.map((handle) => {
            const port = handle.slice(PORT_HANDLE.length);
            return (
              <span key={handle} className="relative inline-flex items-center rounded-md border px-1.5 py-0.5 text-[9px] text-muted-foreground" title={`Output port "${port}": drag to hand it to {{in.${port}}} at the next node`}>
                {port}
                <Handle type="source" id={handle} position={Position.Right} className="h-port" style={{ position: 'absolute', right: -5, top: '50%' }} />
              </span>
            );
          })}
        </div>
      )}
      {data.config?.errorExit && (
        <>
          <Handle type="source" id="error" position={Position.Bottom} className="h-bad" />
          <span className="absolute bottom-[-13px] left-1/2 -translate-x-[calc(50%-8px)] text-[9px] pointer-events-none text-destructive">✕ error</span>
        </>
      )}
    </Card>
  );
}

export const nodeTypes = Object.fromEntries(Object.keys(KIND).map((type) => [type, OrcNode])) as Record<NodeType, typeof OrcNode>;
