# Agent guide for Orc

This file is the starting point for any agent working in this repository. Read it before editing. Also read the files around the code you will change; the README is a broad product reference and can lag the implementation.

## What this project is

Orc is a local-first Electron desktop app that runs visual workflows made of AI agent nodes, scripts, deterministic checks, approvals, loops, and control-flow nodes. Workflows are saved JSON documents; runs are immutable snapshots with their outputs and events saved locally. Agent CLIs (Claude Code, Codex, Pi, Hermes, OpenCode, ACP agents, custom CLIs) run as subprocesses in the user's project folder.

- **Stack:** TypeScript, React 19, Vite, Tailwind CSS v4, Electron, `@xyflow/react` for the canvas, `@base-ui/react` via the local shadcn-style wrappers, zod for validation, and `node:test` via `tsx`.
- **No database and no backend service.** Durable state lives in local JSON/JSONL and Markdown files; run events are also capped in memory for the live UI.
- **Local first:** do not add telemetry, hosted services, or data-sharing dependencies.

## First steps for a new agent

1. Run `git status --short` before changing anything. The worktree may contain in-progress work from the user or another agent. Preserve it; never reset, checkout, or revert unrelated files.
2. Locate the feature's owner module and its existing pure helpers before writing new code. Search for existing components, hooks, and utilities that already solve part of the problem.
3. Make the change where the responsibility belongs:
   - no UI or Electron imports in `src/core/`;
   - Electron/OS integration and IPC in `src/main/` and the preload bridge;
   - React UI and UI-specific pure logic in `src/renderer/`;
   - headless CLI behavior in `src/cli.ts` or core modules it calls.
4. Add the required tests as you go (see **Testing** below). Read the existing tests for that area and extend the nearest appropriate file before adding a new one.
5. Update user-facing docs when behavior, configuration, workflows, or limits change: the in-app guide is `src/renderer/help.md`; broader product docs are in `README.md` and `docs/`.
6. Run the checks listed under **Commands** and report the actual results. Do not claim a check passed unless you ran it after the final edit.
7. Do not commit unless the user asks. Leave generated files and ignored output alone.

## Source map

- `src/core/` — domain logic, no React/Electron imports:
  - `schema.ts` — zod schemas and TypeScript types for workflows, nodes, `RunRecord`, `RunEvent`, provider definitions and ACP updates.
  - `graph.ts` — workflow validation, ordering, templates; `engine.ts` — sequential scheduler and node executors; `process.ts` — subprocess launch, timeout, and process-tree kill.
  - `adapters.ts` / `acp.ts` — provider CLI invocation, stdout stream parsing, normalized ACP updates.
  - `store.ts` — local JSON/JSONL persistence, run records and event tails.
  - `data/` — catalogs and built-in prompt/workflow/skill definitions (JSON and Markdown). Schema tests check their shape.
  - `retry*.ts`, `quality-gate.ts`, `skills.ts`, `webhook.ts`, `schedule.ts`, `workspace.ts`, etc. — feature rules kept independent of UI.
- `src/main/main.ts` — Electron main process, validated IPC handlers, window and lifecycle wiring; `preload.cjs` is the sandboxed bridge.
- `src/renderer/api.ts` — the typed `window.orc` contract. Add new IPC methods here, in `preload.cjs`, and in `main.ts` together.
- `src/renderer/App.tsx` — app shell and top-level composition. `components/WorkflowView.tsx` composes the canvas and activity panel. `components/CanvasWorkspace.tsx` / `CanvasFlow.tsx` own the canvas and React Flow surface.
- `src/renderer/hooks/` — feature controllers (`useWorkflowDocument`, `useRunMonitor`, `useRunCommands`, `useWorkspacePanels`, etc.). Keep derived/domain logic in pure utility modules and test those directly.
- `src/renderer/components/` — React UI. `components/ui/` contains the shared shadcn-style primitives; screens should compose them instead of building replacement primitives. `components/activity/` contains the bottom-panel views.
- `src/renderer/utils/` — pure renderer logic; this is the preferred home for testable browser-free helpers.
- `src/renderer/eventLog.ts` — module-level store for the events of the focused run and for the incremental Live projection. It uses `useSyncExternalStore`; keep its snapshots stable when nothing changed.
- `src/renderer/live.ts` — provider-stream normalizer and `LiveBuilder`; `src/renderer/eventLog.ts` feeds it before the raw event cap is applied.
- `src/renderer/styles.css` — design tokens and desktop layout; `run-states.css` and component-local CSS hold feature styling.
- `src/cli.ts` — headless workflow runner.
- `tests/` — unit and source-wiring tests. `tests/fixtures/` holds shared fixtures; `fake-cli.mjs` is the deterministic provider stand-in.
- `e2e/` — browser/Electron smoke scenarios and helpers; `src/main/smoke.ts` is the orchestrator. Adding a new file is not enough: export it through `e2e/index.ts` and call it from `runSmoke` in `src/main/smoke.ts`.
- `src/core/data/` — catalogs; `README.md`, `docs/`, `src/renderer/help.md` — docs; `tasks/` — active planning/review documents (ignored by git, not published).

## Core data concepts

- **Workflow:** editable JSON document containing nodes, edges, settings and snapshot-wide defaults. A run uses an immutable snapshot; never update the run's snapshot to reflect later edits.
- **Run record (`RunRecord`):** status, timestamps, snapshot, and `nodes: Record<id, NodeRun>`. Node records hold final inputs/outputs, usage, errors, retry/loop history and optional waiting state. Final results are read from this record, not reconstructed from streaming events.
- **Run events (`RunEvent`):** append-only JSONL records with `runId`, monotonic `seq`, timestamp and one of `run`, `node`, `loop`, `stdout`, `stderr`, `text` or `acp`. `src/core/engine.ts` emits them; `src/core/store.ts` appends them. The newest 5,000 are loaded for the UI, and raw logs show those records without filtering. The renderer's `MAX_EVENTS` and the store's `MAX_EVENTS` must remain in sync.
- **Provider output:** CLI adapters emit raw stdout and sometimes parsed `text`; ACP emits normalized `acp` updates. `LiveBuilder` folds those into chat/thinking/tool/log groups. Raw mode displays stored records verbatim and must stay unfiltered.
- **Persistence:** no SQLite/DB. Run records, event files and artifacts are separate. Reads and writes go through `src/core/store.ts`; avoid introducing direct filesystem access from the renderer. IPC input is zod-validated in the main process.
- **Local UI state:** no Redux/Zustand. State is held in hooks; `useSyncExternalStore` is used for the event-log store. Keep stream data out of the canvas's React tree except through the focused activity views.

## Change recipes

- **New IPC action:** add a typed method to `OrcApi` in `src/renderer/api.ts`, expose it in `src/main/preload.cjs`, and add a zod-validated handler in `src/main/main.ts`. Keep the request/response shape in shared core types where it is used on both sides.
- **New node type or config field:** update the schema (`src/core/schema.ts`), default/catalog entries in `src/core/data/` or templates, validation/order logic (`graph.ts`), and the matching engine executor (`engine.ts`). Add the UI fields/rendering through the existing node editor/fields and canvas node model, then cover both halves with catalog/engine and smoke tests. Existing saved workflows must keep loading (defaults and migrations belong in the schema/normalization path).
- **New provider behavior:** provider definitions are data (`src/core/data/providers.json`) plus invocation/parse logic in `src/core/adapters.ts` (and ACP paths in `acp.ts`). Add parser fixtures for the real stream shape. If it changes Live output, update `src/renderer/live.ts` and its provider tests; if it adds a new event variant, update both raw/Live consumers.
- **New run-event type:** add it to `EventBody`/`RunEvent` in `src/core/schema.ts`, emit it from the relevant engine/executor path, and decide how Live or Output should represent it. Raw must continue showing every stored record without a UI allow-list. Watch the shared 5,000-event cap and `LiveBuilder` grouping when adding a source.
- **New renderer feature:** put derived rules in `src/renderer/utils/` (unit-tested), keep orchestration in an existing/new hook, and compose existing `components/ui` primitives in the view. Use `useWorkflowDocument`/`useRunMonitor`/`useRunCommands` for document and run lifecycle rather than creating parallel shadows of their state.
- **New prompt/workflow/skill defaults:** edit the source in `src/core/data/`, run the catalog schema/prompt tests, and keep provider invocation independent of prompt content. Prompt behavior changes may also need the optional provider-backed smoke checks.

## UI conventions and gotchas

- Read the code before trusting the README: the UI wrappers currently use **Base UI**, not Radix. For primitive state/presence use the attributes the wrapper actually renders (for example `data-open`, `data-panel-open`), not Radix-era `data-state`. Check `src/renderer/components/ui/` and the nearby tests.
- Use the existing primitives and `Icon` registry (lucide-backed names) rather than importing icon libraries directly. Follow existing compact sizing, `Button` variants and CSS token names; avoid hard-coded colors.
- The canvas is `@xyflow/react`; load `workflow-model.ts` and its tests before changing node/wire conversion. Never mutate a saved workflow while a run snapshot is in use.
- The activity panel's three transcript views have deliberately different jobs; do not merge them back together:
  - **Output** is a run digest built from `RunRecord` (`utils/output-summary.ts`). It does not read provider stream events. Only begun/finished nodes get cards; errors are always visible.
  - **Live** is the normalized provider/agent stream from the incremental `LiveBuilder` (`live.ts` + `eventLog.ts`). Its history is built before raw events are capped. It groups chat/thinking/tools/logs and exposes active keys until finalisation.
  - **Raw event log** is the unfiltered JSONL of every retained record, entered explicitly from Output. It is not a formatted/filtered output mode.
- All three transcript views share `components/activity/TranscriptViewport.tsx`. Follow state is per run + view in `useTailFollowState`. Pausing is user-origin: wheel/touch/key/scrollbar gestures pause; programmatic writes and layout changes do not. A paused view shows **Jump to latest** when there is content below, including records newer than the bounded window's rendered slice. When paused, preserve the reader's visible anchor; do not roll a window past it.
- The transcript windows are anchor-centred and render real heights. Do not reintroduce fixed line-height spacer virtualization. Live is bounded by groups and tool-call entries; Raw still exposes every retained record by scrolling the window.
- Windowed views must keep the previously working invariants: Output errors unclamped, raw copy/save uses the full retained JSONL, stale/superseded runs must not overwrite the focused run's event log, and timers/observers/listeners must be cleaned up.
- For overlays/dialogs use the existing `Modal`/UI primitives and their focus management. Do not assume a DOM `.click()` in a smoke test is a user-accessible click: it can click through a modal. Use real focus/input where the overlay flow matters.

## Testing

Every feature or behavior change ships with a test; untested changes are not done.

- **Pure/core/non-UI code:** add or extend a `node:test` unit test importing the module directly. Keep domain rules out of components/hooks; extract them into a pure module (for example under `src/renderer/utils/`) and test that.
- **UI features** (hotkeys, controls, panels, dialogs, layout): add a real smoke assertion under `e2e/` and register it in `e2e/index.ts` + `src/main/smoke.ts`. Source-regex assertions are a fallback only where behavior cannot be exercised outside the app; prefer behavior tests and pure extracted logic.
- **Unit tests:** use `node:test` and `node:assert/strict`. Focused invocation: `node --import tsx --test tests/<file>.test.ts`. `npm test` runs all `tests/*.test.ts` through `scripts/run-tests.mjs`.
- **Smoke harness:** `npm run smoke` builds the renderer and launches Electron hidden for a full deterministic sweep. `npm run smoke:headed` shows the window. It uses seeded temporary data and real IPC/DOM assertions; failures save screenshots. It needs no provider credentials.
- **Smoke gotcha:** if the environment has `ELECTRON_RUN_AS_NODE=1` (common in some harness shells), Electron starts in Node mode and the smoke suite fails before the UI. Run `env -u ELECTRON_RUN_AS_NODE npm run smoke`. Do not dismiss a smoke failure as an environment problem without reproducing and checking that.
- **Smoke test helpers** live in `e2e/utils.ts`. `wait(condition,label)` polls; `check` asserts; `js` runs async browser-side JS; `snap` writes a screenshot. The existing `click`/`press` helpers call DOM `.click()` and can bypass overlays; for modal flows, use the same closing/confirmation steps a user would. Wait for scroll/animation settlement before comparing positions. For wheel input, send coordinates through the clipped scroll viewport (not the full content element); Electron reverses the sign between `sendInputEvent` wheel delta and the DOM `WheelEvent.deltaY`. Cover grouped rows and distinct anchors, not one giant text container.
- **Failure screenshots / output:** `npm run smoke` writes screenshots beside its temporary smoke image. When a scenario fails, inspect the saved snapshot; do not weaken assertions to make it pass. Fix the actual behaviour or the test's user-flow setup.
- Use `npm run typecheck` (both main and renderer configs) after changes. `npm run check` runs typecheck + full unit suite + production renderer build. UI changes also require the smoke suite.
- `npm run smoke:workflows` / `npm run smoke:nodes` are optional, paid, provider-backed prompt/workflow evaluations configured through `.env`; they are not part of `npm test` or normal UI work. `npm run readiness:quick` is the offline release sanity tier.
- No linter or formatter is configured. Match surrounding TypeScript/style and keep strict (`noUnusedLocals`, `verbatimModuleSyntax`, etc.) clean.

## Commands summary

```sh
npm install
npm run dev                  # Vite + Electron with HMR
npm run typecheck            # both tsconfigs
npm test                     # all unit/source-wiring tests
npm run check                # typecheck + tests + production renderer build
npm run build                # renderer production build
env -u ELECTRON_RUN_AS_NODE npm run smoke
```

Before finishing, run the focused test(s) for the changed area, `npm run typecheck`, and — after the last edit — the relevant full checks. For UI changes, include the smoke run and report its actual result.

## Working agreements for handoffs

- Read `tasks/` before starting if you see an active plan/review there; those are the user's current context even though they are not published. Do not treat a stale plan as more authoritative than the current code, and do not overwrite a plan/review file unless asked.
- Use clear, small changes. Keep unrelated refactors out of a bug fix. Preserve comments that explain non-obvious invariants and update them when the invariant changes.
- If you find unrelated failing tests, identify whether they are pre-existing/environmental before attributing them to your change. Report unresolved failures and exact commands/results rather than hiding them.
- Final handoff should state: what changed, key files, tests/checks run with actual results, any deferred gaps, and the final `git status --short` if the user asked for a clean handoff.
- **Current handoff (2026-12-21):** the Output/Live/Raw review fixes are implemented in the working tree. The design is `tasks/workflow-canvas-output-live-plan.md`; the final fixes and two review rounds are in `tasks/workflow-canvas-output-live-review*.md` and `tasks/workflow-canvas-output-live-handoff*.md`. Focused checks, the full suite and the Electron smoke suite (including `e2e/transcripts.e2e.ts`) passed after the final edit. If the tree is dirty, preserve these changes; if they have already been committed, use the code itself as the source of truth.
