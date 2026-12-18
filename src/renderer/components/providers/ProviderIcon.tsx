import type { AdapterKind } from '../../../core/schema.ts';
import { Icon } from '../Icon.tsx';

const KIND_ICON: Record<AdapterKind, string> = {
  claude: 'brain',
  codex: 'code',
  pi: 'zap',
  omp: 'cpu',
  hermes: 'rocket',
  opencode: 'package',
  freehand: 'sparkles',
  custom: 'terminal',
};

export function ProviderIcon({ kind, size = 16, className = '' }: { kind: AdapterKind; size?: number; className?: string }) {
  return <Icon name={KIND_ICON[kind]} size={size} className={`shrink-0 text-muted-foreground ${className}`} />;
}
