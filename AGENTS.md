# Agent instructions

## In-app documentation

When adding or changing a user-facing feature, ask the developer whether the feature should be added to the in-app guide (`src/renderer/help.md`) before finishing the task. Ask once per feature; do not silently skip the question or add documentation the developer declined.

If the developer says yes:

- Put the detail under the owning `##` section using `###` subsections. A new `##` section also needs an entry in `src/renderer/docs-navigation.ts`.
- Add or update the relevant assertion in `tests/help-docs.test.ts` when the guide gains a control or workflow, so a later edit cannot silently drop it.
- Verify with `node --test tests/help-docs.test.ts tests/sidebar-docs.test.ts`.
