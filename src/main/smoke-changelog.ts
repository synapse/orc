/** Deterministic release description used only by the Electron smoke sweep. */
export const SMOKE_CHANGELOG_MARKDOWN = [
  '## What changed',
  '',
  '- A **faster** canvas and a `run --watch` example.',
  '- Read the [release guide](https://example.com/orc/changelog).',
  '',
  '![A release screenshot](https://example.com/orc/changelog.png)',
  '',
  '- [ ] This task-list box stays invisible to an automatic image fetch.',
  '',
  '<script>window.__orcChangelogPwned = true</script>',
  '',
  ...Array.from({ length: 80 }, (_, index) => `Long release note paragraph ${index + 1}. It makes the dialog body scroll while the Close button stays visible.`),
].join('\n');
