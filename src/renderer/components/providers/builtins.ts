import { BUILTIN_PROVIDERS, type ProviderDef } from '../../../core/schema.ts';

/**
 * Clone a built-in provider as a new, editable instance (`claude-2`, "Claude Code (copy)", …).
 * The instance is never a built-in again, so it saves as a plain override alongside the catalog.
 */
export function builtinCopy(builtinId: string, draft: ProviderDef[]): ProviderDef | undefined {
  const builtin = BUILTIN_PROVIDERS.find((item) => item.id === builtinId);
  if (!builtin) return undefined;
  let number = 2;
  while (draft.some((provider) => provider.id === `${builtin.id}-${number}`)) number++;
  const id = `${builtin.id}-${number}`;
  let name = `${builtin.name} (copy)`;
  for (let suffix = 2; draft.some((provider) => provider.name === name); suffix++) name = `${builtin.name} (copy ${suffix})`;
  return { ...structuredClone(builtin), id, name, builtin: false };
}
