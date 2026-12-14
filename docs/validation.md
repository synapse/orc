# Workspace validation

Validated on 2026-11-17.

- `npm test`: 98 tests passed, including independent repeated templates, project persistence and isolation, skill prompt integrity, literal GitHub Actions expressions in prompts, safe project removal, workflow-scoped node edits and ID renaming, theme normalization/system resolution, and Codex/Claude configuration incompatibilities (including inherited providers and provider-level flags).
- `npm run typecheck`: passed.
- `npm run smoke`: production build and Electron smoke passed through the actual preload, IPC, persistence, and execution layers.
- Electron checks cover named folder projects, separate sidebar destinations, repeated workflow instances with independent inputs, parallel runs across projects, background running badges, monitor reattachment, notifications, modal Save/Cancel and focus restoration, and keyboard panel resizing.
- Header checks cover the global active-run count, empty state, Escape and focus restoration, cross-project navigation into a running workflow, live-monitor attachment, completion updates, and popover bounds at all four viewport widths. Unit checks retain distinct simultaneous runs of the same workflow. The generated titlebar icon loads, and native PNG/ICO/ICNS formats were inspected.
- Inspector checks cover single-click opening, workflow-only title/description/ID/prompt/model/thinking edits, duplicate-ID rejection, persisted changes, and unchanged library defaults and other instances. Provider names are checked for identical horizontal alignment. Project removal covers cancel, confirmation, persistence, and selecting a remaining project.
- Preferences checks cover the default General tab, keyboard switching, hidden panels, provider draft preservation, Light/Dark/Auto selection, immediate persistence, explicit override, live system theme changes, and reopening with the selected appearance. Screenshots were inspected in both appearances.
- `npm run build:app`: passed on macOS arm64. The standalone app includes compiled main/core JavaScript, renderer assets, icons, Electron, and zod. Its ad-hoc code signature verifies and its bundled icon matches the generated source. Launched the packaged executable from `/tmp` with isolated smoke data; the complete smoke suite passed through its bundled preload, IPC, persistence, workflow execution, preferences, and responsive UI.
- Responsive checks passed at 1440, 1024, 768, and 320 pixels with no document overflow, including both Preferences panels.
- React Flow measurement changes are deferred to the next animation frame to avoid writing state during ResizeObserver delivery. Graph views are also keyed by workflow ID so observers are recreated on switches. The final smoke run completed without renderer errors.
- External model providers were not invoked. Workflow execution was verified with local commands, including success, failure, and concurrent background work.

The production build retains warnings about the application chunk size (~694 kB before gzip) and the upstream react-compiler-runtime directive. Packaging also warns that the optional `.icon` format is absent; `.icns` packaging succeeds. These warnings do not block the build.

Screenshots: [Projects](screenshots/projects.png), [Workspace](screenshots/final.png), [Node inspector](screenshots/inspector.png), [Providers](screenshots/providers.png), [Dark preferences](screenshots/preferences-dark.png), [Light preferences](screenshots/preferences-light.png), [Dark workspace](screenshots/workspace-dark.png).

Provider compatibility regression: reproduced the saved Devil verification configuration carrying Claude `--allowedTools` and `acceptEdits` into Codex. Failing tests established the missing validation. The fix reports both issues before execution, preserves valid Codex `--add-dir` arguments, and leaves Claude/custom configurations intact. The shared Repair for Codex control in node settings and provider preferences removes Claude tool-list flags and their values, preserves other arguments, and applies an explicitly selected Codex sandbox. Two regressions cover conversion, variadic/equal-sign flags, argument terminators, and source immutability. Electron smoke verifies the inline error on provider switch, preflight rejection, repair, the selected sandbox, and successful revalidation. Previous run snapshots are preserved; no paid provider calls were made. Canvas descriptions now replace generic footer labels, and the inspector edits footer is removed; both are checked in Electron smoke.

Retry validation: twelve engine regressions cover reuse after store reload, unchanged upstream execution counts, current failed-node settings and inherited provider, downstream continuation, source immutability and repeated failures, review branches, loop feedback/budgets, legacy non-loop runs, cancelled nodes, original run answers, and rejection of graph/folder/identity changes, missing outputs, or unavailable answers. Electron smoke exercises both canvas and activity Retry buttons, failed retry history, correction through the node inspector, persisted context, unchanged upstream PIDs, reuse labels, success notifications, and narrow activity controls. The standalone app was rebuilt with Retry included.

Retry snapshot regression: reproduced the exact legacy Devil verification / PR comments Codex errors. Retry now takes current configuration for the remaining execution, validates only steps that may execute (including loop rewinds), and retains completed outputs and original task/inputs. Tests prove stale cached provider settings do not block retry, repaired downstream settings are applied, current downstream failures are rejected before process launch, and earlier loop targets remain validated. Electron smoke also repairs a downstream command before retry and checks successful continuation without changing the source snapshot.

Selected-node Output tab: Electron smoke covers keyboard switching, the empty state for a workflow without runs, persisted output from a previous failed run, copying, skipped-node state, the successful retried run, and a 320px sidebar. Existing library modal forms retain their Configuration and Appearance tabs.

Nodes and skills: tests cover ordered, unique skill attachments, literal instruction composition, Start pass-through (no agent call; skills are reference-only there), reference-only Script/End attachments, missing active definitions, current library resolution, immutable run snapshots, retry provenance, portable node/skill sharing with conflict remapping, and headless execution. A mutation that inverted agent-node detection made the targeted tests fail as expected. Source and packaged Electron smoke passed with the separate Skills library/editor, drag/drop attachment, duplicate prevention, attachment ordering/removal, and runtime resolution of edited library skills. The attachment screenshot was visually inspected.

Editable catalogs: 9 nodes, 26 skills, and 6 workflows load from `src/core/data/nodes.json`, `skills.json`, and `workflows.json`. Generated JSON Schema for all four catalogs (providers included) lives in `src/core/data/schema/*.schema.json`; regenerate from the runtime zod schemas with `node scripts/generate-catalog-schemas.ts`, drift-guarded by `tests/catalog-schemas.test.ts`; `.vscode/settings.json` maps each catalog file to its schema so editors validate and complete entries in place. Tests cover template inheritance, explicit workflow overrides, graph definitions, invalid catalog entries, and persistence of intentional overrides only. Startup IPC supplies the main-process catalogs to the renderer. The packaged data files were compared with source and loaded through the staged compiled modules. The complete packaged smoke suite passed from `/tmp` using isolated user data and confirmed catalog loading through IPC.

Markdown skills: built-in metadata references 26 individual `src/core/data/skills/<skill-name>.md` files, preserving source hashes for the 25 plugin skills. Custom skills and built-in overrides persist text in separate Markdown files and metadata in JSON. Tests cover external Markdown edits, invalid catalog paths/empty files, plain Markdown imports, and exact instruction/metadata export-import round-trips. The full source and rebuilt standalone Electron smoke suites passed with Markdown dialog filters/default filenames, actual file writes/reads through preload and IPC, literal plain-file import, and cancellation. The renderer now receives resolved skills/workflow templates from startup IPC instead of bundling their instruction text.

Markdown packaging: `npm run build:app` passed; all 25 staged Markdown files match source byte-for-byte. The standalone app loaded them from its packaged resources and passed Markdown export/import and cancellation checks.

Plan & build task iteration: the template now reviews/fixes the full plan, initializes `tasks/workflow-tasks.md` once, implements one task, reviews/fixes it, records acceptance, and branches on completion. Four regressions cover graph/prompt structure, two tasks with a fixer round, completion exactly at the outer loop budget, failure when tasks remain after exhaustion, stale fix-feedback isolation, and the importable copy of the supplied workflow. Earlier Review nodes stop budget discovery at later review gates, and outer rewinds clear downstream feedback while preserving historical inputs and global round budgets. The full 91-test suite, typecheck, production build, and source Electron smoke passed. Execution tests used deterministic local fake CLIs; no paid provider calls were made. Existing user edits to the node catalog were preserved.

The standalone app was rebuilt with the updated Plan & build template and loop fixes; its full Electron smoke suite passed. The initial workflow layout was visually inspected with all 11 nodes and 13 connections visible.

Automatic CLI skills and connection paths: 98 tests pass. Adapter regressions verify default-off CLI controls, explicit provider opt-in, independence from Claude hooks, unchanged Custom CLI arguments, and retention of Orc-attached instruction prompts. Installed `claude --help` (2.1.96) and `pi --help` (0.80.10) document the skill flags. The official Codex configuration schema and installed Codex 0.137.0 support `skills.include_instructions=false` and `skills.bundled.enabled=false`. Two local `codex debug prompt-input` runs confirmed the default prompt contains the automatic skill section/catalog, the disabled prompt omits both, and the explicit task text remains; these rendered prompts were not sent to a model.

Connection tests verify orthogonal legs, rounded corners, finite coordinates, loop label placement above node bounds, moved/reversed endpoints, and separation of downward branches from overhead return loops. Source Electron smoke passed for arrowheads, rounded loop paths, zoom-independent strokes, the default-off CLI skill preference, preference tab switching, and responsive layouts. Typecheck and standalone packaging passed. Build warnings remain the existing chunk-size/directive and optional icon-format warnings.

The rebuilt standalone app passed the full smoke suite with CLI skill controls, rounded connection paths, arrowheads, and responsive preference panels. The final packaged workflow screenshot was visually inspected after separating downward branches from return-loop lanes.

Provider JSON catalog: 102 tests pass, including edited invocation templates, adding a new provider, duplicate/invalid definition rejection, legacy saved-setting inheritance, intentional override persistence, exact CLI flag ordering with optional settings, and stdin fallback. Typecheck and standalone packaging pass; staged `providers.json` matches source and the compiled modules load all four providers. The full packaged Electron smoke passed, including startup, provider preferences, skill opt-in, workflow execution, and responsive layouts. No model calls were made. The initial sandboxed packaging attempt could not access GitHub metadata and the sandboxed GUI launch aborted; both succeeded when retried with the required network/GUI access. Existing build warnings are unchanged.

Provider permissions: 103 tests pass, including JSON edits, malformed permission lists, explicit empty lists, legacy fallback, and saved overrides. Typecheck and standalone packaging passed. The packaged smoke explicitly checks both the provider-default and node permission dropdowns against their provider catalog values, and the complete existing smoke suite passed.

Provider management: 106 tests pass. Regressions cover disabled-provider resolution/preflight, rejection before any process starts, inherited defaults, re-enabling, disabled custom entries, legacy saved configurations, persistent built-in removal across store restarts, removing all providers, and restoration. Typecheck and standalone build passed. The packaged Electron smoke passed the full existing suite plus disable/re-enable, skipped detection, filtered node choices, removal cancellation, valid selection after removal, persisted removal, empty state, and restoration through UI and IPC. Existing build warnings are unchanged; no model calls were made.

Provider button sizing: the provider panel overrides zero-basis row button sizing with content-sized buttons, 80px minimum width, 36px minimum height, and wrapping actions. Typecheck, standalone packaging, and the full packaged smoke passed. New runtime assertions verify all provider row buttons keep their dimensions without clipped text or pane overflow at 1440, 1024, 768, and 320 pixels. The 320px action screenshot was visually inspected.

Approval window: 155 tests pass. The waiting bar owns `.approval-waiting`; its previous shared `.node-approval` class also matched the Approval node root (React Flow adds `node-<type>`), turning the whole card into a flex row. Smoke now asserts the node root stays block-level and the waiting bar sits inside the card bounds. New engine checks cover the waiting state's message and payload, approve passing an edited payload (including a deliberately emptied field), the unchanged input when no edit is sent, reject keeping the note while passing the default payload, and a reject loop receiving the note as feedback. Typecheck and production build pass. Source Electron smoke covers automatic opening, full scrolling text, the node card's compact waiting state, postponing with **Decide later**, reopening through **Review approval**, edited payload persistence and downstream delivery, the reject note, reject-exit routing, and the stacked dialog at 320px. The rebuilt standalone app passed the same packaged smoke suite. The first source smoke run hit an unrelated renderer ResizeObserver notice during responsive preferences checks; the rerun and the packaged run completed without renderer errors. Existing build warnings are unchanged and no model calls were made.

## Validation codes

`validate()` (`src/core/graph.ts`) returns `{ code, severity, message, nodeId?, edgeId? }`. The code is the stable
contract — the UI, the CLI and these docs reference it, message wording is not asserted by tests. `severity: 'warning'`
reports a weak spot without blocking a run.

| Code | Meaning |
|---|---|
| V1 | the document is not a valid workflow (zod issue, message carries the path) |
| V2 | duplicate node id |
| V3 | duplicate edge id |
| V4 | an edge points to a missing node |
| V5 | the error exit is used but not enabled on the node |
| V6 | an error exit cannot loop back |
| V7 | the node has no exhausted exit |
| V8 | the exhausted exit cannot loop back |
| V9 | an edge leaving a branching node must use one of its exits |
| V10 | the node has no such exit |
| V11 | a looping exit cannot also lead elsewhere |
| V12 | `onExhausted: exit` needs the exhausted exit connected |
| V13 | a node cannot connect to itself |
| V14 | need exactly one Start node |
| V15 | need at least one End node |
| V16 | unknown workflow default provider |
| V17 | missing skill |
| V18 | Start cannot have incoming edges |
| V19 | End cannot have outgoing edges |
| V20 | the node is a dead end |
| V21 | the error exit is enabled but not connected |
| V22 | the webhook must be an http(s) URL or `$ENV_VAR` |
| V23 | the notify node sends nothing |
| V24 | an exit is not connected |
| V25 | the node needs a prompt |
| V26 | the node needs an executable |
| V27 | the provider cannot carry a session but the node reuses one |
| V28 | a vote node cannot reuse one provider session |
| V29 | the provider settings are rejected |
| V30 | the script node needs a command |
| V31 | the code node needs some code |
| V32 | the condition node needs a pattern |
| V33 | the regular expression is invalid |
| V34 | the sub-workflow node needs a workflow |
| V35 | a sub-workflow cannot run its own workflow |
| V36 | the node is part of a cycle |
| V37 | the node is not reachable from Start |
| V38 | a loop must go back to an earlier node |
| V39 | a loop must pass through a branching node |
| V40 | the For each / Loop node never repeats |
| V41 | Start has no input, so it cannot reference one |
| V42 | a node reference must name an existing node |
| V43 | `{{item}}` / `{{index}}` need a For each upstream |
| V44 | unknown variable reference: `unknown variable {{vars.NAME}}; declare it with {{ask[NAME]:Question}}, {{fileRead[NAME]}}, {{filePath[NAME]}}, or a Variable node` |
| V45 | unknown reference |
| V46 | a wire is labelled with a port its source does not publish |
| V47 | two wires carry the same port into one node |
| V48 | (warning) a published port nothing reads |
| V49 | `{{in.<port>}}` has no wire carrying that port |
| V50 | (warning) a mode directive has no incoming loop, or its name cannot be selected |
| V51 | a quality gate references an unknown node (required node, output source or critique/second-critique/refiner/accessibility/QA node) |
| V52 | a quality-gate artifact or screenshot path is absolute or escapes the project folder |
| V53 | a quality gate references an unknown refinement loop |
| V54 | a quality gate's refinement loop must originate at that gate |

## Design Quality Gate

`quality-gate` is a deterministic, evidence-based validation node — like `redact` or `discover`, no agent runs in it and no tokens are spent. It checks the run's actual evidence instead of trusting an agent's textual claim of success: required nodes are configured to be completed, required artifacts exist and are non-empty, structured outputs (reviews, refinement reports) parse, the second visual critic independently re-verifies the refiner's claimed resolutions, the refinement loop's iteration budget is not exhausted, and — at Standard and Strict — accessibility, QA, screenshots, console errors and the build result are all verified. Gate levels are Basic / Standard / Strict; Strict verifies desktop and mobile screenshots and a real build-and-tests command without fabricating success — a build command that never ran or a missing screenshot is reported NOT VERIFIED (BLOCKED), never passed.

The gate exits only through `approved` and `needs-refinement`. BLOCKED (a required node, artifact or required inspection is missing or unverifiable) and FAILED (iteration exhaustion, a build failure, or console errors) are reported as a failed node with the full report attached — never a silent continuation. `needs-refinement` is wired to a loop edge back to the Design Refiner (`gate → refiner`); the engine rewinds downstream nodes and counts the cycle off the loop edge. A loop-less gate with issues remaining fails the node instead of continuing, so a gate can never silently approve a workflow.

Every gate execution writes its report to `<artifactDir>/<reportName>` (default `design-quality-gate-report.md`) and publishes the full report as the node's output. The report records the status, validation level, refinement iterations, artifact validation (with sizes), gate checks, issue counts (critical/high/medium/low), resolved issues with the changes the refiner made, remaining issues, browser verification (strict), build verification (strict), and the final decision.

WONT_FIX without a reason never satisfies a critical or high-severity requirement. A refiner's claim that an issue is RESOLVED is cross-checked against the second critic's independent issue list; an issue the second critic still lists does not count as resolved. Refinement cycles are counted from the loop edge, not from node executions.

The gate is registered in the Nodes library and in the frontend presets (Premium Website Creation, Website Redesign & Transformation, Visual Polish & Design Review, Frontend Quality Audit, Design System Architect). The frontend-specific rules live in the presets' gate configurations, not in the engine — the same gate config pattern works for other workflow types (code review, documentation, data, release).

## Deterministic non-agent node types

The fifteen deterministic, non-agent steps (`redact`, `validate`, `compare`, `assert`, `discover`, `quality-gate`, plus `http`, `wait`, `file-read`, `file-write`, `git`, `json`, `filter`, `replace` and `variable`) are validated by the same rules and codes above; `quality-gate` adds V51–V54. The validator now also checks their regex-mode patterns (V33) — `Condition` (regex mode), `Redact` rules (regex mode), `Assert` checks (regex mode), `Compare` with `mode: "regex"` (the right side), `Filter` with `match: "regex"`, and `Replace` rules (regex mode) — so a workflow with a broken pattern is rejected before the run, never at the first match. `Redact` and `Discover` have no exits (non-branching); `Validate`, `Compare` and `Assert` branch on `valid`/`invalid`, `match`/`mismatch` and `pass`/`fail` respectively, and connect through the normal V9/V10/V24 exit rules. `quality-gate` branches on `approved` and `needs-refinement`; the `needs-refinement` exit may stay unconnected when the gate has no refinement loop — in that case it fails instead of continuing.
