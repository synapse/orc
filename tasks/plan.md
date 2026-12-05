# Implementation Plan: Split smoke.ts into sectioned e2e tests

## Overview
Split `src/main/smoke.ts` (~1137 lines, one long sequential script) into a small `e2e/`
folder: shared helpers in `e2e/utils.ts`, and one `<section>.e2e.ts` file per app section
under `e2e/`. `src/main/smoke.ts` keeps the seed + runner glue and delegates to the section
files in the same order, so behavior and output are unchanged.

## Architecture Decisions
- Keep `src/main/smoke.ts` as the entry point: `seedSmoke` and a `runSmoke` that iterates
  section modules. This preserves the existing `main.ts` call site and the ORC_SMOKE flow.
- All shared helpers (`js`, `wait`, `check`, `click`, `textClick`, `fill`, `combobox`,
  `selectField`, `selectOptions`, `acceptConfirm`, `cancelConfirm`, `focusWidget`, `press`,
  `pressText`, `snap`, `renameViaSettings`, plus new selector utils `byRole`/`byTestId` and
  the dialog/listbox helpers) live in `e2e/utils.ts` and are constructed by a small factory
  bound to a `BrowserWindow` (so per-file state like `step` stays per-section).
- Each section file exports `export async function runX(env: SmokeEnv)` where `env` carries
  the helpers, `errors`, and `screenshot`. `runSmoke` just calls them in order inside the
  try/catch, keeping screenshot-on-failure and console-error capture.
- Section files are named for what they test: `preferences.e2e.ts`, `sidebar.e2e.ts`,
  `canvas.e2e.ts`, `help.e2e.ts`, `projects.e2e.ts` (workflow picker/tabs/project dialog),
  `runs.e2e.ts` (run/retry/output), `approval.e2e.ts`, `ports.e2e.ts`, `inspector.e2e.ts`,
  `hotkeys.e2e.ts`, `workspace.e2e.ts` (header/catalogs/titlebar/empty state).
- No behavioral changes to the app itself. Pure refactor. Screenshots and log lines stay.

## Task List

### Phase 1: Foundation
- [ ] Task 1: Create `e2e/utils.ts` with the full helper set (existing smoke helpers +
      `byTestId`/`byRole`/`findByText` selector utils) as a factory `createSmokeEnv(win, screenshot, errors)`.
- [ ] Task 2: Rewrite `src/main/smoke.ts` to delegate to section modules; keep seedSmoke
      and runSmoke glue identical. Verify `npm run smoke` passes with everything still in
      one module (empty section files may not be added yet).

### Checkpoint: Foundation
- [ ] `npm run smoke` passes with the harness restructured.

### Phase 2: Section files (one per section, pure move)
- [ ] Task 3: `workspace.e2e.ts` — initial load, catalog IPC, header running-workflows
      popover, brand icon, empty workspace state, global titlebar checks.
- [ ] Task 4: `help.e2e.ts` — help dialog sections + search.
- [ ] Task 5: `projects.e2e.ts` — new project dialog, workflow picker, tab strip
      reorder/drag, save-before-switch, library edits.
- [ ] Task 6: `canvas.e2e.ts` — library nodes/edge paths, loop rounds, node appearance,
      drag-insert, splitters/resizing, sidebar toggle, tooltips, prompt-settings layers.
- [ ] Task 7: `runs.e2e.ts` — run dialog, background run, retry, inspector live output,
      ports (or keep ports separate), agent/skill run through IPC, skill export/import.
- [ ] Task 8: `inspector.e2e.ts` — node inspector tabs (appearance/execution/provider),
      node settings header, port input/output tabs.
- [ ] Task 9: `approval.e2e.ts` — approval dialog flow (postpone, review, reject, edits).
- [ ] Task 10: `preferences.e2e.ts` — general/appearance/support pages, General update
      controls, providers provider management (disable/remove/add/reorder/demote),
      CLI skills opt-in, provider-in-node-choices check.
- [ ] Task 11: `sidebar.e2e.ts` — sidebar resize/toggle/hotkey-adjacent checks, plus
      `hotkeys.e2e.ts` — global hotkeys (Meta+, / Meta+b / Meta+1..3) and keyboard shortcuts.

### Checkpoint: Sections split
- [ ] `npm run smoke` passes; log lines and screenshots unchanged in shape.

### Phase 3: Polish
- [ ] Task 12: Delete now-unused helper bodies from `smoke.ts`; keep `seedSmoke` exactly.
- [ ] Task 13: `npm run typecheck` + focused unit tests + final `npm run smoke`.

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Smoke failure is pre-existing, not caused by refactor | Med | Reproduce failures on base commit before/within the work |
| Misplaced section check breaks cwd/state (e.g. tab reorder mutates shared state) | High | Move sections in the exact original order, never reorder |
| Utilities duplicated or over-built | Low | Extract exactly the functions already used in smoke.ts |
| Console error capture `step` variable drifts | Med | Keep single `step` in the shared env; pass through factory |

## Open Questions
- Exact section boundaries (e.g. is ports part of runs or its own file) — decide during
  Task 7; preference for one file per visible app section.
