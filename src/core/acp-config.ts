import type { AdapterKind, ProviderDef } from './schema.ts';

/** One provider's ACP connection settings. Permission is Orc's non-interactive policy, not a protocol field. */
export interface AcpSettings {
  command: string;
  args: string[];
  env: Record<string, string>;
  permission: 'reject' | 'allow';
}

/** Result of locating an ACP launcher. The check itself lives in acp.ts (node-only). */
export interface AcpExecutableResult {
  path?: string;
  error?: string;
}

/** ACP launch commands shipped with Orc. Execution still defaults to CLI: choosing ACP is explicit.
 * This module stays free of Node imports because the renderer reads these defaults. */
export const ACP_DEFAULTS: Partial<Record<AdapterKind, AcpSettings>> = {
  opencode: { command: 'opencode', args: ['acp'], env: {}, permission: 'reject' },
  freehand: { command: 'freehand', args: ['acp'], env: {}, permission: 'reject' },
  codex: { command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp'], env: {}, permission: 'reject' },
  claude: { command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp'], env: {}, permission: 'reject' },
  pi: { command: 'npx', args: ['-y', 'pi-acp'], env: {}, permission: 'reject' },
};

/** Adapter packages Orc can install into its own data folder. Native ACP providers have no entry. */
export const ACP_PACKAGES: Partial<Record<AdapterKind, string>> = {
  codex: '@agentclientprotocol/codex-acp',
  claude: '@agentclientprotocol/claude-agent-acp',
  pi: 'pi-acp',
};

/** The ACP settings a provider would use, with its overrides applied over the catalog defaults. */
export function acpSettingsFor(def: ProviderDef): AcpSettings | undefined {
  const base = ACP_DEFAULTS[def.kind];
  if (!def.acp && !base) return undefined;
  const command = def.acp?.command || base?.command;
  if (!command) return undefined;
  return {
    command,
    // An empty override list keeps the catalog args; those are the package invocation itself.
    args: def.acp?.args?.length ? def.acp.args : base?.args ?? [],
    env: { ...(base?.env ?? {}), ...(def.acp?.env ?? {}) },
    permission: def.acp?.permission ?? base?.permission ?? 'reject',
  };
}
