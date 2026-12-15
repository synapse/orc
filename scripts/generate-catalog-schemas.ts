import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  AgentNode, ApprovalNode, AssertNode, CodeNode, CompareNode, ConditionNode, DiscoverNode, EndNode, FileReadNode, FileWriteNode, FilterNode,
  ForEachNode, GitNode, HttpNode, JsonNode, LoopNode, MergeNode, NotifyNode, ParallelNode, PlanNode, ProviderDef, QualityGateNode,
  RedactNode, ReplaceNode, ReviewNode, RouterNode, ScriptNode, SerialNode, StartNode, SubworkflowNode, TextNode, ValidateNode, VariableNode,
  VoteNode, WaitNode,
} from '../src/core/schema.ts';
import { LibraryEntryBase } from '../src/core/library.ts';
import { SkillCatalogEntry } from '../src/core/skills.ts';
import { WorkflowTemplate } from '../src/core/projects.ts';

const OUT_DIR = path.join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'core', 'data', 'schema');

/** Config options per node type: a library entry's config must match the branch for its `type`. */
const NODE_CONFIGS: [label: string, schema: z.ZodType][] = [
  ['Start node config (type: "start")', StartNode.shape.config],
  ['Agent node config (type: "agent")', AgentNode.shape.config],
  ['Review node config (type: "review")', ReviewNode.shape.config],
  ['Router node config (type: "router")', RouterNode.shape.config],
  ['Best-of-N node config (type: "vote")', VoteNode.shape.config],
  ['Script node config (type: "script")', ScriptNode.shape.config],
  ['Code node config (type: "code")', CodeNode.shape.config],
  ['Condition node config (type: "condition")', ConditionNode.shape.config],
  ['For-each node config (type: "foreach")', ForEachNode.shape.config],
  ['Loop node config (type: "loop")', LoopNode.shape.config],
  ['Parallel node config (type: "parallel")', ParallelNode.shape.config],
  ['Serial node config (type: "serial")', SerialNode.shape.config],
  ['Merge node config (type: "merge")', MergeNode.shape.config],
  ['Approval node config (type: "approval")', ApprovalNode.shape.config],
  ['Plan node config (type: "plan")', PlanNode.shape.config],
  ['Sub-workflow node config (type: "subworkflow")', SubworkflowNode.shape.config],
  ['Text node config (type: "text")', TextNode.shape.config],
  ['Notify node config (type: "notify")', NotifyNode.shape.config],
  ['Redact node config (type: "redact")', RedactNode.shape.config],
  ['Validate node config (type: "validate")', ValidateNode.shape.config],
  ['Compare node config (type: "compare")', CompareNode.shape.config],
  ['Assert node config (type: "assert")', AssertNode.shape.config],
  ['Discover node config (type: "discover")', DiscoverNode.shape.config],
  ['Quality gate node config (type: "quality-gate")', QualityGateNode.shape.config],
  ['HTTP node config (type: "http")', HttpNode.shape.config],
  ['Wait node config (type: "wait")', WaitNode.shape.config],
  ['File-read node config (type: "file-read")', FileReadNode.shape.config],
  ['File-write node config (type: "file-write")', FileWriteNode.shape.config],
  ['Git node config (type: "git")', GitNode.shape.config],
  ['JSON node config (type: "json")', JsonNode.shape.config],
  ['Filter node config (type: "filter")', FilterNode.shape.config],
  ['Replace node config (type: "replace")', ReplaceNode.shape.config],
  ['Variable node config (type: "variable")', VariableNode.shape.config],
  ['End node config (type: "end")', EndNode.shape.config],
];

/** Per-type config branches + the full entry schema for the node library. */
export function nodeCatalogSchema() {
  const config = z.union(NODE_CONFIGS.map(([label, schema]) => schema.meta({ title: label })));
  return LibraryEntryBase.omit({ config: true }).extend({ config });
}

export const nodeCatalog = z
  .array(nodeCatalogSchema())
  .meta({
    $id: 'orc-node-catalog',
    title: 'Orc node library catalog (src/core/data/nodes.json)',
    description:
      'Predefined nodes users drag onto workflows. Config must be valid for the entry’s "type" (see anyOf branches); ' +
      'unknown keys for that type are stripped on load, so extra properties are inert. Every entry carries ' +
      '"output": "{{output}}" with the default {{output}} syntax; agent-like types (agent, review, router, vote) read ' +
      'config.output at runtime to shape their reply — {{output}} is the agent’s raw reply, other {{…}} references ' +
      'resolve as usual ({{start}}, {{input}}, {{in.<port>}}, {{nodes.<id>.output}}, {{nodes.<id>.input}}, {{nodes.<id>.outputs.<name>}}, ' +
      '{{ask:Question}} / {{fileRead:Question}} (a picked .md/.txt file, answered with its contents) / {{filePath:Question}} (a picked file, answered with its path) ' +
      '— questions answered interactively at run time — {{ask[name]:Question}} with {{vars.name}}, ' +
      '{{project.cwd}}, {{loop.feedback}}, {{loop.iteration}}). ' +
      'Non-agent node types ignore config.output; shape their output with a Text node downstream.',
  });

export const workflowCatalog = z
  .array(WorkflowTemplate)
  .meta({
    $id: 'orc-workflow-catalog',
    title: 'Orc workflow catalog (src/core/data/workflows.json)',
    description:
      'Predefined workflows: a document shape with template nodes (templateId into the node library + optional name, ' +
      'description, skillIds, config, ui overrides). Unknown config keys are stripped on load. Fields "skills", ' +
      '"runInputs", and "runVars" only appear in resolved run snapshots. Templates reference skills by id (node.skillIds); agents ' +
      'render prompts with {{…}} references: {{start}} (Start task text), {{input}} (upstream output text), ' +
      '{{nodes.<id>.output / .input / .outputs.<name>}}, {{in.<port>}} (the value a port-labelled wire carries), ' +
      'run-input questions answered at run time: {{ask:Question}} (typed text), {{fileRead:Question}} (a picked .md/.txt file, answered with its contents), ' +
      '{{filePath:Question}} (a picked file, answered with its path) — each also takes a variable name ({{ask[name]:Question}}) saved as {{vars.name}}, plus ' +
      '{{chooseOne[name]:Question|value=Label,…}} (one choice; alias {{pickOne}}) and {{chooseMany[name]:Question|value=Label,…}} (several choices; alias {{pickMany}}) — the dialog shows option labels, answers store values, joined with ", " for chooseMany — plus ' +
      '{{item}}, {{index}}, {{project.cwd}}, {{loop.feedback}}, {{loop.iteration}}.',
  });

export const providerCatalog = z
  .array(ProviderDef)
  .meta({
    $id: 'orc-provider-catalog',
    title: 'Orc provider catalog (src/core/data/providers.json)',
    description:
      'Configured agent CLI providers. kind selects the output-parsing adapter (claude, codex, pi, omp, hermes, opencode, custom); custom CLIs ' +
      'answer with plain stdout. "models": the first entry is the default. "args" is the argv template — custom providers ' +
      'must contain {{prompt}}; built-ins prepend {{model}}, {{effort}}, {{project.cwd}}… fragments. ' +
      '"invocation" overrides the argv assembly per adapter; conditional groups carry {when: model|effort|permissionMode|hooksDisabled|skillsDisabled|session|sessionStart|sessionResume|sessionOff}. ' +
      '{{sessionId}} carries the provider conversation id: sessionStart is the first round of a reused session, sessionResume continues it, session is either, and sessionOff means the node reuses no session. ' +
      'defaultModel/defaultPermissionMode are legacy (migrated on load). Provider IDs must be unique.',
  });

export const skillCatalog = z
  .array(SkillCatalogEntry)
  .meta({
    $id: 'orc-skill-catalog',
    title: 'Orc skill catalog (src/core/data/skills.json)',
    description:
      'Reusable instruction sets attachable to agent-like nodes via skillIds. "instructionsFile" names the Markdown file ' +
      'in src/core/data/skills/ (optional YAML frontmatter with name/description/icon/color; imported plain Markdown keeps its full literal text). ' +
      'The loaded runtime entry also carries "instructions" (the file contents) and builtin: true. IDs must be unique.',
  });

const FILES = {
  'nodes.schema.json': nodeCatalog,
  'workflows.schema.json': workflowCatalog,
  'providers.schema.json': providerCatalog,
  'skills.schema.json': skillCatalog,
};

export type CatalogSchemas = Record<keyof typeof FILES, object>;

/** JSON Schema (draft 2020-12) for each catalog, derived from the runtime zod schemas at load time. */
export function buildCatalogSchemas(): CatalogSchemas {
  return Object.fromEntries(Object.entries(FILES).map(([file, schema]) => {
    // io: 'input' = shape of documents on disk (defaults stay optional; ProviderDef's load-time transform dropped)
    return [file, z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })];
  })) as CatalogSchemas;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const built = buildCatalogSchemas();
  for (const [file, json] of Object.entries(built)) {
    fs.writeFileSync(path.join(OUT_DIR, file), `${JSON.stringify(json, null, 2)}\n`);
    console.log(`${file}: ${(JSON.stringify(json, null, 2).length / 1024).toFixed(1)} kB`);
  }
}
