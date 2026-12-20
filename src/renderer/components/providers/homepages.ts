import { BUILTIN_PROVIDERS, type AdapterKind } from '../../../core/schema.ts';

/** Home page for each built-in provider kind, taken from the provider definitions (data/providers.json). Custom CLIs have none. */
export const PROVIDER_HOMEPAGES = Object.fromEntries(
  BUILTIN_PROVIDERS.flatMap((p) => (p.homepage ? [[p.kind, p.homepage]] : [])),
) as Partial<Record<AdapterKind, string>>;

export function providerHomepage(kind: AdapterKind): string | undefined {
  return PROVIDER_HOMEPAGES[kind];
}
