import { AdapterKinds, BUILTIN_PROVIDERS, type AdapterKind } from '../../../core/schema.ts';
import { Icon } from '../Icon.tsx';

/** Icon name per adapter kind, taken from the provider definitions (data/providers.json). */
export const KIND_ICON = Object.fromEntries(
  AdapterKinds.map((kind) => [kind, BUILTIN_PROVIDERS.find((p) => p.kind === kind)?.icon ?? 'bot']),
) as Record<AdapterKind, string>;

export function ProviderIcon({ kind, size = 16, className = '' }: { kind: AdapterKind; size?: number; className?: string }) {
  return <Icon name={KIND_ICON[kind]} size={size} className={`shrink-0 text-muted-foreground ${className}`} />;
}
