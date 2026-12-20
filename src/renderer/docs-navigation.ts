/**
 * Information architecture for the in-app help guide.
 *
 * The tree mirrors the sections in `help.md` exactly (ids are the headings slugged
 * the same way HelpDialog derives them) so the sidebar and the rendered content
 * can never drift apart. Titles are shown from the rendered sections, not copied
 * here, so a heading rename in help.md stays visible in the nav.
 */
export interface DocsSubSection {
  id: string;
}

export interface DocsEntry extends DocsSubSection {
  children?: DocsSubSection[];
}

export interface DocsGroup {
  id: string;
  label: string;
  entries: DocsEntry[];
}

export const DOCS_TREE: DocsGroup[] = [
  {
    id: 'getting-started',
    label: 'Getting started',
    entries: [
      { id: 'overview' },
      { id: 'getting-started' },
    ],
  },
  {
    id: 'building',
    label: 'Building workflows',
    entries: [
      { id: 'workflows' },
      { id: 'nodes-and-libraries' },
      { id: 'node-settings' },
      {
        id: 'prompts-ports-and-modes',
        children: [
          { id: 'prompt-and-prompt-hints' },
          { id: 'named-outputs' },
          { id: 'data-passing' },
        ],
      },
    ],
  },
  {
    id: 'execution',
    label: 'Runs & review',
    entries: [
      { id: 'design-quality-gate' },
      { id: 'loops-reviews-and-approvals' },
      { id: 'runs-and-retries' },
      { id: 'automations' },
    ],
  },
  {
    id: 'reference',
    label: 'Reference',
    entries: [
      { id: 'providers-and-models' },
      { id: 'preferences-and-updates' },
      { id: 'skills' },
      { id: 'projects-and-storage' },
      { id: 'troubleshooting' },
    ],
  },
];
