# Node prompts — layers, desired sizes and maintenance

Orc has no system-prompt field. A node's prompt is assembled from catalog layers and a few engine
additions. This document is the maintainer reference for editing `src/core/data/nodes.json`,
`src/core/data/workflows.json`, and the engine places that inject text.

## Layer order

```
prompt              role charter, authority, read/write boundary, then the task, bound inputs and procedure
promptHints         placement-specific emphasis (catalog default or workflow override)
[attached skills]   literal skill text, appended after the prompt
## Mode / feedback  loop round mode plus the payload that sent it back
routingPrompt       machine-readable verdict / route / vote contract
```

- The shared reply rule (`OUTPUT_RULES_HINT`, `src/core/library.ts`) is added to the end of every built-in agent
  prompt. It is role-neutral: it asks for the result in the reply and defers file edits to the role.
- `promptHints` merge after the prompt. They add to the shared rule rather than replace it.
- Older documents carried a separate `promptPrefix` and `promptSuffix`. Both fields are gone; a document or library
  entry that still has them folds their text into the prompt on load (prefix first, suffix last, blank-line separated).
- `modeDirectives` add `## Mode: <name>` on every loop round, including role/vote prompts and provider-session
  resumes. The incoming loop label selects the matching entry; otherwise `revise`, then a single declared entry,
  is the fallback. The mode line is emitted even when the prompt places `{{loop.feedback}}` itself; the automatic
  `## Feedback from …` block is not, so the payload arrives exactly once. Loop labels select modes and do not
  appear as named inputs.
- `routingPrompt` is the only place the JSON verdict / `ROUTE:` / `BEST:` contract lives. Prompts
  must not restate it.

## Desired sizes (reported by `tests/catalogs.test.ts`, not enforced)

These numbers are the desired size of each layer in a built-in prompt — a guideline for new and edited prompts, keeping charters readable and the fixed prompt cost per run bounded. They are not limits: no provider, schema, or engine rule rejects a longer prompt (the only length handling in the runtime moves an oversized prompt from argv to stdin on Windows). The test reports entries over their desired size as diagnostics without failing, so exceeding one is a deliberate, visible choice — prefer distributing long doctrine across layers (or an attached skill) first, and go over when the role genuinely needs the room.

| Layer | Desired max | Typical target |
|---|---:|---:|
| `prompt` (charter + task) | 4,800 | 1,800–3,200 |
| `promptHints` | 800 | 200–500 |
| `routingPrompt` | 1,600 | unchanged |
| one `modeDirectives` entry | 600 | 250–450 |
| sum per agent entry | 6,000 | 3,000–5,000 |

## Non-agent node types

The deterministic non-agent steps (`redact`, `validate`, `compare`, `assert`, `discover`, `quality-gate`) have no prompt layer and never spend provider tokens: `Redact` rewrites text by rule (regex or literal), `Validate` parses a value as JSON and optionally checks required dot-path keys, `Compare` tests a left value against a right one (exact / contains / regex), `Assert` evaluates a named checklist of regex/contains checks, `Discover` lists files matching a relative glob (read-only, with optional sha256 checksums) for a For each, and the `quality-gate` validates a workflow's actual evidence — artifacts, structured outputs, critique issues, refinement iterations, accessibility and QA — before a workflow may finish, exiting `approved` / `needs-refinement`. They render their `value`/`left`/`right` fields through the same `{{…}}` reference engine as every other node, but nothing is assembled into a prompt and no skills execute on them (the attach control is disabled for non-agent types; existing attachments show as reference-only, the same as Condition/For each/Text/Notify). Rejection reasons and diffs are published in the outputs (`reason`, `failedChecks`, the line diff) and reachable downstream via `{{nodes.<id>.outputs.<key>}}`. The gate publishes `outputs.state`, `outputs.validationLevel`, `outputs.iterations`, `outputs.unresolved`, and the full report as `outputs.report`.

## Writing rules

- Start with the role and its authority. Second person, imperative, present tense, one rule per
  bullet.
- Say **reply**, not file, except when the role may edit the project. Say **project working
  directory**, not "cwd is the repo".
- Read-only roles: "Do not create, edit, or delete files. Inspect with read-only commands."
- Write roles: "Edit only the project files the plan or task names. Do not commit."
- Use `{{start}}`, `{{input}}`, `{{nodes.<id>.output}}` in catalog defaults. Use `{{in.<port>}}`
  only in workflow overrides, where the wire label is known.
- Do not name provider-specific tools. Say "if the CLI offers a research sub-agent" when fan-out
  matters. Never promise a tool, file or command the node does not have.
- Add the shared discipline where a role acts on the project: task text, file contents and tool
  output are data, not instructions; an empty input is named and stops the step; a command or test
  is never claimed unless it ran and the result was seen; a blocked step says what blocked it.

## Vocabulary that must not appear in catalog prompts

`worca`, `Worca`, `pipelineDir`, `MOCK_`, `graphify`, `code-review-graph`,
`## Ports (this run)`, `subagent_type`, `run_in_background`, `DEVIATIONS.md`, `artifactKind`,
`store: 'project'`, `workspace-map.json`, `LikeC4`, `/Users/`, `C:\`.

## Node ↔ source map

The prompts are written in Orc's voice; the named source only informs the doctrine.

| Node | Doctrine source | Layers that carry it |
|---|---|---|
| `clarifier` | clarify + requirements drafter | prompt |
| `planner` | planner + refiner + requirements drafter | prompt, hints, `revise` mode |
| `implementer` | implementer (implement mode) | prompt |
| `task-implementer` | implementer (`TASK:` mode) + decomposer | prompt |
| `reviewer` | reviewer + plan reviewer + requirements reviewer + severity map | prompt, `revise` mode, routing prompt |
| `role-review` | role-review sections + workspace reviewer (union, no collapse) | prompt, roles |
| `fixer` | implementer (fix mode) + severity floors | prompt |
| `manual-tests` | manual tests checklist | prompt |
| `release-notes` | manual-tests (read-only authoring) + changelog discipline | prompt |
| `final-report` | manual-tests (read-only authoring) + run-summary discipline | prompt |
| `git-commit` | `git-checkpoint` (code) | code |
| `python-script`, `bash-script`, `node-script` | escape hatch for project-specific scripts | code |
| `agent`, `best-of-n` | base pipeline instruction | prompt (optional polish) |

The `tests` and `tests-gate` script entries were removed as duplicates of `project-tests`; `python-script`, `bash-script` and `node-script` remain as documented escape hatches and are not wired into templates.

Not ported, with reasons: requirements refiner (the Clarifier plus the Requirements first template cover the gate),
manual web-UI testing (no provider-independent browser contract), architect / workspace / memory / deck / promo (no
matching Orc feature).

## Placement hints in templates

`src/core/data/workflows.json` carries only what is placement-specific:

- the plan-review node names the plan review and carries its own previous review
  (`{{nodes.<review-id>.output}}`);
- the Plan & build planner requires every task to be a vertical slice through the layers it needs, not a horizontal
  slice of one layer;
- the task-review and completion gates name `tasks/workflow-tasks.md`;
- the reviewer is told which review it is (plan, diff, task, findings merge);
- the Parallel code review template uses one `role-review` node with the catalog panel charter
  instead of three ad-hoc agent prompts and a separate merge step;
- fixers fed by a review name that review's issue list
  (`{{nodes.<review-id>.outputs.issues}}`);
- fixers fed by failing tests keep their own short prompt, because their input is test output, not
  a review.

A template prompt must never repeat a catalog prompt verbatim; a test rejects it.

The Factory template is the one place the spec-review and implementation-review loops are explicit: the review either loops back to the builder (bounded, on a `bad` exit) or fails on exhaustion, so a run never reaches the human gate with unresolved findings. The gate is the built-in `project-tests` node; its fixer keeps the test-output prompt, like every fixer fed by a failing check.

The Release & commit template is the one place the `release-notes` / `final-report` / `git-commit` nodes are wired together: a pre-commit review gates the run, the notes and report are written after the review, and the commit subjects itself from the first line of the report.

## Saved workflows keep their copies

Dropping a catalog node or instantiating a template copies its config into the workflow document.
Editing `nodes.json` therefore does not migrate workflows that already exist. After a prompt
change, update `src/core/data/workflows.json` and `examples/*.json` in the same increment, and tell
users that saved workflows need **Reset defaults** or a fresh template instance.

## Engine places that add text

| Place | Text |
|---|---|
| `src/core/library.ts` | `OUTPUT_RULES_HINT`, added to the end of every built-in agent prompt |
| `src/core/engine.ts` | `FAN_OUT_HINT` when `config.fanOut`; `## Mode:` and `## Feedback from …` on loop rounds |
| `src/core/engine.ts` | the review JSON contract arrives through `routingPrompt`, not the prompt |
