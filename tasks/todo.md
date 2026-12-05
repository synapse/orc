# Task List: Split smoke.ts into sectioned e2e tests

## Phase 1: Foundation
- [ ] Task 1: `e2e/utils.ts` — helper factory (existing helpers + byTestId/byRole/findByText)
- [ ] Task 2: Rewrite `src/main/smoke.ts` to delegate; `npm run smoke` passes

## Checkpoint: Foundation
- [ ] `npm run smoke` green

## Phase 2: Section files
- [ ] Task 3: `workspace.e2e.ts` — header/running-workflows/brand/empty state
- [ ] Task 4: `help.e2e.ts` — help dialog + search
- [ ] Task 5: `projects.e2e.ts` — project dialog, workflow picker, tab reorder, save-before-switch
- [ ] Task 6: `canvas.e2e.ts` — library nodes, edges, loop rounds, appearance, drag-insert, splitters
- [ ] Task 7: `runs.e2e.ts` — run/background/retry/output/skill IPC + skill import/export
- [ ] Task 8: `inspector.e2e.ts` — inspector tabs, node settings header, ports
- [ ] Task 9: `approval.e2e.ts` — approval dialog flow
- [ ] Task 10: `preferences.e2e.ts` — general/appearance/support + providers management
- [ ] Task 11: `sidebar.e2e.ts` + `hotkeys.e2e.ts` — sidebar resize/toggle + global hotkeys/keyboard shortcuts

## Checkpoint: Sections split
- [ ] `npm run smoke` green; output unchanged in shape

## Phase 3: Polish
- [ ] Task 12: Delete unused helpers from `smoke.ts`; keep seedSmoke intact
- [ ] Task 13: `npm run typecheck` + unit tests + final `npm run smoke`
