import { AdapterKinds, BUILTIN_PROVIDERS, type AdapterKind } from '../../../core/schema.ts';

/** Display name per adapter kind, taken from the built-in provider definitions (data/providers.json). */
export const KIND_LABEL = Object.fromEntries(
  AdapterKinds.map((kind) => [kind, BUILTIN_PROVIDERS.find((p) => p.kind === kind)?.name ?? kind]),
) as Record<AdapterKind, string>;
