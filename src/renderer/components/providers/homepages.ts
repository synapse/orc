import type { AdapterKind } from '../../../core/schema.ts';

/** Home page for each built-in provider kind, keyed by kind so copies keep it. Custom CLIs have none. */
export const PROVIDER_HOMEPAGES: Partial<Record<AdapterKind, string>> = {
  claude: 'https://code.claude.com',
  codex: 'https://developers.openai.com/codex/',
  pi: 'https://pi.dev',
  omp: 'https://github.com/can1357/oh-my-pi',
  hermes: 'https://hermesagent.com',
  opencode: 'https://opencode.ai',
  freehand: 'https://github.com/microsoft/FreeHand',
};

export function providerHomepage(kind: AdapterKind): string | undefined {
  return PROVIDER_HOMEPAGES[kind];
}
