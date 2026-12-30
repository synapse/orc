<div align="center">

<img src="assets/icons/orc-1024.png" width="128" height="128" />

# Orc

**Visual orchestrator for CLI agents**

Draw a graph of agent (Claude Code, Codex, Pi, OMP, Hermes, OpenCode, or any CLI) and script nodes, run it locally, and inspect every step.

![GitHub stars](https://img.shields.io/github/stars/synapse/orc?style=flat-square&color=yellow)
![GitHub issues](https://img.shields.io/github/issues/synapse/orc?style=flat-square&color=red)
![GitHub pull requests](https://img.shields.io/github/issues-pr/synapse/orc?style=flat-square&color=green)
</div>

## Introduction

Orc turns multi-step agent work into a visual, inspectable workflow. You draw a graph of agent nodes (Claude Code, Codex, Pi, OMP, Hermes, OpenCode, or any CLI), script nodes, control-flow nodes, and deterministic checks — then run it in your own project folder and watch every step, token, and artifact land where you expect.

It is built for developers who already work with CLI coding agents and want one place to compose, run, retry, and audit agent pipelines instead of chaining one-shot CLI calls by hand.

- **Local-first**: workflows run locally against your filesystem; agent CLIs are spawned as subprocesses with no sandboxing by Orc (you choose permission modes per node).
- **Inspectable**: every node's prompt, input, output, errors, and token usage is saved with the run; artifacts are written as Markdown next to the run record.
- **Portable**: workflows, skills, and nodes are plain JSON/Markdown — exportable, importable, and runnable headless.
- **No invented infrastructure**: Orc orchestrates the CLIs you already have; it does not host them, manage accounts, or send your data anywhere.

## Table of Contents

- [Introduction](#introduction)
- [Screenshots](#screenshots)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Project workspace](#project-workspace)
- [Approval nodes](#approval-nodes)
- [Execution controls and performance](#execution-controls-and-performance)
- [Release readiness](#release-readiness)
- [Run artifacts](#run-artifacts)
- [Retrying a failed node](#retrying-a-failed-node)
- [Automations](#automations)
- [Companion app (phone)](#companion-app-phone)
- [Workflow library](#workflow-library)
- [Drafting an agent](#drafting-an-agent)
- [Nodes and skills](#nodes-and-skills)
- [Editing built-in catalogs](#editing-built-in-catalogs)
- [Community plugins](#community-plugins)
- [Script and code outputs](#script-and-code-outputs)
- [Prompt layers, hints and fan-out](#prompt-layers-hints-and-fan-out)
- [Data passing](#data-passing)
- [Preferences](#preferences)
- [Providers](#providers)
- [Review node](#review-node)
- [Design Quality Gate](#design-quality-gate)
- [Loop node](#loop-node)
- [Loop rounds and the exhausted exit](#loop-rounds-and-the-exhausted-exit)
- [Role review](#role-review)
- [Mode directives](#mode-directives)
- [Session reuse across loop rounds](#session-reuse-across-loop-rounds)
- [CLI contracts](#cli-contracts-verified-on-installed-versions)
- [Safety model](#safety-model)
- [Development](#development)
- [Testing](#testing)
- [Contributing](#contributing)
- [Support and community](#support-and-community)
- [Sponsorship](#sponsorship)
- [License](#license)
- [Acknowledgements](#acknowledgements)
- [Deliberately not built yet](#deliberately-not-built-yet)

## Screenshots

Screenshots are not included yet. Place PNG files under `docs/images/screenshots/` with the expected filenames and this section will render them:

| Expected file | What it shows |
|---|---|
| `docs/images/screenshots/main-interface.png` | Main canvas: nodes connected, sidebar library, activity panel, node inspector |
| `docs/images/screenshots/workflow-editor.png` | Workflow settings / node configuration inspector |
| `docs/images/screenshots/agent-execution.png` | Live run: activity panel with per-node status and outputs |
| `docs/images/screenshots/approval-dialog.png` | Approval node dialog with answer form |

Once the images exist, replace this table with four `![caption](docs/images/screenshots/<file>)` embeds and delete the placeholder table. See `docs/images/screenshots/README.md` for the replacement steps.

## Getting started

```sh
npm install
npm run dev            # Vite + Electron with HMR
npm start              # production build + Electron
npm run build:app      # standalone app for this computer’s OS and architecture
npm run desktop:bundle # macOS arm64 and Windows x64 distribution bundles
npm run release       # choose a version, build, and publish a GitHub release
npm test               # engine tests (node:test, fake CLI; ORC_MOCK scripts replies per node)
npm run typecheck      # Electron/Node (nodenext) and renderer (bundler) configs
npm run check          # typecheck + tests + production renderer build
npm run smoke          # runs the app in the background (no window), drives it end to end, exits
npm run smoke:headed   # same sweep with the window visible
npm run smoke:ios      # macOS only: builds the Expo app for an iOS simulator and runs the tandem smoke
npm run smoke:android  # builds the Expo APK for an Android emulator/device and runs the tandem smoke
npm run mobile:typecheck # typecheck the Expo companion app in mobile/
npm run mobile:test    # run the companion app's pure-logic tests in mobile/
npm run readiness:quick    # offline checks during development
npm run readiness:standard -- --dry-run  # preview the sample without calling AI
npm run readiness:standard # paid sample with cached successes
npm run readiness:full     # paid release evaluation, up to 135 workflow runs
npm run smoke:list     # list every workflow/node smoke scenario and the --only syntax (no .env needed)
npm run smoke:workflows # run every workflow through a real agent provider (.env); writes evaluation reports
npm run smoke:nodes    # run per-node prompt-test fixtures through a real provider (.env); writes evaluation reports
node src/cli.ts examples/plan-implement.json   # headless run, no GUI (Ctrl+C cancels)
```

Requires Node ≥ 24 for development and packaging. Development runs TypeScript natively; standalone builds compile the main process and bundle the renderer.

`npm run build:app` writes the standalone app to `release/Orc-<platform>-<arch>/`. On Apple Silicon macOS, open `release/Orc-darwin-arm64/Orc.app` (or move it to Applications). It includes Electron and its runtime dependencies, so end users do not need Node or this checkout. Agent CLIs such as Claude Code, Codex, and Pi must still be installed and authenticated. The first packaging run downloads the matching Electron runtime; subsequent builds use its cache. macOS builds are signed locally with an ad-hoc signature; distribution signing and notarization are separate release steps.

For costs, targeted runs and interpreting results, see [Release readiness](#release-readiness).

## Project structure

See [Desktop releases and updates](docs/DESKTOP.md) for release previews,
publishing requirements, installation, and automatic update downloads.

- `src/core/` — engine, no UI deps: `schema.ts` (zod workflow format), `graph.ts` (validation, templates),
  `engine.ts` (sequential scheduler + executors), `process.ts` (spawn / timeout / process-tree kill),
  `adapters.ts` (per-CLI invocation + output parsing), `store.ts` (JSON-file persistence).
- `src/main/` — Electron main (validated IPC) + sandboxed preload. `src/renderer/` — React Flow UI.
- `src/cli.ts` — headless runner.

The renderer uses React 19, React Flow, Tailwind CSS v4, and shadcn/ui (New York, Neutral base
color). `src/renderer/styles.css` holds the design tokens plus the desktop layout and React Flow
overrides; screens compose shadcn primitives from `src/renderer/components/ui/`. Add more with
`npx shadcn@latest add <component>` (`components.json` maps `@/` to `src/renderer`). The renderer
is typechecked with `tsconfig.renderer.json` (bundler resolution) while the main process keeps
`nodenext`.

### Tree

```text
orc/
├── src/
│   ├── core/        # Engine, no UI deps: schema, graph, engine, process, adapters, store, skills, quality gate
│   ├── main/        # Electron main process (validated IPC) + sandboxed preload
│   ├── renderer/    # React Flow UI (screens, components, styles)
│   └── cli.ts       # Headless runner (`node src/cli.ts <workflow.json>`)
├── tests/           # node:test suites (engine, catalogs, protocol, release tooling, UI behavior)
├── examples/        # Example workflows (Plan-build.json, plan-implement.json)
├── scripts/         # Dev/build/release tooling (dev.mjs, build-app.mjs, release.ts, ...)
├── docs/            # Supporting docs (DESKTOP.md, prompts.md, validation.md, ...)
├── mobile/          # Expo / React Native companion app (pairing, runs, approvals, run start)
├── assets/icons/    # App icon master (orc.png) + generated square/native files
├── tasks/           # Active planning documents (not published)
└── .github/         # Issue templates and PR template
```

**Help & docs** at the bottom of the sidebar opens a searchable in-app guide built from
`src/renderer/help.md`. The node inspector has its own help button that opens the guide at **Node
settings**. The guide is rendered at runtime with `marked`; edit the Markdown file to change it.

## Project workspace
Open **Projects** from the folder icon in the sidebar, choose **New project**, give it a name, and pick its working folder. Projects lists each project and its own workflows, including live running indicators. **Workflows**, **Nodes library**, and **Skills library** are separate sidebar destinations. Drag a node from the library onto the canvas to insert it immediately at the drop point (selected and unsaved); the `+` and **Create node** actions still open the editor first. Add workflows from the searchable workflow library; adding the same template again creates an independent instance with its own tab, configuration, and run history. Use the remove button on a project card to remove its saved Orc record and workflow instances; the connected folder and its files are kept. Projects with active runs must finish or stop those runs first. Project documents and workflow edits persist locally. Switching tabs or projects saves the current workflow first.

The library, activity panel, and node inspector resize by dragging their dividers or by focusing a divider and using arrow keys. Double-click resets the size. Panel sizes persist under `orc-library-width`, `orc-activity-height`, and `orc-inspector-width`, and the activity panel can be collapsed. Selecting a node opens the inspector at full workspace height, next to the canvas instead of on top of it.

**Run workflow** opens a dialog to choose one or more workflow instances and supply each workflow’s inputs. Selected workflows run concurrently in the project folder; each run retains an immutable snapshot. Runs are owned by the Electron main process, so switching projects or workflow tabs does not interrupt them. You can run workflows in several projects at once and return to an active workflow to restore its live monitor. The header’s **running workflows** button shows active runs across every project; its popover lists project names, workflow names, and start times. Select an item to open that workflow and its exact live run. Preferences remain available from the sidebar gear. You can launch the same instance again, monitor all project runs in Run history, and cancel active runs. Success, cancellation, and error notifications appear even when another workflow is open. Errors stay visible until dismissed.

## Approval nodes
An Approval node pauses the run and opens a window with its dialog text in full, so long instructions stay readable. The node card shows only **Waiting for your approval** with a **Review approval** button; **Decide later** closes the window and leaves the run waiting. Its single **Response** field is prefilled with the node's input and can be edited or restored. Approve passes the response on as the node's output; Reject saves it as the note, and a loop from the reject exit sends that note back as feedback, so earlier work learns why it was rejected. The response accepts template references such as `{{input}}`, `{{nodes.<id>.output}}`, and `{{nodes.<id>.input}}`. `{{nodes.<id>.outputs.note}}` exposes the note elsewhere. Approval runs no agent, so it has no skill or model settings.

An Approval can also declare an **Answer form** (advanced): a JSON `{title, fields}` contract. A field is a
`string`, `number`, `boolean`, `enum` (with `options`), `multiselect` (with `options`), `slider` (with `min`/`max` and
optional `step`), `date`, `file`, or `note` (shown to the person but not answered). `defaultFrom` prefills a field from a
reference such as `{{input}}`; `showWhen: {key, equals}` hides a field until another answer matches. The approval window
renders the fields, and the engine checks the answers before the run continues: a missing required field, a value outside
its options or range, or a malformed date stops the node with a message naming the field. Rejecting needs no answers: the
reject exit takes the note and publishes no form. The published answers reach the next node as
`{{nodes.<id>.outputs.form}}` (JSON), so a later step can act on a version, a channel or a list of choices without
parsing prose. Approvals without a form behave exactly as before.

## Execution controls and performance

Open **Workflow settings → Execution**. These controls are optional and scoped to one workflow. Save the settings before starting a run or retry. Changes to limits and verification requirements take effect on the next run. For an existing project with a test suite, start by enabling test discovery and setting **Identical failures** to 2. Leave test discovery off when scaffolding an empty folder.

| Control | What it does |
| --- | --- |
| Separate Git worktree | Start at the current commit of a clean repository root. Keep the changes in a detached sibling directory. The original project stays selected in the app. |
| Token headroom per call | With a token limit, reserve room for the estimated prompt plus this many tokens before launching another call. The estimate uses four characters per token and excludes tool traffic. |
| Require provider spending cap | Requires Claude CLI print mode and a USD limit without a token limit. Each invocation receives the remaining allowance through `--max-budget-usd`. Missing cost stops the run. Codex, ACP and unsupported configurations stop before the first billable call in this mode. |
| Command availability and required inputs | Checks provider executables, literal script commands, interpreters and readable project files before the first step. Includes commands on branches that might be skipped. Commands containing unresolved variables are checked at execution. This does not test account access or prove dependencies are installed. |
| Existing test runner | Looks for an npm test script, Cargo, Go, pytest, Make, Python unittest or Node test files and checks for the corresponding executable. It does not run the tests. |
| Token and USD limits | Counts provider calls including retries, nested workflows and cache traffic. Provider usage takes precedence, with character-based token estimates when unavailable. Enter a blended USD rate per million tokens if the provider omits cost. Without a rate, missing cost stops a cost-limited run. |
| Identical failures | Ends a repair loop on repeated matching negative evidence, ignoring common test timing changes. Ordinary counted loops and per-item iteration retain their own bounds. |
| Context characters | Retains the beginning and end of long plain-text inputs in agent prompts with an omission marker. Applies per value to `{{input}}` and `{{nodes.ID.output}}`. Original task text, JSON objects and arrays, named outputs, loop feedback, scripts and saved records stay intact. Use explicit named outputs for critical details. |
| Lightweight model | Uses a model from the default provider for routers and selected agents on short tasks. Node model overrides win. Pick a model supported by your CLI. ACP agents that advertise a model list get the selected model via `session/set_model`; others use their own model. |
| Optional step | Passes the input through unchanged on short tasks for specifically selected plain agents configured as plan or read-only. Requires a positive task length threshold. Structured handoffs, declared output ports and subsequent loop rounds prevent bypass. Only mark helpers whose output is genuinely optional. |
| Required JSON fields | Expand an agent and enter names such as `summary, checks`. The engine requests an object, validates its required fields, and publishes them separately. For a node named by ID `build`, use `{{nodes.build.outputs.summary}}` downstream. Missing, null or blank string fields fail the step. This validates structure, not truth. |
| Required checks and outputs | Select evidence-producing workflow nodes that must pass. Skipped checks cannot certify success. List project-relative files that must exist and be nonempty. Enable the change requirement to compare their content hashes against the original run's baseline. |

Ordinary budget checks happen between calls. Calls sharing a limit run one at a time. A single call can overshoot. Strict mode depends on the installed Claude CLI enforcing its own cap. For a guaranteed account ceiling, set spending controls with your provider. Each explicit retry gets a new budget. Retry restores saved upstream outputs, variables and loop state. It retains the original output-file baseline and does not roll back disk changes. Inspect partial edits before retrying.

Open **Workflow settings → Performance** to compare the latest ten completed runs. Rows group executions by node and prompt revision, with token usage, reported cost, duration, repeats, bypasses and failures. Expand a revision to inspect the saved instructions and skills. Reused checkpoint outputs do not count as new executions. Older runs may lack revision data. The exported Markdown report includes the revision ID and identifies bypassed agents.

## Run artifacts
Every new run started from the app writes a readable folder beside its saved JSON: `manifest.json`, one Markdown file per producing node
(a plan, a review, a script's output), and the source of Code nodes. The activity panel's **Files** tab lists the files;
click one to open it, or use the folder button to reveal the run folder. Sub-workflows nest their files under
`sub-<node>/`. Artifacts are a copy for reading, not a second source of truth: the run record keeps the canonical outputs,
and a disk error never fails the run. Runs created before this feature have no artifact folder.

## Retrying a failed node
Node outputs, resolved inputs, and stdout/stderr are saved with each run; logs are stored separately. Click a workflow node and choose **Output** in its right sidebar to read or copy its saved result, errors, and earlier loop rounds. It shows output from the run currently being viewed; select a different run in **Run history** to inspect that run. The activity panel’s **Node details** also keeps this information available. Agent nodes record token usage (input, output, cache read/write, and cost when the CLI reports it); custom CLIs and runs interrupted before the CLI’s usage event show an estimated count marked **≈**. The End node’s output totals those tokens for each provider used by the run, including earlier loop rounds and sub-workflows.

Correct the failed node’s configuration in its inspector, then choose **Retry node** on the canvas or in Node details, or **Retry failed node** in the activity header. Retry saves your edits and starts a fresh process at that node. It reuses completed steps’ saved outputs (including the original task and run inputs) and continues downstream. Reused nodes are labelled **Saved output reused**. Each retry creates a separate run linked to its source, keeping the original failure, outputs, and logs intact. Cancelled nodes can also be retried.

Retry uses current settings for the selected node, later steps, and any earlier steps that a loop can repeat. Completed steps reuse their original saved outputs, and the original task and run inputs stay intact. Execution settings on steps that cannot run again do not block retry. Current provider definitions are used. New runs save original `{{ask:Title}}` answers, their `{{vars.name}}` values, and the kind of input each was, for retry; the saved answers — including any file contents a `{{fileRead}}` picked — live with the run record. Questions without saved answers must be replaced with their values in the inspector or supplied in a fresh run. Changing node IDs/types, connections, loop limits, or the project folder requires a new full run. Missing saved outputs also prevent reuse. New runs save loop feedback and round counts for retry; older runs that already traversed a loop without that checkpoint require a fresh run. Retry restores workflow context, rather than the agent’s filesystem state. A node that reuses a provider session resumes the conversation the failed attempt ran in (the failed attempt counts as the first round of that conversation); if the provider no longer knows the conversation, the retry falls back to a fresh one.

Connections use horizontal/vertical legs with rounded corners, directional arrowheads, and strokes that remain visible when zoomed out. Loop returns use an overhead lane; branches between rows use the gap between nodes. Verdict labels, loop budgets, selection, and deletion stay on the connections.

## Automations
An automation starts a saved workflow on a schedule without pressing **Run**. Open a workflow's **Workflow settings → Schedule** tab, or use the **Automations** destination in the left sidebar to see every schedule across projects. Each workflow instance has at most one schedule, and each schedule stores its own title, timing rule, saved run inputs, and enabled state.

Timing rules are **once after a delay**, **once at a date and time**, **every N minutes** (minimum 60 seconds), **daily**, or **weekly**. Daily and weekly rules store an explicit IANA time zone, so daylight-saving changes keep the wall-clock time. One-shot rules retire after they fire. Scheduled runs are ordinary runs: they appear in Run history, the activity panel, notifications, and the running-workflows popover, and they use the same provider, approval, and cancellation paths as a manual run.

Automations run **only while Orc is open** — this is an in-app scheduler, not an OS-level launch agent. On startup, a missed repeating occurrence fires once if it was due within the last 24 hours; otherwise the schedule advances to its next future occurrence. If the same workflow is already running when a schedule fires, that tick is skipped and the reason is shown in the Automations list.

`{{ask}}`, `{{fileRead}}` and `{{filePath}}` inputs cannot block a scheduled run, so the schedule editor saves their answers and the run applies them each time it fires. A workflow with an approval or plan-review node is allowed but pauses at that node until someone decides, exactly like a manual run.

## Companion app (phone)

The optional Expo / React Native app in `mobile/` connects to Orc on your local network while the desktop is open. From the phone you can see active and recent runs, open the run timeline and node details (copying inputs, outputs, or the log tail to the clipboard), start saved workflows, cancel a running run from its detail screen, and approve or deny pending approval gates. It can also opt into **local** notifications for waiting approvals and finished runs, pair a different desktop from Settings without forgetting first, and shows a disconnected banner with the last-seen time while polling retries. It cannot edit workflows, change run settings, or start a run while the same workflow is already running. Notifications use `expo-notifications` on the phone plus best-effort `expo-background-task` LAN polling — there is no hosted push service, and background delivery is scheduled by iOS/Android (not real-time, and may be delayed or skipped while the app is closed). If notification permission is missing or revoked, delivery pauses without advancing the alert checkpoint; allowing permission again resumes with the missed transitions.

### Enabling and pairing

Companion mode is **off by default**. Open **Preferences → Companion** in Orc, turn on **Allow companion apps on the LAN**, choose **Connect device**, and scan the QR code in the dialog with the companion app. The desktop must have a private LAN IPv4 address; the pairing QR dialog is available only while the listener is running and shows a code only while a pairing code is active. Pairing is **QR-only** — there is no manual host/port or code entry on the phone.

- The pairing code is 128-bit, single-use, kept in memory, and expires after 10 minutes (five failed attempts invalidate it). **Regenerate** replaces the code and refreshes the advertised host.
- The listener binds `0.0.0.0` on port **8798** by default; set `ORC_COMPANION_PORT` to override it at launch. A port change applies after restarting Orc, not while the listener is running.
- **Paired devices** lists each device's label and last-seen time; **Revoke** removes its token. The phone's **Settings → Forget this device** revokes itself through the API and always removes the token from the phone (if offline, Orc explains that the token stays valid until revoked on the desktop and offers retry or local-only forget).
- **Turning Companion mode off stops the listener but keeps paired tokens dormant — disable is not revoke.** Re-enabling issues a fresh pairing code, rejects the old code, and lets existing paired devices resume. Revoke a device to invalidate it.

### Security posture

- Companion mode is off by default. Enabling it binds the LAN interface (`0.0.0.0`) and serves the API over plain HTTP; no CORS headers are added, and the loopback-only webhook server is unchanged.
- **No TLS in the MVP.** Use Companion mode only on trusted home/office Wi-Fi; for anything beyond that, use a VPN or tailnet. Anyone on the network path who holds a valid session token can read run data exposed by the API, including run snapshots, node inputs/outputs (including `{{fileRead}}` contents and ask answers), and logs.
- Session tokens are generated per device, stored hashed in `companion-devices.json` (`0o600` where supported), compared in constant time, and re-read from disk on every request. The phone stores its token in the platform secure store (Expo SecureStore), never AsyncStorage, and tokens, pairing codes, and request bodies are never logged.
- Secrets and tokens are never returned in device lists; the pairing QR/payload is exposed to the desktop renderer only while a code is active.

Mobile setup, build configuration (icon/splash, local notifications, Android cleartext/camera permissions), the manual device checklist, and the optional iOS/Android tandem smokes are in [`mobile/README.md`](mobile/README.md).

## Workflow library
Twenty-nine starter templates cover Plan & build, Requirements first, Feature development, Parallel code review, Debug & recover, Plan approve & build each task, Triage & route, Explore options, Fix until tests pass, Design & build UI, Pre-ship check, Security & hardening audit, Refactor & simplify, Migration & deprecation, Double-check / verify, CI/CD setup, Performance, Release & commit, Factory, Blank workflow, and five gated frontend presets — Premium Website Creation, Website Redesign & Transformation, Visual Polish & Design Review, Frontend Quality Audit, and Design System Architect — each of which ends with a Design Quality Gate. Existing saved workflows remain available as templates. Use Workflow settings to duplicate an instance, save it to the global library, export it, or remove it from the project. Import accepts Orc and Wires JSON files.

**Factory** runs a specification, a build, and a human approval gate: the spec is reviewed and rebuilt in a bounded loop, the build is gated on the project's checks (a failing gate sends the fixer in), and the implementation is reviewed against the spec before a person approves. The bounded loops fail on exhaustion, and a rejection sends the note back to the builder.

**Requirements first** inserts a requirements review between the Clarifier and the planner: the review checks that every requirement id is observable, testable and unique and that every open decision has options and a recommendation, then loops back to the Clarifier on blocking issues.

Plan & build reviews and corrects the plan before initializing `tasks/workflow-tasks.md`. Task Implementer selects one pending task; Task Reviewer sends problems through Task Fixer and re-review. Only a GOOD review reaches Mark current task complete. All tasks done? ends on GOOD or loops back to the implementer on BAD. Planning and checklist initialization stay outside the task loop. The checklist records task IDs, dependencies, acceptance criteria, verification, and progress; each agent reads it instead of relying on a review summary as the plan. Use separate project folders or checklist paths for concurrent runs.

Plan correction allows 3 loop rounds; task fixes and task advancement each allow 20 across the run, failing on exhaustion. Limits can be edited on loop connections. Existing workflow instances keep their copied graph: add the updated template or import `examples/Plan-build.json`, an updated copy of the supplied workflow with its provider settings retained. Start a fresh run after replacing the graph.

## Drafting an agent
**Draft agent** in the node library takes a name and a purpose and writes the node for you: the prompt body, the node
type (agent, or review with good/bad exits), the description and the defaults. A prompt you paste instead is kept
verbatim — only the node's wiring is drafted. The preview shows exactly what is saved, the node joins the library, and it
can be placed on the current canvas in the same step.

## Nodes and skills
The **Nodes** library contains agent, script, control, and deterministic non-agent templates. Beyond agent-like steps (Agent, Review, Router, Best of N, Plan, Approval), control flow (Condition, For each, Loop, Parallel, Merge, Router, Sub-workflow), and the Text and Notify steps, it includes six deterministic non-agent steps that run no AI: **Redact** (masks patterns before text is published), **Validate** (JSON parse + required dot-path keys, exits valid/invalid), **Compare** (exact / contains / regex, exits match/mismatch with a line diff on mismatch), **Assert** (a named checklist of regex/contains checks, exits pass/fail), **Discover** (a bounded, read-only glob listing for For each, with optional sha256 checksums), and the **Design Quality Gate** (evidence-based workflow-level validation that exits approved/needs-refinement and reports the rest as failures). A node owns its task instructions, provider, model, thinking level, execution settings, and workflow connections. Tabs are **All** / **Built-in** / **Custom** / **Community** (Built-in merges the old Essentials, Flow and Scripts filters), with a search box on top; each node row still shows its type under its name. Drag a node onto the canvas or use + to configure a new instance. Click a canvas node to edit that workflow’s settings in the inspector. Node defaults are copied into new instances; editing them never changes existing workflow nodes. Rename beside Node ID updates connections and prompt references.

The separate **Skills** library contains all **25 Agent Skills** from plugin version **0.6.16**, plus Orc's own **React code style** skill. Each original `SKILL.md` is preserved verbatim in an individual `src/core/data/skills/skill-name.md` file. `src/core/data/skills.json` holds metadata and an `instructionsFile` reference. Skills contain reusable instructions and appearance, with execution settings kept on nodes. Create, edit, duplicate, reset built-ins, and import/export custom skills from the library.

Drag a skill onto **any node** to attach it. Each node can have zero or more skills; repeated drops of the same skill are ignored. Chips show attachments on the canvas; the inspector provides a keyboard-accessible picker, removal, and ordering. Skills never create workflow connections or extra execution steps. Start, Agent, and Review append all attached instructions in order to a single agent call as an `ADDITIONAL INSTRUCTIONS` block after the task, with one named `--- SKILL: name ---` / `--- END SKILL ---` section per skill. Script and End display attachments as **Reference only**. A Start with skills executes even if its task text is empty.

Skill edits update all attachments for future runs. Each run captures its exact skill definitions and final prompt, so editing or deleting a skill cannot change an active or historical run. Retry refreshes skills for steps that execute again and retains the provenance of reused upstream results. Deleted skills remain visible as missing attachments; remove or replace them before running an affected agent. Script/End show a reference warning instead.

Skill instructions are inserted literally: Orc placeholders in examples are not expanded. Continue to put `{{start}}`, `{{input}}`, and `{{ask:Question}}` in the node’s task prompt. Skills do not install dependencies, enable tools, or load files they reference; the selected agent must have those resources available.

Individual skills import and export as **`skill-name.md`** files. Exports include a small YAML frontmatter field (`orc`) that preserves the name, description, and appearance, followed by the unchanged Markdown instructions. Plain Markdown files also import: the filename supplies the skill name and the entire text becomes its instructions. Imports create independent custom skills. Saved custom skills and built-in overrides store their instruction text in Markdown files under the app’s data directory (`skills/<id>/<skill-name>.md`), with metadata in `skills.json`. Run snapshots and portable node/workflow files still embed definitions so they remain self-contained.

Node and workflow exports include referenced skill definitions for portable/headless execution. Importing a different definition under an existing skill ID creates an independent copy and remaps its attachments. Library and creation modals use explicit Save/Cancel; workflow inspector edits save with the project. Active runs retain their original snapshot.

## Editing built-in catalogs
Edit these catalog files before starting or building the app:

| File | Contents |
| --- | --- |
| `src/core/data/providers.json` | Provider names, executable commands, models, thinking levels, permission choices, environment, and complete argument templates. |
| `src/core/data/nodes.json` | Node names, descriptions, instructions, provider/execution defaults, appearance, and default `skillIds`. |
| `src/core/data/skills.json` | Reusable skill names, descriptions, appearance, and `instructionsFile` references. |
| `src/core/data/skills/<skill-name>.md` | Literal Markdown skill instructions. |
| `src/core/data/workflows.json` | Workflow names, node placements, connections, review loops, and per-step overrides. |

Workflow nodes use `templateId` to reference an ID from `nodes.json`. They inherit that node’s defaults; optional `name`, `description`, `config`, `ui`, and `skillIds` override them for that workflow template. For example:

```json
{
  "templateId": "agent",
  "id": "implement",
  "name": "Implement & test",
  "position": { "x": 300, "y": 160 },
  "config": { "prompt": "Implement this task: {{start}}\n\n{{input}}" },
  "skillIds": ["skill-test-driven-development"]
}
```

Keep IDs unique and update references when renaming them. The Blank workflow action builds its start→end template in code (`blankWorkflow` in `src/core/projects.ts`), resolved against the node library like a catalog template, so it does not depend on catalog order or entries. Invalid catalog entries fail validation on startup instead of being silently skipped.

The main process loads catalogs on startup and supplies them to the UI. Restart the app after editing; `npm run dev` and `npm start` use these files, and `npm run build:app` includes them in the standalone app. Rebuild a standalone app to include source catalog edits. Saved in-app overrides take precedence; use **Reset defaults** to apply the catalog definition to an overridden library item. Unchanged built-ins are not saved as overrides. Existing workflow instances keep their copied node instructions; skill attachments use the current library definitions for each new run.

## Community plugins

The **Nodes** and **Skills** libraries each add a **Community** filter alongside the other tabs, and the **Workflows** library gets a Library/Community toggle — all three list pre-validated plugins from a separate public GitHub repository. Community entries are read-only listings: they never write into the user's store or project until you adopt them, so nothing from the feed can silently execute or alter a saved project.

- Each row shows a **provenance badge** (`community` + source repo + sha) and an untrusted-content strip. Adopting an entry (`+` in the Nodes/Skills libraries, drag to canvas, attach to a node, or **Add to project** in Workflows) shows a warning before any copy happens: the entry is untrusted content — review it before use. The warning fires at adopt/add time only and is not repeated after adoption; once adopted, an entry is indistinguishable from an ordinary user entry.
- Skills and workflows carry skill references: adopting a node or workflow copies every referenced skill into the store first (missing ones only; built-ins and content-equivalent user copies are reused as-is), re-maps the entry's `skillIds` to the resulting store ids, and refuses the add with a clear error if any reference cannot be adopted. Adopting the same community skill twice reuses the existing instance instead of copying it again.
- A community workflow embeds its resolved node data (including nodes drawn from community node templates) and copies the referenced skills at adoption time; the community nodes themselves are never stored.
- Community entries are **in-memory only** and never persisted, with no schema changes. On tab open (and via **Refresh**), the listing is fetched and re-validated against the manifest; loading a listing is never the trigger to run anything. The feed is read from a fixed URL constant in the app (same pattern as `release-config.ts`) — the `synapse/orc-community` public repository at raw.githubusercontent.com. If the feed cannot be reached, the listing degrades gracefully (offline fallback to the cached snapshot with a stale banner, or an empty listing with a clear error when there is no cache and no override); `ORC_COMMUNITY_URL` / `ORC_COMMUNITY_DIR` environment overrides exist for fixtures.
- If the network is unreachable, the app falls back to the last cached snapshot (under the app's data directory) and shows a stale banner; re-fetching with **Refresh** restores the live catalog. No download counters or votes — the feed's content sha is shown as provenance only.

Skills in the community are plain Markdown instructions (no frontmatter) — the loader rejects anything else. Subworkflow nodes are not accepted from the community feed (their project-local references cannot resolve).

## Script and code outputs
A Script or Code node can declare **outputs**: names it prints as `NAME=value` on its own line of stdout (the last line
for a name wins). Each becomes `{{nodes.<id>.outputs.NAME}}`, and — like an agent's output ports — a wire dragged from the
node's port chip hands it to `{{in.NAME}}` at the next node. Declared names stay out of the text unless printed; a
declared output nothing reads is a validation warning.

## Prompt layers, hints and fan-out
A node's prompt is assembled in one order: **prompt** (role charter, task, procedure), **prompt hints** (placement
emphasis), then attached skills, then `## Mode: …` plus the round's feedback, and the routing contract last. The catalog
declares the shared reply rule once, in `src/core/library.ts`; it is role-neutral, so a write role is never told to leave
the project alone, and it is added to every built-in agent prompt. **Prompt hints** sit under the prompt in the Prompt
section and merge after it with the same `{{…}}` references, so one node type can say different things at different
places in a graph (a reviewer told to check a plan, then one told to check a diff). **Parallel research inside this
agent** is an opt-in checkbox that appends a fan-out block: send independent dispatches in one message and never wait for
a lane with sleep or a polling loop. It is separate from a Parallel node, which runs whole nodes at the same time.

Desired layer sizes and the writing rules are in `docs/prompts.md`. Editing the catalog does not migrate workflows that
already exist: a workflow node keeps the prompt copy it was created with, so **Reset defaults** in the node settings or
a fresh template instance applies a new prompt.

## Data passing
- `{{start}}` — the Start node’s task text, passed on unchanged (Start runs no AI itself).
- `{{input}}` — the output of the node(s) connected into this one (several are joined under `## From <name>`).
- Any node: `{{nodes.<id>.output}}` (its output text), `{{nodes.<id>.input}}` (what fed it), or `{{nodes.<id>.outputs.<name>}}` for other output keys such as `note`. A node that has not run yet reads as empty text, so later nodes and loop-backs are safe.
- `{{in.<port>}}` — the value carried by the wire labelled with that port (see **Output ports** below).
- `{{ask:Title}}` — text the user supplies when a run starts. Each tag is its own input; repeated titles are numbered (Question, Question (2), …).
- `{{fileRead:Title}}` — the same run input, but the answer is a Markdown or text file chosen with the native picker; the file's contents replace the tag.
- `{{filePath:Title}}` — the same run input, but the answer is a file chosen with the native picker; the picked file's path replaces the tag.
- `{{ask[name]:Title}}`, `{{fileRead[name]:Title}}` and `{{filePath[name]:Title}}` — the same, saved for the whole run as `{{vars.name}}`. Use the saved value in any node instead of asking again; each variable name may be declared once. Names may contain letters, digits, `_`, and `-`, and start with a letter or `_`. Run-input tags are case-sensitive, and an answer is data — `{{…}}` text inside a picked file is never re-read as a reference.
- Advanced: `{{project.cwd}}`, `{{loop.feedback}}`, `{{loop.iteration}}`.
Nodes publish `outputs.text` (agent final answer / script stdout). Unknown references and unknown node ids fail the node; references to a node that has not run yet read as empty text. GitHub Actions `${{ … }}` expressions in skill examples remain literal.

### Output ports
An agent-like node can declare **Output ports** in its Reply & ports section: one row per port, with a name and a template
(`{{output}}` is the reply). Each port lands on the node's outputs (`{{nodes.<id>.outputs.plan}}`) and shows up as a chip
on the node card; the editor marks whether a wire already carries that port. Drag from a chip to label that wire with the
port; the node it feeds reads only that value as `{{in.plan}}` while `{{input}}` still aggregates every incoming wire.
Ports make fan-in explicit: a reviewer fed the plan and the diff reads `{{in.plan}}` and `{{in.diff}}` instead of one
merged blob. An empty template publishes the reply unchanged. Validation reports a wire labelled with a
port its source does not publish, two wires carrying the same port into one node, an `{{in.…}}` no wire carries, and —
as a warning — a port nothing reads.

## Preferences
Open the sidebar gear to access **Preferences**. **General** offers Light, Dark, and Auto appearance; changes apply immediately and persist on this device. Auto follows system appearance changes while the app is open. **Providers** retains the existing CLI configuration and management tools. Provider drafts stay intact when switching tabs; Save providers commits them and closes Preferences. **Interface** sets the edge type and canvas chrome (background, minimap, controls), and **Follow running node** pans and zooms to a node when it starts running, once per turn including loop rounds. While a workflow run is active, a fourth canvas control button does the same for the currently running node on demand; a selected running node offers **Stop** (then **Start again**) in place of **Delete**. Interface padding is slightly tighter while text sizes stay unchanged.

## Providers
Built-in providers come from the JSON array in `src/core/data/providers.json`. Edit it before starting the source app, or rebuild with `npm run build:app` for the standalone app. Add an entry with a unique `id`; it appears in Preferences and node provider choices. Use `kind: "custom"` for a new CLI whose plain stdout is the answer. Choose `claude`, `codex`, `pi`, `omp`, `hermes`, or `opencode` only for a CLI that speaks that adapter's output format.

Each entry holds `command`, `models` (first = default), `enabled`, `efforts`, `permissions`, `args`, `env`, `useHooks`, `useCliSkills`, and an optional `defaultPermissionMode`. `invocation.args` defines the full ordered argument list, including all built-in flags. Each string is one argument, so spaces inside strings are preserved. For example, add this object to the array:

```json
{
  "id": "my-agent",
  "name": "My agent",
  "kind": "custom",
  "command": "my-agent",
  "models": [],
  "efforts": [],
  "args": [],
  "env": {},
  "invocation": {
    "args": [
      "run",
      { "when": "model", "args": ["--model", "{{model}}"] },
      "{{args}}",
      "--message",
      "{{prompt}}"
    ]
  }
}
```

`permissions` lists the CLI permission values offered in both provider defaults and node settings, just as `efforts` lists reasoning levels. `permissionLabel` names the dropdown (for example, `"Sandbox"`), and optional `permissionLabels` maps values to display text. Set `permissions: []` to hide the selector; omitted permissions on older definitions inherit the kind’s catalog choices. `defaultPermissionMode` selects a default; listing a value alone does not enable it. Custom CLI templates can use `{{permissionMode}}` in their permission flag group.

Invocation placeholders are `{{prompt}}`, `{{model}}`, `{{effort}}`, `{{permissionMode}}`, and `{{sessionId}}`. A standalone `{{args}}` entry inserts the provider/node extra arguments at that position. Conditional groups accept `model`, `effort`, `permissionMode` (included when set), `hooksDisabled`, or `skillsDisabled` (included when the corresponding opt-in is off), plus the session groups: `sessionStart` (first round of a reused conversation), `sessionResume` (later rounds), `session` (either), and `sessionOff` (the node reuses no session). If the resulting template has no prompt placeholder, the prompt is sent through stdin. Substitutions are literal and never shell-interpreted. Custom CLI extra arguments also support prompt/model/effort/session placeholders as before. Omit `invocation` to inherit the default template for the chosen kind. The CLI version probe uses `--version` independently of the workflow invocation.

Saved in-app overrides take precedence; **Reset to defaults** restores that provider's catalog definition. Saving unchanged built-ins leaves them free to pick up future catalog edits. Older saved provider settings inherit the new invocation template while retaining your existing settings. Output parsers remain in code: adding a different structured streaming format requires an adapter change.

Workflow calls disable automatically discovered CLI skills by default: Claude uses `--disable-slash-commands`, Pi and OMP use `--no-skills`, Hermes uses `--ignore-rules`, and Codex uses `-c skills.include_instructions=false -c skills.bundled.enabled=false`. Orc still delivers skills explicitly attached to nodes by appending their instructions to the prompt. In Preferences → Providers, enable **Load this CLI’s discovered skills** to opt back in per provider. This setting is independent of Claude hooks and leaves Custom CLI commands unchanged. These are invocation options; Orc does not edit personal CLI configuration files. Codex's overrides suppress automatic skill instructions/catalog context and bundled skills; they do not prevent the agent from reading a skill file explicitly requested by a prompt.

Skill flags were verified using the installed Claude Code 2.1.96 and Pi 0.80.10 help. Codex CLI 0.137.0 accepts the overrides documented in its [official configuration schema](https://developers.openai.com/codex/config-schema.json); `codex debug prompt-input` confirmed that automatic skill instructions disappear while the supplied task prompt remains.

Agent nodes pick a **provider**: a named CLI configuration (Preferences → Providers). Each has a type
(Claude Code / Codex / Pi / OMP / Hermes / OpenCode / Custom CLI — decides how it's invoked and parsed), executable, default model, default
permission mode, extra args (custom: an argument template with `{{prompt}}` / `{{model}}` / `{{effort}}`) and non-secret env.
CLI arguments are specific to the selected provider. When switching from Claude Code to Codex, review node Execution settings: Claude’s `--allowedTools` / `--disallowedTools` flags and permission modes such as `acceptEdits` are not supported by Codex. Codex uses `read-only`, `workspace-write`, or `danger-full-access` sandbox modes. Orc shows incompatible settings in the node editor and rejects them during workflow preflight; it does not silently drop tool approval or restriction lists.

Node settings override provider defaults. Built-ins can be edited/reset, disabled, or removed; duplicate one to make variants
(e.g. "Claude Opus, plan mode"). Stored in `<data>/providers.json`, never in workflows. Headless: `--providers file.json`.
A node without its own provider uses the Start node's; when Start names none either, it uses the first enabled provider.
Model precedence, highest first: the node's own model, the provider's first entry in `models`, the provider's legacy
`defaultModel`, then the CLI's own default. Effort is the node's choice only (a provider has no default level), and the
permission mode is the node's, else the provider's `defaultPermissionMode`, else the CLI's default.

In **Preferences → Providers**, clear **Enable provider** to keep a configuration while taking it out of node choices and blocking new calls. Disabled providers are not automatically probed. **Remove provider** removes any provider, including built-ins; click **Save providers** to apply either action. Referencing workflows retain their provider IDs and report a validation error until you re-enable, restore, or choose another provider. Existing running workflows keep the provider definitions captured when they started. **Restore built-in providers** adds removed catalog entries back with their defaults. Removal markers in the saved provider index prevent built-ins from reappearing on restart. Older configurations without `enabled` remain enabled.

## Review node
An agent node with two exits, **good** and **bad**. The engine appends an instruction asking the reviewer to end its
reply with one JSON block:

````
```json
{ "issues": [ { "severity": "critical|major|minor|suggestion",
                "title": "…", "detail": "…", "location": "file:line" } ],
  "summary": "…",
  "checklist": [ { "id": "R-…", "status": "met|unmet|na", "evidence": "…" } ] }
```
````

**Only `critical` and `major` issues block**: the node takes **bad** when one of them is present and **good** otherwise,
so a review that lists a few nits no longer sends the run around a fix cycle. Severity aliases normalize
(`blocker|p0|severe|fatal` → critical, `high|p1|important` → major, `low|p3|nit|nitpick|trivial` → minor,
`info|suggest|optional` → suggestion), and an issue with a missing or unrecognised severity counts as **major**.
The last usable block wins: a reply that quotes the contract before answering is read at its end. A reply with neither
JSON nor a verdict fails the node (retries apply). Both exits must be connected.

The verdict is published as `outputs.verdict` and followed through the matching exit. Nodes reachable only through the
other exit are skipped; a node where branches join runs if any branch reached it. A JSON review also publishes
`outputs.review` (the normalized issue list) and `outputs.issues` (the blocking issues as a `- **severity** title — detail
(location)` list), so the fixer downstream reads the problems instead of re-parsing prose. Old workflows and reviewers
that still end with `VERDICT: GOOD` / `VERDICT: BAD` keep working — the text line is the fallback, last match wins.

A `checklist` names the requirement ids the review accounted for. An id marked `unmet`, or one the plan numbers
(`R-…` on its own list item) but the checklist leaves out, becomes a major issue. A planner claims its ids with
`Covers: R-…, R-…` lines, which is what a review of the plan checks.

## Design Quality Gate

A workflow-level, evidence-based validation step. It is a deterministic node like Redact or Discover — no agent runs in it, no tokens are spent, and it cannot be fooled by an agent's textual claim of success. It checks the run's actual evidence and decides whether the workflow may finish, should repeat a stage, or must fail. It is reusable by any workflow type; frontend-specific rules (critical issues, accessibility, QA) live in its configuration, never in the engine.

**States:** PENDING → VALIDATING → APPROVED / NEEDS_REFINEMENT / BLOCKED / FAILED. The gate exits only through **approved** and **needs-refinement** — BLOCKED (a required node, artifact or required inspection is missing or unverifiable) and FAILED (iteration exhaustion, a build failure, or console errors) are reported as a failed node with a full report attached. The reports are always written.

**Levels:**
- **Basic** — required nodes completed, expected artifacts exist and are non-empty, structured outputs parse, no critical unresolved issues.
- **Standard** (default) — Basic, plus a completed visual critique, a completed refinement, a second visual critique, no unresolved critical or high (major) issues, a completed accessibility review, and a completed-and-passing Frontend QA.
- **Strict** — Standard, plus desktop and mobile screenshots exist, no unresolved medium (minor) issues, no console errors in the QA output, an actual build-and-tests command that exits 0, and all required visual/accessibility evidence present. Strict also refuses to fabricate success: with no build command or no screenshots configured, the gate reports NOT VERIFIED (BLOCKED) rather than passing.

**Evidence, not claims.** Every check carries evidence: required nodes complete, artifact files exist and are non-empty (with sizes), second-critique issue lists parse, refinement reports parse, and build results are read from the actual command's exit code. A refiner's claim that an issue was resolved is *not* evidence — the gate cross-checks it against the second critic's independent issue list, and loses the claim if the second critic still lists the issue. WONT_FIX without a reason does not satisfy a critical or high-severity requirement.

**Issue tracking.** Critics and the refiner communicate through stable issue ids (e.g. `VIS-001`) carried through the refinement loop. The refiner reports each id with a status — RESOLVED, PARTIALLY_RESOLVED, NOT_RESOLVED, or WONT_FIX (with a reason) — so the gate can compare the claim against the second critic's own re-check. A refiner that reports RESOLVED for an issue the second critic still lists does not count as resolved.

**Refinement loop.** The gate's `needs-refinement` exit is wired to a loop edge back into the Design Refiner (`gate.needs-refinement → refiner`). When the gate asks for refinement, the refiner re-runs with the gate's remaining issue IDs and the previous critique. Refinement cycles are counted from the loop edge's fire counts — not from node executions — and stop when the gate's `maxRefinementIterations` (default 2) is reached, producing a final report listing every unresolved issue. The loop edge's own budget acts as a safety net above the gate's backstop.

**Report.** Every gate execution writes `design-quality-gate-report.md` (configurable) to the run's artifact folder and publishes the full report as the node's output. It records the status, validation level, refinement iterations, artifact validation, issue counts (critical/high/medium/low), resolved issues (with the changes the refiner made), remaining issues, browser verification (strict), build verification (strict), and the final decision. On the canvas the gate card shows its current state, validation level, current refinement iteration, and unresolved issue count, with a **Report** button linking into the run's artifacts.

**Editor.** The Design Quality Gate is configured in the inspector: validation level, required nodes, required artifacts and structured outputs (JSON), the critique/second-critique/refiner/accessibility/QA node ids, the refinement loop edge id, max refinement iterations, block-medium-severity, screenshots and build command (strict), and the report name. It is registered in the Nodes library as **Design Quality Gate** and in every frontend preset below.

**Frontend presets** wire the gate in the spec's exact topology: Premium Website Creation and Website Redesign & Transformation (Gate 1 after the second visual critic, before accessibility/QA; Gate 2 after QA), Visual Polish & Design Review (both gates), Frontend Quality Audit (gate after accessibility, visual and technical reviews), and Design System Architect (gate after design-system generation, verifying the expected artifacts and implementation consistency). The frontend-specific rules live in these presets' gate configurations, not in the engine — the same gate config pattern works for code review, documentation, research, data or release workflows.

## Loop node
Runs the same set of steps a fixed number of times: the **body** exit leads into the steps to repeat, and the last of
them connects back to the Loop node. Round 1 passes the node's input on; every later round passes the previous round's
result, so each pass improves on the last. After the last round the **done** exit carries that result on. The round count
is on the node, so the connection back into it shows no **max**.

## Loop rounds and the exhausted exit
A loop connection carries a budget of rounds (**max** on the connection). Limits above 20 are allowed, with a warning that long loops may be costly and slow. When a loop runs out, **When rounds run out** picks
what happens: **Fail run** (default), **Continue** through the other exit, or **Take exhausted exit**. The last one leaves
through the routing node's **exhausted** handle, so a reviewer that never passes can hand the run to a cleanup, report or
End node. Review, Router, Condition, For each, and branching Script/Code nodes show that handle; Approval and Loop do
not, because an Approval only decides approve or reject, so its reject loop fails the run when the rounds run out
(**Continue** still takes the approve exit), and a Loop node counts its own rounds and leaves through **done**. Workflows
saved with a connection on an Approval's exhausted handle keep that handle visible so the connection can be removed;
preflight reports it until then. For each and Loop bounds their loops themselves (items, rounds), so a connection back
into one needs no budget of its own.
An exhausted exit can't loop back, and a loop that hands over needs it connected; otherwise the run stops with an error.

### Review placements
One reviewer node serves every review position; its prompt carries the procedures and the placement hint selects one:
**plan review** (judge the plan, its `Covers:` claims and named tests, and return the plan between `<plan>` tags),
**diff review** (inspect `git status`/`git diff`, never conclude "nothing was implemented" from an empty diff),
**task review** (only the current in-progress checklist task), and **findings merge** (confirm each blocking finding,
drop wrong ones, add no scope). The first-cycle **adversarial pass** covers concurrency, TOCTOU, atomicity, partial
failure, idempotency, refusal paths and trust boundaries; findings are marked CONFIRMED or SUSPECTED, and the severity
floors apply even when the plan chose the behavior.

## Role review
A Review node can carry **Roles** (advanced, in its settings): a JSON array of `{key, label, focus, model?, effort?}`.
One independent reviewer runs per role, each with `## Your role: <label>` and its focus appended, and their findings merge
into a single verdict: every issue carries the role that raised it, one blocking role blocks the node, and clean roles
cannot outvote it. Per-role models and efforts are recorded on the node's resolved input. A finding that names an agreed
requirement is reported as minor — a concern for the person, not a reason to loop — while the checklist still enforces
coverage of the plan's ids. Role reviewers never reuse a provider session. Without roles the node is one reviewer.

## Mode directives
An agent node can carry **Mode directives** (advanced, in its settings): one row per mode, with a name and an instruction.
Name a row after the label on a loop wire back into the node, or use `revise` for any other loop round; the editor lists
the loop labels it finds and shows which row each one matches. A loop back into that node then sends `## Mode: revise`
and the instruction along with the feedback text, while the first pass sends neither. One planner therefore serves both
the first plan and the revise pass, and one reviewer serves the first review and the re-review: the Plan & build template
needs no separate plan-fixer or plan-reviewer presets. A mode named after the input port a loop edge labels wins over
`revise`; with no directives the node receives exactly the feedback block it always did.

## Session reuse across loop rounds
A node normally starts a new CLI process on every round, so the agent re-reads the project and receives its prompt and
attached skills again. Turn on **Session reuse** in the node settings to keep one provider conversation for that node
across loop rounds. The first round sends the prompt and skills as usual. Later rounds send only the **continuation
prompt**, and the provider reloads the conversation from its own session store, so the agent keeps the files, tool
results, and instructions it already loaded.

- **Provider support**: Claude Code (`--session-id` on the first round, `--resume` after), Codex (`exec resume <id>`),
  Pi (`--session-id`, which creates or continues the conversation), OMP (`--resume <id>` after the first round,
  which the CLI names), Hermes (`--resume <id>` after the first round; a fresh run reports its session id in
  the terminal result event), and OpenCode (`--session <id>` after the first round; a fresh run reports its session
  id on every stream event). A provider needs `{{sessionId}}` in its invocation template; preflight rejects reuse otherwise.
  Best-of-N nodes never reuse a session. Hermes freezes model, reasoning effort and working directory into the
  conversation at creation: later rounds repeat those values but cannot change them, so editing a node's model or
  effort mid-conversation does not reconfigure it.
- **Continuation prompt**: what later rounds receive. Usually `{{input}}` plus a short reminder, for example
  "Re-check the same task against its acceptance criteria" and the fixer report. Empty = the full prompt is sent again;
  the session still keeps the loaded context, but the prompt and skill text are paid again.
- **Rounds per session** (default 5): after that many rounds the node starts a fresh conversation. A resumed round that
  the provider no longer knows (session cleaned up, project folder changed, newer CLI format) falls back to a fresh
  session for that round. An in-run retry after a failed round starts fresh, but **Retry node** (a new run) resumes
  the conversation the failed round ran in, and falls back to a fresh session if the provider no longer knows it.
- **Cost**: the provider re-sends the conversation on every later round, mostly as cached input. That is usually
  cheaper than re-exploring the project, but a long conversation can cost more than a small fresh prompt, especially
  when the provider's cache expires between rounds. Keep the loop budget and the session round cap modest and compare
  the per-node token usage in the activity panel.
- **Stored instructions**: the system prompt and skill text are part of the conversation. Editing them affects the next
  session, not the current one. The provider keeps session files on disk (Claude: `~/.claude/projects`, Codex:
  `~/.codex/sessions`, Pi: `~/.pi/agent/sessions`, OMP: `~/.omp/agent/sessions`, Hermes: `~/.hermes/sessions`);
  Orc does not delete them. When reuse
  is off, Pi and OMP still run ephemeral (`--no-session`).

## CLI contracts (verified on installed versions)

For nodes or Codex provider defaults carrying Claude tool-list flags or permission modes, use **Repair for Codex** in the node inspector or Preferences → Providers. Choose a Codex sandbox, then apply the repair: it removes Claude tool-list arguments and their values while preserving other CLI arguments. Existing run snapshots stay unchanged; retry the failed node after repairing it.

| Provider | Invocation | Final answer |
|---|---|---|
| Claude Code 2.1.96 | `claude -p <prompt> --output-format stream-json --verbose --disable-slash-commands [--model] [--permission-mode]` | `{"type":"result","result"}` |
| Codex 0.137.0 | `codex exec --json --skip-git-repo-check -c skills.include_instructions=false -c skills.bundled.enabled=false [-m] [--sandbox] <prompt>` (stdin closed) | last `item.completed` / `agent_message` |
| Pi 0.80.10 | `pi -p -a --mode json --no-session --no-skills [--model] <prompt>` | `message_end` with role assistant |
| OMP 18.12.6 | `omp -p --auto-approve --mode json --no-session --no-skills [--model] <prompt>` | `message_end` with role assistant (same JSON events as Pi) |
| Hermes 0.22.5 | `hermes chat -q <prompt> --format stream-json --yolo [--ignore-rules] [--resume <id>] [-m] [--reasoning]` | terminal `result` event (`text`, bound session id, tokens; no cost field) |
| Custom | executable + arg template; `{{prompt}}` in an arg, else prompt on stdin | trimmed stdout |

## Safety model
Agents and scripts run with **your** user permissions — the orchestrator is not a sandbox. Choose permission
modes per node; the run dialog shows execution details before launching. No shell is used: args are argv entries.
Each node runs in its own process group; cancel/timeout sends SIGTERM to the group, SIGKILL after 3 s
(Windows: `taskkill /T /F`). **Stop** a running node to send SIGTERM to just that node's group; the run then pauses at that node
(the scheduler waits for **Start again**), which reruns it in place as a fresh attempt (a stopped approval-wait node
asks its approval again). Quitting the app cancels active runs and waits for them to record final state; runs left
`running` by a crash are marked failed on next start.

A run that is still in flight picks up saved edits before a node starts: the node's `config`, plus the workflow's
`settings`, `runVars`, and `skills`. The structure (nodes, edges, order) and working directory stay frozen on the
start-of-run snapshot, and an edit that fails validation is skipped entirely, so a broken change never half-applies.
A failed node that reuses a provider session records the conversation it ran in; **Retry node** resumes that
conversation in a new run, and falls back to a fresh session if the provider no longer knows it.

Data lives in `~/Library/Application Support/orc/data` (`projects/<id>.json`, `workflows/*.json` for library templates, `runs/<id>.json`, `runs/<id>.events.jsonl`, `library.json`, and `skills.json`).

## Development

Prerequisites: Node.js ≥ 24, npm. The app runs TypeScript directly in development; standalone builds compile and bundle it.

```sh
npm install          # install dependencies
npm run dev          # Vite + Electron with HMR
npm run typecheck    # tsc (main) + tsc (renderer)
npm test             # engine and behavior tests (node:test)
npm run check        # typecheck + tests + production renderer build
```

There is no lint or formatter configured — match the surrounding style. Do not commit `dist/`, `build/`, `release/`, or `node_modules/`; they are gitignored.

## Testing

- `npm test` — `node --test tests/*.test.ts`; currently 394 tests across engine, CLI invocation/argv, catalogs, protocol, retry, quality gate, release tooling, and renderer behavior. The engine runs against a deterministic `tests/fixtures/fake-cli.mjs` stand-in CLI (`ORC_MOCK` scripts replies per node, `ORC_CAPTURE_ARGV` records the exact argv received).
- `npm run check` — the full gate: typecheck + tests + production build. Run this before opening a PR.
- `npm run smoke` — launches the app in the background (hidden window; `npm run smoke:headed` shows it), runs the full end-to-end sweep through IPC and DOM assertions, and exits; failure snapshots land beside the screenshot path. This includes the companion scenario (enable, QR dialog, pair, revoke, disable/re-enable) using a main-process HTTP client and a reserved free port.
- `npm run smoke:ios` — macOS-only opt-in tandem smoke: builds the Expo app for an iOS simulator with the build-time-gated `EXPO_PUBLIC_E2E_PAIRING=1` deep-link test seam, installs it on a clean simulator/keychain, then runs the Electron smoke with an extra scenario that drives Maestro against the live companion server (pair, start/copy/cancel from the phone, approve a form, verify the disconnected banner while offline, toggle local notifications, pair a different desktop, re-pair with a regenerated code, forget the device, and verify desktop state). Requires Xcode, an iPhone simulator runtime, CocoaPods and Maestro; normal mobile builds ignore pairing deep links.
- `npm run smoke:android` — builds the Release APK with Gradle, boots or reuses an Android emulator/device (`--avd`, `--serial` or `ORC_ANDROID_SERIAL`), installs it cleanly with camera/notification permissions granted, and runs the same tandem Maestro flows against the live companion server. Requires the Android SDK (platform-tools + emulator), a JDK (17+, 21 tested), an AVD, and Maestro.
- `npm run mobile:typecheck` / `npm run mobile:test` — typecheck the Expo app in `mobile/` and run its RN-free pure-logic tests (`node:test` + `tsx`), including notification diffing and connection-banner state. Contract parity is checked by `node scripts/sync-companion-contract.mjs --check`. The simulator/emulator smokes above cover the core phone flows; real-device camera/permission, OS-scheduled background notification delivery, and the manual checklist stay in [`mobile/README.md`](mobile/README.md).
- `npm run smoke:workflows` — opt-in smoke run of every workflow (the built-in library plus `examples/*.json`) through a **real agent provider**. Configure `.env` from [.env.example](.env.example): `ORC_SMOKE_PROVIDER` (a built-in kind — `claude`, `codex`, `pi`, … — or the id of one of the app's saved providers, whose stored invocation/execution/ACP settings are used as-is), `ORC_SMOKE_MODEL`, optional `ORC_SMOKE_ARGS` (one per line in quotes), and optional `ORC_SMOKE_EXECUTION` (`cli`/`acp` — ACP agents that advertise a model list receive the configured model via `session/set_model`; agents that do not use their own default). The runner refuses to start without it and is never part of `npm test` or CI. Nodes run through the engine's real adapter path — same CLI, tools and output parsing as in the app — so the agent can modify the run cwd (a fresh temp folder by default; `--cwd` points it at a real project). Run-input questions are answered deterministically, approval gates are auto-approved, and each invocation writes into a datetime folder under `smoke-reports/`: a self-contained `<workflow-id>.html` report per scenario run (open `index.html` for the overview; the default scenario uses the workflow id and alternates use `<workflow-id>--<scenario>.html`), plus `report.json`/`report.md` (rendered prompts, replies, exits, usage, findings) per scenario folder. Every run is then reviewed by a **judge pass** (same provider, `--no-judge` to skip): for each agent node it compares the rendered prompt against the actual reply and records a verdict, a 1–5 score, the issues and a concrete **proposed prompt fix** in a "Quality review" section — the point of the harness is iterating on prompt design, not just checking that nodes pass. Built-in workflows use local scenarios in fresh scratch repositories: each library workflow runs the original task (`default`) plus a reworded `alternate` with the same acceptance contract; the core feature/bug/repair/review families also run a shorter `terse` wording. The feature scenario runs independent checks against the edited files and tests the new regression suite against a known-bad implementation. A failed check overrides every judge score. **Verified** means the independent checks passed and no blocking failure was reported. **Unverified** means that only the workflow and any requested judge ran. The PR scenario simulates GitHub locally. Explicit workspaces receive no fixture files. The runner automatically retries only transient errors such as HTTP 429, up to `--retries` extra times (default 3, 0 disables). If any remain below the bar after the retries, they are listed again and — in an interactive terminal — you are offered one more manual re-run (`npm run smoke:workflows -- --only <ids>`; declining, or a non-TTY run, leaves the final results and exit code untouched). Flags: `--list`, `--only id1,id2`, `--from n` (start at the nth selected workflow, 1-based), `--validate-only` (no model calls), `--cwd dir`, `--timeout-ms n`, `--retries n`, `--no-examples`, `--providers providers.json`.

- `npm run smoke:nodes` — opt-in **per-node prompt tests**: the fast regression loop for prompt design. Fixtures live in `scripts/smoke/fixtures/<node-template>.json` (one file per library node template from `src/core/data/nodes.json`); each case synthesises the node's context — `start` text ({{start}}), `input` ({{input}}, routed through a passthrough), files and a git repo (baseline commit + uncommitted `git.dirty` changes) materialised in a fresh temp dir — and states the mechanical `contract` the node must satisfy (`verdict-good`/`verdict-bad` for review nodes, `route:<name>` for routers, `best:<n>` for vote nodes, `json-issues`, or `none`) plus behavioural `criteria`. A case may also set `feedback` to run the node twice: an approval gate rejects once with that text, then approves, so `{{loop.feedback}}` and the loop mode directive are exercised. Every case runs the library node **with its real prompt, charter settings and attached skill** (the template's `skillIds` are bundled from the builtin skill catalog, exactly as the app resolves them) through the real adapter path. The contract is checked mechanically, as are optional workspace assertions (before/after diff: `onlyChanged`, `mustChange`, `contains`, `headUnchanged`) and reply-text assertions (`mustMention`/`mustNotMention`/`matches`); a judge pass (same provider, `--no-judge` to skip) then scores the reply against the case's criteria with a verdict, 1–5 score, issues and a **proposed prompt fix** — the point is iterating on prompts, not just checking nodes pass. Only transient provider errors trigger automatic retries (default 3, use `--retries 0` to disable). If any remain below the bar after the retries, they are listed again and — in an interactive terminal — you are offered one more manual re-run (declining, or a non-TTY run, leaves the final results and exit code untouched; the printed `--only` command reruns them manually). Same `.env` configuration and safety rules as `smoke:workflows` (refuses to start without it, never part of `npm test` or CI). Flags: `--list`, `--only templateOrCaseId` (a qualified `template/case` id pins one case), `--from n` (start at the nth selected case, 1-based), `--validate-only` (no model calls; exits non-zero if any case fails validation), `--repeats n`, `--retries n`, `--timeout-ms n`, `--no-judge`, `--ablate-skills` (re-run skill-bearing nodes without their skills and report whether the skill changed the outcome), `--report-dir dir`. Reports: a datetime folder under `smoke-reports/` with one HTML page per template, an `index.html` overview, and the full fixture + result JSON per case. Note: variables like `{{item}}` and `{{nodes.*}}` resolve to empty in the single-node harness unless the case supplies them; `{{loop.feedback}}` is populated when the case sets `feedback`.

Run `npm run smoke:list` to print every workflow and node smoke scenario without needing `.env`, followed by the exact `--only` command for filtering.

Known limitation: no Playwright/browser e2e suite; UI behavior is covered by behavior tests and the smoke script, not real-browser tests.

## Contributing

Contributions are welcome — small, focused pull requests with a clear motivation and impact note are the most useful. See [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, conventions, testing requirements, and PR process.

## Support and community

- Community plugins repo (the feed behind the Community tab): [synapse/orc-community](https://github.com/synapse/orc-community)
- Bug reports and feature requests: [GitHub Issues](https://github.com/synapse/orc/issues)
- Pull requests: [GitHub Pull Requests](https://github.com/synapse/orc/pulls)
- Security reports: see [SECURITY.md](SECURITY.md) — please do not open public issues for vulnerabilities

## Sponsorship

If you find this project useful, consider supporting its continued development. Your support helps cover development time, maintenance, infrastructure, and new features.

TODO: MAINTAINER INPUT REQUIRED — replace the `REPLACE_WITH_USERNAME` placeholder below with the real Buy Me a Coffee username before publishing.

[![Buy Me a Coffee](https://cdn.buymeacoffee.com/badge_dot.svg)](https://buymeacoffee.com/REPLACE_WITH_USERNAME)

## License

TODO: MAINTAINER INPUT REQUIRED — no `LICENSE` file exists in this repository yet. The intended license has not been selected; do not assume one. Add a license file (and a matching badge) before distributing the project publicly.

## Acknowledgements

Orc is built on and inspired by:

- [React](https://react.dev) 19 and [React Flow](https://reactflow.dev) (`@xyflow/react`) for the canvas
- [Tailwind CSS](https://tailwindcss.com) v4 and [shadcn/ui](https://ui.shadcn.com) (built on Radix UI primitives) for the interface
- [zod](https://zod.dev) for workflow, node, and protocol validation
- [Electron](https://www.electronjs.org) and [Vite](https://vitejs.dev) for the shell and build
- [marked](https://marked.js.org) for rendering Markdown in the in-app guide
- The CLI coding agent ecosystem it orchestrates: Claude Code, Codex, Pi, OMP, Hermes, and custom CLIs

Contributors: none listed yet — this section will be updated as the project grows.

## Deliberately not built yet
SQLite (JSON files until history needs search), pause/resume,
undo/redo, per-provider concurrency,
Playwright e2e (the `smoke` script covers the launch + IPC path).

### App icon

The connected-node app mark — the single source for every icon — is `assets/icons/orc.png`. Run `npm run icons` to center it on a transparent square and regenerate `assets/icons/orc-1024.png` (used for the titlebar logo, favicon, Dock/window icon and Linux package), `orc.ico`, and `orc.icns` with the existing Electron runtime; macOS ICNS generation uses the system `iconutil` command. Replace `orc.png` to change the app icon, then rerun the command.

## Release readiness

**Start with quick.** Use standard after editing prompts, workflows or skills. Reserve full for a major release.

| Command | What runs | Model use |
| --- | --- | --- |
| `npm run readiness:quick` | TypeScript, focused regression tests and offline validation of all 45 built-in workflows and 142 node cases against the built-in Codex configuration | None. No `.env` required. |
| `npm run readiness:standard` | Quick checks with the configured provider, then one pass over six workflows and three node cases | Paid for uncached targets. Stops at the first failure. |
| `npm run readiness:full` | Full local suite, twelve judge controls, 142 node cases and three runs of each workflow | Paid. Always collects fresh live evidence after prerequisites pass. |
| `npm run readiness` | Full local suite and the latest full evaluation for this revision | None. Missing release evidence blocks sign-off. |

### Keep routine runs small

Preview before spending tokens. The preview counts targets, not individual model calls. A workflow can run several agents and internal loops. In a fresh checkout without a provider configuration, the preview assumes an empty cache.

```sh
npm run readiness:standard -- --dry-run
npm run readiness:standard -- --only template-feature
npm run readiness:standard -- --only reviewer/missing-material-names-and-stops
npm run readiness:standard -- --only template-feature,router/crash-task-routes-bug
npm run readiness:standard -- --fresh --only template-feature
```

Use `npm run smoke:workflows -- --list` and `npm run smoke:nodes -- --list` to find IDs. Standard accepts built-in workflow IDs, individual `node/case` IDs and bare node IDs. A bare node such as `reviewer` selects **every** case for that node. Use `--only` to choose the affected targets yourself. Without it, the sample is fixed.

The default workflows cover feature development, test repair, structured JSON and bug triage using independent checks only. Parallel review and deployment verification also use the AI judge. The three judged node cases cover closed-scope clarification, missing review material and bug routing. A pass applies to the selected targets only. Quick and standard results never count towards full release approval.

For paid runs, configure `.env` with `ORC_SMOKE_PROVIDER` and `ORC_SMOKE_MODEL`. To save money, optionally set `ORC_SMOKE_JUDGE_MODEL` to a cheaper model available to the provider. Set `ORC_SMOKE_JUDGE_PROVIDER` as well to use a different provider. Without these settings the tested provider and model also judge the work. These settings apply to full runs too. Keep `ORC_SMOKE_CWD` and `ORC_MOCK` unset. The runners work in temporary repositories and auto-approve simulated gates.

Standard stores reports in `smoke-reports/standard/<hash>/index.html` per target. It reuses only passing reports with matching prompts, skills, fixture data, provider settings, applicable judge settings and runner dependencies. A change to shared runtime code can invalidate the whole sample. Use `--fresh` after upgrades to external CLIs or model changes behind an unchanged model ID, or when checking consistency. Standard disables automatic batch retries. Failed targets are retried the next time you select them.

### Full release checks

Run `npm run readiness` to typecheck, run the deterministic suite and evaluate the latest live evidence for the current source revision. Open [the local readiness report](smoke-reports/readiness/index.html). The command returns a nonzero exit code if any gate is missing or fails. A revision hash covers source, tests, scripts, manifests and TypeScript configuration. Logs and review files live under `smoke-reports/readiness/<revision>/`.

Use `npm run readiness:full` for a paid evaluation with the configured smoke provider. The original `npm run readiness:live` command remains an alias. This first requires passing local tests. It grades twelve known controls with the configured judge and stops if any verdict is wrong. It then runs every node case and up to three fresh runs of each built-in workflow, with automatic retries disabled. These runs can take hours and incur substantial provider charges. They use disposable repositories and automatically approve simulated gates. The PR scripts use a local fixture. Do not supply a shared working directory. The release batch excludes example workflows.

- All node cases must pass both their contracts and the judge. Every workflow needs an independent check, at least one verified run, and the total verified rate must reach 95%. A passing run must reach End and every executed agent round must be rated good.
- The default execution limits are 900 seconds and 500,000 reported or estimated tokens per case or workflow, excluding judge calls. Set `ORC_RELEASE_SECONDS` and `ORC_RELEASE_TOKENS` in the shell to change them. Timeouts stop execution. The full release run checks token limits between agent calls and again after execution. A single call can exceed the remaining allowance. The runner stops before another paid workflow round if node evidence, budgets or the cumulative failure count already prevent release.
- Inspect the evidence for prompt contradictions, handoff failures, actual browser behavior, preservation of unrelated work and authorization before destructive actions. Copy `review.example.json` to `review.json` in the revision directory. Record the reviewer, set the three checks to true only after completing them, and supply actual unresolved critical and high counts. Both counts must be zero. Rerun `npm run readiness` to evaluate that review without another paid batch.
- File, route and report assertions cover selected observable outcomes. They cannot establish all visual or semantic properties. Twelve calibration examples are a regression check and do not estimate the judge’s general accuracy.

### Run safety and troubleshooting

- With a token or dollar limit, provider calls sharing that limit wait for the preceding call to report usage. One call can still exceed the remaining allowance. ACP and providers missing usage data use estimates. Without a limit, parallel calls stay parallel.
- The desktop app, CLI and workflow smoke runner block overlapping writers across processes that share the same user and temporary directory. Claims use canonical project paths, including nested folders, and declared node permissions at launch. A new run clears claims from dead processes. External editors and orphaned tools can still write. After a crash check for lingering processes and inspect changes before starting fresh.
- Retry keeps optional agents active and uses normal task routing. New failed or cancelled runs save a project fingerprint. An interrupted checkpoint or a changed fingerprint blocks reuse. Fix the workflow configuration and retry only if the project is unchanged. Older history without a fingerprint lacks this check.
- The built-in Git rollback saves tracked edits before resetting the index. Keep the approval step. Find local backups with `git for-each-ref refs/orc/rollback` and inspect a file with `git show <ref>:path/to/file`. Backups may contain sensitive files and persist until removed. After verifying recovery, remove only the chosen backup with `git update-ref -d <ref>`. Existing saved workflows may still contain older rollback scripts.
- Enable **Show summary when the run finishes** on End. **Export anonymous counts** saves only aggregate step outcomes, bypass and retry counts. Treat full reports, event logs and run history as private. Run records are compact and the performance view skips event logs. History is retained until explicitly removed.
- Use `npm run readiness:quick` for offline checks. The model selected for smoke runs overrides workflow, light-model and reviewer role pins. A passing judge checks the reply. Use the independent scenario result to assess the work itself. See [the production review](production-audit.html) for coverage and limitations.

#### Using isolation and final checks

1. In **Workflow settings → Execution**, enable **Run in a separate Git worktree** for a clean, committed repository. Leave it off for scaffolding, dirty projects or work that needs your current uncommitted edits. The app needs write access to the parent directory.
2. Put your tests after the last edit and select them under **Required before success**. The engine checks the workspace before and after each required check and compares the result again at completion. Passing built-in Project tests also get this protection. If a check writes project files, separate generation from verification. No test is silently rerun. A workflow without a test step gains no behavioral coverage.
3. Find the retained path in **Node details**, the run summary, CLI output or `git worktree list`. Inspect changes with `git -C "<worktree>" status`. Retry uses this same directory. To keep the result, create a branch there and commit the reviewed changes. Integrate it separately. When finished, remove the clean worktree from the original repository with `git worktree remove "<worktree>"`. There is no automatic merge or deletion.

Isolation changes the working directory. Git metadata, external services, absolute paths and symlink destinations may still be shared. Ignored files such as installed dependencies are absent from a fresh checkout. Git fingerprints include the index, branch state, tracked files and nonignored untracked files. Outside Git, directory scans omit `node_modules`, `.venv` and `.git`. Scans record symlink text without following the target. Large repositories add hashing time. Run outputs outside this scope require their own checks.

#### Checking the judge independently

Run `npm run smoke:workflows -- --calibrate` to grade twelve fixed examples with the configured judge. This uses paid calls and launches no implementation tasks. The expected labels stay outside the judge prompts. The examples include paired good and bad replies to identical tasks. Inspect `calibration-summary.json` in the smoke report directory for false approvals, false rejections and the overall result. Any missing or mismatched verdict blocks calibration. A failed or cancelled judge cannot pass on partial output. The sample tests specific mistakes and does not establish general accuracy.

For Codex, use the ordinary token limit and optional headroom. Leave **Require provider spending cap** off unless you want unsupported calls blocked. Judge and smoke-run costs are separate from workflow spending limits.

### Retesting the live review findings

The workflow smoke runner keeps template permissions by default. For Pi CLI, plan and read-only nodes now use `--tools read,grep,find,ls`. This prevents normal shell and write-tool calls in these steps. They may report missing evidence when a command would be required. Pi extensions, ACP and external processes have separate permission behavior. Editing nodes still have write access, so run live tests on disposable projects. Avoid pointing `--cwd` at this repository.

- Build displays and validates the original planner output after approval. Each accepts task strings and validates structured tasks before iteration.
- New Project rejects setup commands mixed into recurring verification before scaffolding. Project creation and Git setup belong in the scaffold step.
- Frontend Quality Audit can finish with a **Changes required** report. That outcome does not approve the product. A missing or unparseable review still blocks the gate.
- Grade the judge with `npm run smoke:workflows -- --calibrate`. The two additional cases check a denial of editing against independent evidence and a correct read-only review. The prior ten-case result does not cover these cases.
- Start with a small paid subset after reviewing the plan below. Standard stops at the first failing target. Remove `--dry-run` to execute. Use `--fresh` to bypass cached passes.

```sh
npm run readiness:standard -- --dry-run --only reviewer/implementer-clean-tree-claim-contradicted,task-implementer/empty-item-and-handoff-blocker,manual-tests/checklist-from-plan-and-change,template-each,template-build
```

A full release run checks all node results before starting workflow rounds. If a case fails or lacks evidence, the report shows zero workflow attempts. Subsequent rounds stop when the remaining runs cannot meet the pass threshold or a measured budget is exceeded. For a standalone smoke run, set `ORC_SMOKE_RUN_LIMIT` to a positive token count to apply an additional between-call ceiling. Judges have a separate cost.
