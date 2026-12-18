import type { AdapterKind } from '../../../core/schema.ts';

export const KIND_LABEL: Record<AdapterKind, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'Pi',
  omp: 'OMP',
  hermes: 'Hermes',
  opencode: 'OpenCode',
  freehand: 'Freehand',
  custom: 'Custom CLI',
};
