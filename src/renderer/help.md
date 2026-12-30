Orc is a visual orchestrator for CLI agents. You build a graph of steps, connect them, run the workflow in a project folder, and watch each step's output. This help is searchable: type a word in the search box to find the section that explains it.

## Getting started

1. Choose or create a **project**. A project is a folder on disk plus the workflows saved for it.
2. Add a workflow from the templates, or start with **Blank workflow**.
3. Click a node to edit it in the right-hand inspector, drag from a handle to connect nodes, and use **Run workflow** when the graph is ready.
4. Watch progress on the canvas. Select a run in **Run history** to inspect its saved inputs and outputs.

The left rail switches between **Workflows**, **Nodes library**, **Skills library**, and **Projects**. The bottom of the rail opens **Preferences** and this help.

### Keyboard shortcuts

Hold **Command** on macOS or **Ctrl** elsewhere, and use:

| Shortcut | Action |
| --- | --- |
| `,` (comma) | Open Preferences |
| `Z` | Undo a canvas edit |
| `Y` | Redo an undone edit |
| `B` | Toggle the left sidebar |
| `1` | Activate Workflows |
| `2` | Activate Automations |
| `3` | Activate Nodes |
| `4` | Activate Skills |
| `5` | Activate Projects |

The same modifier works with **S** to save and **Enter** to run or stop a workflow. Shortcuts do not fire while a dialog is open. Undo and redo cover canvas edits — moving, adding, and removing nodes and connections — and the history is lost when you switch workflows; text fields keep their own undo.

## Workflows

A workflow is a graph of nodes and wires. Tabs at the top of the canvas let several workflows from the same project stay open; each tab keeps its own save state.

- **Save** writes the current graph to the project.
- **Validate** checks the graph without running it. Errors stop a run; warnings are shown but do not.
- **Run workflow** asks for any run inputs, then starts the run.
- **Workflow settings** opens after adding a blank workflow or template. **General** holds the name, description, and timeout. **Provider** holds the default provider, model, and thinking level for agents. The footer menu duplicates, saves to the workflow library, or exports the workflow.
- Unsaved changes show as a dot on the workflow tab.

A template copies its nodes and settings into the workflow. Changing a library node later does not rewrite workflow nodes that already exist; use **Reset defaults** in a node's settings, or add a fresh template instance, to pick up catalog changes. **Requirements first** adds a requirements review before planning, then the usual plan, build and diff-review loops. **Factory** runs the factory pipeline end to end: specify, review the spec, build, gate on the project's checks, review the implementation and pause at a human approval; revision loops are bounded, failing on exhaustion.

## Nodes & libraries

The **Nodes** library holds reusable node definitions. Drag one onto the canvas, or use **Add node** to create one. The sidebar filters nodes by tab — **All**, **Built-in** (the shipped Essentials, Flow and Scripts nodes), **Custom**, and **Community** — with a search box on top; each row shows the node's type under its name. A workflow node owns a copy of its configuration, so editing a node in one workflow does not change it in another.

Each node card shows its name, type, provider or command, description, attached skills, and live run status. Handles on the right are exits. A node with several exits shows each exit's name; drag from the matching handle. The handle on the left is the input.

Some nodes publish **output ports**. They appear as named sockets on the card's right edge. Dragging from one labels the wire with that port and hands only that value to the next node, while the plain `out` socket hands over the whole reply. See **Prompts, ports & modes** in the table of contents.

**Draft agent** in the Nodes library takes a name, a kind (Agent or Review), and a purpose, then writes the prompt body and the node's description and defaults. A prompt you paste instead is kept verbatim; only the wiring is drafted. The preview shows exactly what will be saved, the node joins the library, and it can be placed on the current canvas in the same step.

Besides agents and control flow, the library includes deterministic steps that run no AI and spend no tokens: **Redact** masks patterns, **Validate** parses JSON and checks required keys (valid/invalid exits), **Compare** tests exact, contains, or regex (match/mismatch with a line diff), **Assert** runs a named checklist (pass/fail), **Discover** lists files from a read-only glob for a For each, and **Design Quality Gate** — described under **Design quality gate**. The nine nodes below extend the same idea; each is listed under **Deterministic nodes**.

### Deterministic nodes

The nine deterministic nodes below run no AI and spend no tokens. They are non-branching unless noted, and their outputs are readable downstream as `{{nodes.<id>.outputs.<name>}}` (and as named ports, like any other node). Regex patterns in **Filter** and **Replace** run exactly as written: a pathological pattern (nested quantifiers, e.g. `(a+)+$`) can stall the app for a long time against the wrong input, so keep patterns simple.

**Http** — sends a templated request. Method is GET/POST/PUT/PATCH/DELETE (default **GET**); the URL, header values, and body are rendered from `{{…}}`, and the body is sent verbatim once rendered (empty = no body). Inputs record the URL and method only — never the headers or the body, and never a query string, which is recorded as `?<redacted>` — so secrets stay out of run artifacts. A URL written as `$ENV_NAME` is read from the app's environment at run time (the Notify node's convention), so a URL that is itself a secret never has to live in the workflow document. A URL that is not http(s), a non-2xx answer, a response over the 10 MiB cap, or a transport failure fails the node (the **On failure, take the error exit** option applies). Outputs: `text` (the response body), `status` (the status code), `body` (the same as `text`). Default timeout is 30 seconds, up to 300.

**Wait** — a cancellable delay between steps. Fill in either **seconds** (at least 1, at most 86400) or **until** (an ISO timestamp) — exactly one of the two, and at most 24 hours ahead. Aborting the run cancels the sleep. Outputs: `text` (the incoming input, unchanged) and `waited` (the number of seconds waited).

**File read** — reads one file relative to the project folder. The path must be relative and contain no `..` — an absolute path, a path that escapes the project, or a symlink (the file itself or any folder leading to it) fails the node. The read is capped at the **maxBytes** limit (default 1 MiB, up to 10 MiB) and anything over the cap, or unreadable, or not a file fails the node. Outputs: `text` (the file contents), `path`, `bytes`.

**File write** — renders **value** (default `{{input}}`) and writes it to a cwd-relative path, creating parent folders as needed. The same traversal guards as File read apply, and a failed write fails the node. Outputs: `text` (the value that was written), `path`, `bytes`.

**Git** — read-only facts about the project folder, from the CLI on the path, via argv only (no shell). Ops: **status** (`git status --porcelain`), **diff-stat** (`git diff --stat`), **log** (`git log --oneline`, **count** lines, default 10), **branch** (`git branch --show-current`). A non-zero exit fails the node — a missing repository or a bad op is a real error, never an empty success. Outputs: `text` (trimmed stdout), `stdout`, `stderr`.

**JSON** — parses a value (tolerating a single ```json fence) and pulls dot-path keys out as named outputs. Each row is an output **name** plus a **path** (dot-separated); the names must be unique, and `text` is reserved — it is the parsed value itself. A missing key fails the node — the empty would render downstream as if the value were there and blank. Outputs: `text` (the rendered input) plus one output per key — a string passes through, anything else is JSON-serialized. See [Named outputs](#named-outputs) for how these names are read downstream.

**Filter** — keeps or drops list items by pattern, e.g. before a For each fan-out. Items come from a JSON array or one item per non-empty line (or a custom **separator**). The **pattern** is a template like the other fields, so `{{…}}` references resolve before matching. **Match** is **contains** (default) or **regex**, **ignore case** is on by default, and **mode** is **keep** (default) or **drop**. Outputs: `text` (kept items joined by new lines), `count`, `total`.

**Replace** — Redact's sibling: applies an ordered list of rules (up to 20) to a value and replaces matches. Each rule is **regex** (default) or **literal**; the replacement uses the string form on purpose, so `$1`, `$&` and `${name}` backreferences are the point of the node. Outputs: `text` (the result) and `replacements` (the match count across all rules).

**Variable** — sets a run-scoped `{{vars.name}}` for every later node in the run; the saved document's runVars are untouched (like loop feedback). The **name** starts with a letter or underscore and may contain letters, digits, `_` and `-`; **value** defaults to `{{input}}`. Outputs: `text` (the value). Combine with `{{ask[name]}}`, `{{fileRead[name]}}` and `{{filePath[name]}}` — the run-input tags that save answers under `{{vars.name}}` — so a node can declare a variable and then reference it. Note: reading a variable that has not been set yet in this run fails the node loudly rather than rendering empty — an accumulate-across-iterations pattern must seed the variable (for example from the document's runVars) before the loop.

## Node settings

Select a node to open the inspector. The tabs are:

- **Config** — the node's name, description, skills, and type-specific settings. Start has no skill picker or failure exit.
- **Prompting** — the Start task, or an agent's prompt, hints, reply template, output ports, routing prompt, roles, and mode directives.
- **Execution** — provider, model, thinking, permission mode, timeout, retries, and session reuse. Provider, model, and thinking default to **Workflow settings → Provider**. Executable and CLI argument overrides belong in provider settings; older imported node overrides still run.
- **Appearance** — the icon and colour used on the canvas.
- **Input** — the input resolved by the selected run, when one is available.
- **Output** — the saved result of the selected run, including errors and earlier loop rounds.

Prompting has **Prompt** and **Reply & ports** sections for agents. Execution settings and session reuse appear together without another tab row. **Retries** automatically retry a failed or timed-out process; 0 disables them, and loop rounds are separate. An empty node timeout shows the workflow's actual default in seconds. **On failure, take the error exit** lets the run continue through the error socket on the right edge instead of stopping.

**Timeout warning for local models**: a local model is on average slower than a hosted one, so a node that uses it can finish past the timeout and get killed mid-run. Increase **Timeout · seconds** on the node, or **Default node timeout · seconds** under **Workflow settings → General**, when agents run against a local model.

Node IDs matter: renaming a node updates connections and `{{nodes.<id>.…}}` references in the workflow. An ID must be unique.

## Prompts, ports & modes

A node's prompt is assembled in layers:

`prompt` → `prompt hints` → attached skills → `## Mode` and loop feedback → routing contract.

- **Prompt** is the role charter, task, and procedure. Use `{{start}}`, `{{input}}`, and `{{nodes.<id>.output}}` where the step needs them.
- **Prompt hints** are the optional, placement-specific additions to that prompt. See [Prompt and prompt hints](#prompt-and-prompt-hints) for what belongs in each field.
- **Output** is the reply template. `{{output}}` is the agent's reply; surrounding text is added to what the next step receives. Empty passes the reply through unchanged.
- **Output ports** name the value a wire carries to the next node: each row is a name plus a template, and each port is a labelled socket on the node's right edge. See [Named outputs](#named-outputs) for how names are produced and read.
- **Mode directives** shape a loop round. Rows are mode name → instruction. Name a row after the label on a loop wire back into the node, or use `revise` for any other loop round. A single row is also a fallback. When the loop sends work back, the round starts with `## Mode: <name>` and the matching instruction, then the feedback text. This also applies to role/vote prompts and resumed provider sessions. The first pass sends neither. Loop labels select modes; they do not appear as named inputs.

**Parallel research inside this agent** (fan-out) is an option that adds a block telling the agent to send independent dispatches in one message instead of waiting for them one by one. It is different from a **Parallel** node, which runs whole nodes at once.

## Prompt and prompt hints

**Prompt** holds the instructions this kind of node always needs: its role, rules, and procedure. **Prompt hints** are optional additions for this placement in a workflow. Orc puts the hints after the prompt, separated by a blank line, and sends both as one prompt. Hints add to the prompt; they do not replace it.

| What you need to say | Where it belongs |
| --- | --- |
| The role, authority, rules, and usual procedure for this node | **Prompt** |
| A detail specific to this step's job in this workflow | **Prompt hints** |
| Instructions shared by otherwise unrelated nodes | An attached skill |
| Instructions for a loop round, or feedback from that round | A mode directive or loop feedback |
| The reply format that decides a Review/Router exit | The routing contract, not the prompt |
| How the node's result is shaped and handed to the next node | **Output** or **Output ports** |

**Example — the same reviewer in two placements.** The prompt carries the standing role: "You are a reviewer. Judge the work in front of you against its approved plan, and list blocking issues first." In a plan review, the prompt hint adds: "This placement reviews a plan, not the implementation. Check that every task has an observable acceptance criterion." In a diff review, the hint instead says: "This placement reviews the implemented change. Check the diff against the approved plan."

If both fields contain instructions that conflict, the model sees both. Write a hint that agrees with the prompt rather than trying to undo it.

The layers, in order:

```
Prompt
+ Prompt hints
→ attached skills → loop mode and feedback → routing contract
```

Both fields accept `{{…}}` references, and hints may be left empty. One edge case: on a node reusing a provider session, the **Continuation prompt** replaces the prompt and attached skills on later rounds — see **Loops, reviews & approvals**.

## Named outputs

Every node publishes its whole result as its `text` output. A **named output** is an extra value the node publishes under a name beside `text`, in the same per-node map:

```
one node's outputs
  text   the whole result
         → {{nodes.plan.output}}
         → {{nodes.plan.outputs.text}}
  plan   one named value
         → {{nodes.plan.outputs.plan}}
         → {{in.plan}}, through a wire labelled plan
```

Four readers, each used once:

- `{{input}}` is what arrives over the node's incoming wires — every live wire, labelled or not. It is not a named output; a wire labelled `plan` contributes to it too.
- `{{in.plan}}` reads only the wire labelled `plan` into this node.
- `{{nodes.<id>.outputs.plan}}` reads the named output directly from the source node.
- `{{nodes.<id>.output}}` is shorthand for `.outputs.text` — the whole result.

Three ways a user creates a named output:

| Producer | Where to set it | When the named value exists |
| --- | --- | --- |
| Agent, Review, Router, or Vote | **Prompting → Reply & ports → Output ports** | One row gives the name and a template. The template is rendered to produce the value; an empty template publishes the whole result. |
| Script or Code | **Config → Outputs** | Declare each name, then print it on its own stdout line as `NAME=value`. The last such line wins. A declared name that is not printed has no value. |
| JSON | **Config → Extracts** | Give the name and a dot path into the parsed value. A missing path fails the node, and `text` is reserved. |

Some node types publish fixed named outputs without user setup — a Review's `verdict` and `issues`, for example — and they follow the same reading rules; see **Loops, reviews & approvals** for each of their outputs.

Rules for using names:

- Names are local to a node: two nodes may both publish `plan`. A direct reference resolves by node ID; a wire label is local to the target input it feeds.
- Output names accept letters, digits, `_`, and `-`. Do not confuse the output name with the node's display name.
- Use a direct `outputs.<name>` reference when the source is known by ID. Use `{{in.<name>}}` when the target should receive a named value over a labelled wire.
- A labelled wire still feeds `{{input}}`. A prompt that reads both gets the value twice; pick one style unless receiving it twice is intentional.
- Reading a name that was never published fails the node — empty text and a missing output are different things. A declared Script/Code output with no printed line is missing.
- **Validate** reports a wire whose source publishes no such port, duplicate labels into one node, and a `{{in.<name>}}` with no matching wire. A published port nothing reads is only a warning (`V48`): not every named output has to be read.

After a run, the **Output** tab's **Named outputs** list shows what the node actually published, including a declared value the run did not produce; the **Input** tab shows the values a wired target read. The same values are in the run's `<node>.md` artifact.

**Plain output or named port?** Use `{{input}}` when the next node simply consumes whatever came before it. Use a named output and a labelled wire when the next node needs one value chosen out of several incoming values, or when another wire should not change the value it reads.

On the canvas, a labelled wire is drawn from the socket its label names, while the plain `out` socket keeps handing over the whole result:

```
agent reply
   ├─ text ─► [ out ]   plain wire ────► {{input}}
   └─ plan ─► [ plan ]  labelled wire ─► {{in.plan}}
```

**Example — Plan & build.** The Planner publishes `plan`, and the Plan Reviewer asks for it by name:

```jsonc
// Planner · Reply & ports
"outputPorts": { "plan": "{{output}}" }

// wire Planner → Plan Reviewer, dragged from the plan socket
{
  "source": "step-1",
  "target": "node-0e97b4a1",
  "targetPort": "plan"
}

// Plan Reviewer · Prompt
"Material under review:\n{{in.plan}}"
```

The reviewer receives the plan alone. Reading it directly as `{{nodes.step-1.outputs.plan}}` gives the same value when the reviewer already knows the Planner's ID. Wire it from `out` instead and the wire carries no label, so `{{in.plan}}` has nothing to match and **Validate** reports `V49`. Wire it from `out` and read `{{input}}`, and a second wire into the reviewer (a diff, say) is merged into the same blob.

## Data passing

References are written with double braces and are filled from the run:

- `{{start}}` — the Start node's task text.
- `{{input}}` — the output of the node(s) wired into this one. Several inputs are joined under `## From <name>`.
- `{{nodes.<id>.output}}` — another node's reply or printed text. A node that has not run yet reads as empty.
- `{{nodes.<id>.outputs.<name>}}` — one of that node's named outputs. See [Named outputs](#named-outputs) for how names are produced and read.
- `{{in.<port>}}` — the value a wire carried when it was dragged from an output port.
- `{{ask:Title}}` — a value the person supplies when the run starts. Each tag becomes an input.
- `{{fileRead:Title}}` — the same path input as `{{filePath}}`, but for a Markdown or text file; the run reads the file and its contents replace the tag (the dialog shows only the path).
- `{{filePath:Title}}` — the same input, but answered by picking a file; the picked file's path replaces the tag.
- `{{ask[name]:Title}}`, `{{fileRead[name]:Title}}` and `{{filePath[name]:Title}}` — the same input, saved for the whole run as `{{vars.name}}`.
- `{{chooseOne:Title|yes,no}}` (alias `{{pickOne}}`) — a single choice collected when the run starts. Options are comma-separated; an option may be `value=Label`, so the dialog shows friendly labels while the chosen value is stored. Up to five options render as radio buttons, longer lists as a dropdown.
- `{{chooseMany:Title|unit,e2e}}` (alias `{{pickMany}}`) — the same, but the person picks any number from a checkbox list and the stored answer is the chosen values joined with ", ". A `[name]` segment on either choice tag saves the answer as `{{vars.name}}`, like `{{ask[name]}}`; an answer outside the listed values is refused.
- Run-input tags are case-sensitive (`{{FileRead}}` is not `{{fileRead}}`), and an answer is data: braces inside a typed answer or a picked file's contents are never treated as references.
- `{{item}}` and `{{index}}` — the current item inside a For each branch.
- `{{loop.feedback}}` and `{{loop.iteration}}` — the feedback and round number of a loop re-run.
- `{{project.cwd}}` — the project folder.

Unknown references fail the node. A reference to a node that has not run yet reads as empty text, which makes later steps and loop-backs safe. Named-output cases — agent output ports, Script/Code `NAME=value` declarations, and JSON extracts — are explained under [Named outputs](#named-outputs).

A **Sub-workflow** node's **Input** answers every run-input question in the child workflow: `{{ask}}` takes it as text, `{{filePath}}` must name an existing file and passes its path, and `{{fileRead}}` reads it as the Markdown or text file it names (every `{{fileRead}}` in the child reads that same file).

## Design quality gate

A **Design Quality Gate** is a deterministic, evidence-based validation node — no agent runs in it, no tokens are spent. It checks the run's actual evidence (required nodes completed, artifacts exist and are non-empty, structured outputs parse, the second visual critic independently re-verifies the refiner's claimed resolutions) and decides whether the workflow may finish. It is reusable by any workflow type; frontend-specific rules live in its configuration.

- **Levels** — Basic (required nodes, artifacts, outputs, no critical unresolved issues) → Standard (default; adds visual critique completed, refinement completed, second visual critique, no unresolved critical/high, accessibility review, Frontend QA) → Strict (adds desktop+mobile screenshots, no unresolved medium, no console errors, a real build command that exits 0 — never fabricates success when tooling is unavailable).
- **States** — PENDING, VALIDATING, APPROVED, NEEDS_REFINEMENT, BLOCKED, FAILED. The gate exits through **approved** and **needs-refinement** only; BLOCKED and FAILED stop the run with the report attached.
- **Refinement loop** — wire `needs-refinement` back to the design refiner. The engine rewinds downstream nodes and counts the cycle from the loop edge; when the gate's `maxRefinementIterations` is reached, the run fails with a report listing every unresolved issue.
- **Report** — every execution writes `design-quality-gate-report.md` to the run's artifact folder and publishes the full report as the node's output. The node card shows the current state, validation level, current refinement iteration, and unresolved issue count, with a **Report** button.

## Loops, reviews & approvals

A loop wire is any wire that points back to an earlier node. Its connection label sets the maximum rounds and what happens when the limit is reached. Loop nodes and For each nodes also bound their own loops.

- A **Review** node has **good** and **bad** exits. The reviewer ends its reply with one JSON block (`issues`, `summary`, `checklist`); only `critical` and `major` issues block, so a review that lists nits still takes the good exit. Severity aliases such as `blocker`/`p0`, `high`/`p1` and `nit` normalize, and a missing severity counts as major. The last usable JSON block wins. The verdict is also available as `{{nodes.<id>.outputs.verdict}}`; blocking issues are available as `outputs.issues`. Both exits must be connected, and a reply with neither JSON nor a verdict fails the node.
- **Router** picks one named route and exits through it. **Best of N** runs several answers and keeps the best.
- An **Approval** node pauses the run and opens a window with the full text. Approve passes the response on; Reject saves it as the note. Loop the reject exit to send the note back as feedback.
- An approval can also declare an **Answer form**: fields the person fills in before the run continues. A field can be free text, a number, a checkbox, one or several choices, a slider, a date, a file path, or a note shown without an answer. `showWhen` hides a field until another answer matches, and `defaultFrom` prefills it. Required fields, choices, ranges and dates are checked before the answers are published as `{{nodes.<id>.outputs.form}}`.
- From the phone companion app, an approval can be approved or denied and its answer form filled with typed controls that respect `showWhen` and prefills. The phone cannot edit the approval text or add a deny comment, and **required file fields must be set on the desktop to approve**; Deny remains available. The desktop rechecks the answers, so an invalid or incomplete form leaves the step waiting.
- **When rounds run out** on a loop wire chooses what happens at the budget: **Fail run** (the default), **Continue** through the other exit, or **Take exhausted exit**. Review, Router, Condition, For each and branching Script/Code nodes show an **exhausted** handle; Approval and Loop do not. An exhausted exit cannot loop back, and it must be connected when selected.
- **Continue one provider session across loop rounds** in Execution settings keeps one CLI conversation for that node. Later rounds send the **Continuation prompt** instead of the full prompt and skills, and **Rounds per session** (default 5) starts a fresh conversation after that many rounds. The provider must support sessions, Best of N and role reviewers never reuse one, and a conversation the provider no longer knows falls back to a fresh session for that round. A long conversation can cost more than a fresh prompt, so compare the node's token usage.

Role review nodes run several reviewers at once, each with its own focus, model, and effort; one blocking role blocks the node.

## Runs & retries

A run records every node's resolved input, final output, stdout/stderr, errors, token usage, and loop rounds. Select a run in **Run history** to inspect it; use the inspector's **Input** and **Output** tabs to read one node. Agent nodes record token usage (input, output, cache reads/writes, and cost when the CLI reports it); custom CLIs and runs stopped before the CLI reports usage show an estimate marked **≈**. The End node totals usage per provider across loop rounds and sub-workflows.

Each new run started from the app also writes a readable artifact folder beside its saved record: `manifest.json`, one Markdown file per producing node (a plan, a review, a script's output), and the source of Code nodes. The activity panel's **Files** tab opens a file or reveals the folder. Artifacts are a copy for reading; the run record stays authoritative, and sub-workflows nest their files under `sub-<node>/`.

The **Output** tab is a digest of each node's final result; **Live** shows the agent's activity as it streams, with errors kept visible. **View raw event log** switches the Output tab to the exact stored records (JSONL) — the newest 5,000 kept, which may not be the complete history. While you follow the tail of Output, Live, or the raw log, new content scrolls into view by itself. Scroll up with the wheel, keyboard, touch, or scrollbar and following pauses, leaving what you are reading in place; **Jump to latest** resumes it. Each tab keeps its own position per run.

If a node fails, **Retry** re-runs it with the saved upstream context instead of starting the workflow again. Successful nodes whose output was reused are labelled. A retry uses the node's current settings, so a provider or command repair applies immediately. Saved answers live with the run record — including the full contents read for a `{{fileRead}}` — and retry reuses them; schedules save the picked path and read the file fresh on every fire.

### Run history

The activity panel's **Run history** tab lists every run in the current project, across its workflows, showing each run's workflow, status (running, succeeded, failed, cancelled), and start time. Click a run to load its saved inputs, outputs, stdout/stderr, token usage, and loop rounds into the activity panel and inspector. The current run is highlighted. A running run shows a **cancel** button; cancelling stops the run and terminates its process group. Runs from other projects are not listed here — they stay visible in the header's running list and notifications.

### Safety and stopping a run

Orc is not a sandbox: agents and scripts run with your user permissions and can change files in the project folder. Pick a permission mode that matches the work, and review what a workflow will run before starting it. Arguments are passed as separate argv entries, never through a shell.

**Stop workflow** cancels the run and terminates its active process group. Stopping one node from Node details pauses the run at that node and offers **Start again**, which reruns it as a fresh attempt. Quitting Orc cancels active runs and waits for them to save final state; a run left running by a crash is marked failed on the next start. A run that is still going picks up saved config edits before the next node starts, but the graph structure and project folder stay frozen on the run snapshot.

**Running workflows** in the header shows runs that are still going, including runs in other workflows and projects. Waiting approvals notify you and can be reviewed from the header.

## Automations

An automation starts a saved workflow on a time rule without pressing **Run**. Add one from **Workflow settings → Schedule** for the workflow you have open, or from the **Automations** destination in the left sidebar to see and create schedules across projects. One schedule is allowed per workflow instance.

### Setting up a schedule

1. Save the workflow first. A schedule points at the saved document, so **Workflow settings → Schedule** shows **Open a saved workflow to schedule it** until the workflow exists on disk. From the sidebar, press **New automation**, then choose the workflow under **Workflow** (listed as project · workflow).
2. Keep the default **Title** (the workflow name) or rename it for the job.
3. Choose a **Repeat** rule:
   - **Once, after a delay** — one run after the number of **Minutes** shown, counted from when you save the rule.
   - **Once, at a specific time** — one run at **Date and time**, entered in your local time.
   - **Every N minutes** — a repeating run at the **Minutes** interval (at least 1).
   - **Every day** — a run at **Time** on the 24-hour clock, in the chosen **Time zone**.
   - **Every week** — the same, on the selected **Days**.
4. Keep **Enabled** checked to arm the schedule now, or clear it to save it paused.
5. Press **Create schedule** the first time, or **Save schedule** when editing. The preview above the buttons shows the resolved **Next run**.

Daily and weekly rules store an explicit **Time zone** (the field suggests your local zone), so a daylight-saving change does not silently shift the run. If the workflow has `{{ask}}`, `{{fileRead}}`, `{{filePath}}` or a `{{chooseOne}}`/`{{chooseMany}}` input, fill them in the form (a file input picks its file with the picker, a choice input shows its options): the answers are saved with the schedule and applied on every fire, so a `{{fileRead}}` input re-reads its saved path each time it fires.

### Managing schedules

The **Automations** pane lists every schedule with its rule, next occurrence, last result, and the reason a run was skipped. **Run now** starts it immediately (even while paused); **Pause** and **Resume** change whether the clock fires it; **Edit** reopens the form; the trash button deletes the schedule while keeping runs already in history. The **Schedule** tab offers **Add schedule** when the workflow has none, and **Run now** or **Delete** for the one it has.

Editing only the title or the run-input answers keeps the committed next occurrence; changing the rule re-arms it from the moment you save. The saved workflow is what a run executes, so save canvas edits before the next fire. Removing the workflow or its project disables its schedule instead of deleting it, with the reason shown in the list.

### When schedules fire

Orc checks schedules about once a minute. Automations run only while Orc is open. A scheduled run is a normal run: it appears in Run history, activity, notifications, and the header's running list, and it can wait for approval. Missed repeating runs are coalesced: at startup, an occurrence due within the last 24 hours fires at most once, then the rule advances from the current time, and older misses are skipped. A one-shot rule retires after it fires. If the workflow is already running when the schedule fires, that tick is skipped and the reason appears in the Automations list.

### HTTP webhooks

A webhook trigger starts a saved workflow on demand — no schedule, no click. Orc serves a small loopback HTTP endpoint; each accepted `POST` runs the workflow.

- **Endpoint** — `POST /webhooks/<id>`, where `<id>` is the trigger's own id. The server binds 127.0.0.1 only (never a network interface), on port **8797** by default; the `ORC_WEBHOOK_PORT` environment variable overrides it.
- **Auth** — each trigger carries a token (24 random bytes, hex, 192 bits). Accepted as `Authorization: Bearer <token>` or as an `x-orc-token: <token>` header. A wrong, missing or mismatched token answers **401**; a non-POST method answers **405**; an unknown or inactive id answers **404**; a body over 64 KB answers **413**; invalid JSON, a non-object body, or an answer value that is not a string, number or boolean answers **400**. Inactive triggers respond like unknown ones on purpose, so the endpoint does not reveal which ids exist.
- **Body** — either `{"answers": {"key": "value"}}` or a bare `{"key": "value"}` map. Each named answer is coerced to a string — numbers and booleans pass through as strings, while a null, object, or array value is rejected with a **400** — and the answers are merged over the workflow's own ask defaults.
- **Response** — **200** with `{"runId": "…"}` on success, so the caller can follow the run. A workflow that is already running answers **409**; a workflow that no longer exists answers **409** and the trigger is marked inactive for inspection. A failure to start answers **500** with the error message.
- The trigger is saved with an auto-generated id (`hook-<uuid>`). Editing a trigger keeps its id and token, except the explicit **rotate token** option, which regenerates only the token; `createdAt`, `lastRun` and `skipReason` survive an edit.

### Companion app

The optional companion app on your phone connects to Orc over your local Wi-Fi/LAN while Orc is open. It shows active and recent runs (with a disconnected banner and last-seen time while it retries), the node timeline and node logs (inputs, outputs and the log tail can be copied to the clipboard), lets you start saved workflows, cancel a running run from its detail screen, and approve or deny waiting approvals. Settings also lets you pair a different desktop without forgetting first and opt into local run notifications for waiting approvals and finished runs.

1. Put the phone and this computer on the same trusted Wi-Fi/LAN and keep Orc open.
2. Open **Preferences → Companion** and turn on **Allow companion apps on the LAN**. Companion mode is off by default and binds a LAN HTTP listener; turning it on shows the exposure warning. The port (default **8798**, override with `ORC_COMPANION_PORT` before launch) is read-only here and applies after restarting Orc.
3. Choose **Connect device** in **Companion** to open the pairing QR dialog, then allow camera access in the phone app and scan the code in that dialog. Pairing is QR-only — there is no manual host/port or code entry. A pairing code is single-use, expires after 10 minutes, and is invalidated after five failed attempts; use **Regenerate code** in the dialog if it expired or was already scanned.
4. If camera permission is denied, the app explains how to open system Settings to grant it. The QR must be regenerated if it expires; there is no hidden fallback.
5. **Runs** refreshes active runs every couple of seconds and recent runs less often. When the desktop cannot be reached, a disconnected banner shows the host, when it was last seen, and that polling is retrying. Any run waiting for an approval shows a **Waiting for your approval** banner; tap it to open the node sheet, fill the form if present (required file fields show “set on desktop” and block Approve on the phone), then **Approve** or **Deny**. The form is rechecked on the desktop; a rejected form leaves the step waiting and shows the reason. There is no approval text editing or deny comment on the phone.
6. **Run detail** shows the node timeline and node sheet. Running runs have a **Cancel run** button with a confirmation step; canceling stops the run on the desktop and keeps finished node results. Node inputs, outputs and the log tail have a **Copy** action with **Copied** feedback.
7. **Workflows** lists projects and workflows. Tap one to fill its run inputs: choice questions show option pickers, and `{{fileRead}}`/`{{filePath}}` inputs show a “set on desktop” hint and start blank. If the workflow is already running, Orc rejects the duplicate start and the sheet says so.
8. **Settings** shows the paired host, port, and label, checks the connection, has **Pair a different desktop** (confirms, revokes the old session when reachable, clears the phone session, and returns to the QR scanner), and has **Forget this device**. Forget revokes the session on Orc when reachable and always removes it from the phone; if Orc is unreachable, the app explains that the token stays valid until revoked on the desktop and offers retry or forgetting the phone's copy only. **Run notifications** is an optional local-first toggle: it asks for system notification permission and posts phone-local alerts for waiting approvals and runs that finish. If permission is revoked or missing, alerts pause without consuming the transition and Settings shows a warning; allowing permission again resumes with those alerts. There is no hosted push service; while the app is closed, checks run only when iOS/Android schedules background refresh (at most roughly every 15 minutes, often delayed or skipped by the OS), and network/API errors end a background check quietly while local faults report failure.
9. In Orc, **Paired devices** lists labels, last-seen times, and **Revoke** buttons. Turning **Allow companion apps on the LAN** off stops the listener but keeps paired tokens dormant — **disable is not revoke**. Re-enabling issues a fresh pairing code (the old code and QR are rejected) while previously paired devices resume. Revoke removes a device's token permanently.

**Security:** Companion mode uses plain HTTP on your local network with no TLS in the MVP and no CORS headers. Use it only on Wi-Fi you trust; use a VPN or tailnet for anything beyond that. A paired device's session token grants access to the run data the API exposes, including run snapshots, node inputs/outputs (such as `{{fileRead}}` contents and ask answers), and logs. Tokens are stored hashed on the desktop (`companion-devices.json`, owner-only where supported) and in the phone's secure store, never logged, and never shown in the desktop device list. The session is readable by the phone's background notification check while the device is locked after its first unlock. IPv4 LAN addresses are required for pairing; there is no remote push service.

## Providers & models

A provider is a CLI that Orc starts for an agent node. Built-in providers are configured in **Preferences → Providers**; custom CLIs can be added there too. A provider defines its command, models, thinking levels, permission modes, arguments, environment, and whether it supports sessions.

A node without its own provider uses the default on **Workflow settings → Provider**. If the workflow names none, Orc uses the first enabled provider. Workflow defaults can also set model and thinking; node choices override them. Otherwise model precedence is the provider's first model, then its legacy default, then the CLI's own default. Permission mode is the node's choice, then the provider's default, then the CLI's choice.

Switching a node's provider clears its model and permission mode when they belong to the previous CLI. The inspector reports an incompatible permission or argument immediately.

### Choosing an inference provider in Pi, OMP, OpenCode and Hermes

These CLIs can talk to several inference providers. Orc starts them with a fixed argument template, so the inference provider is not a separate Orc setting: add its CLI flags yourself under **Preferences → Providers → Extra arguments (one per line)**.

Each line becomes exactly one argument. Put a flag and its value on separate lines:

```
--provider
provider-id
```

Replace `provider-id` with the name your CLI uses (for example `openrouter`, `anthropic` or `openai`). Writing `--provider provider-id` on one line passes a single argument, which the CLI rejects, and quotes are not needed around either line. Extra arguments are added to every call of this provider, including nodes that use it through the workflow default.

- **Pi and OMP** — `--provider` only selects where the model is looked up, so also choose a model on the node or list one under **Models** (the first entry is the default). Orc then adds the matching `--model` argument.
- **Hermes** — `--provider` accepts a built-in provider name or one defined under `providers:` in your Hermes `config.yaml`.
- **OpenCode** — there is no `--provider` flag; the provider is part of the model id. Put the full id (such as `provider/model`) under **Models** instead, and Orc passes it as `--model` (or, over ACP, as `session/set_model` once the session starts).

### Agent Client Protocol (ACP)

ACP is an optional way to run a provider: instead of starting one CLI process per agent turn and parsing its output, Orc acts as an ACP client and talks to the agent over stdio. Existing CLI integrations are unchanged, and nothing switches to ACP on its own.

In **Preferences → Providers**, a provider that has an ACP integration shows an **ACP** tab. Its **Execution** choice controls how that provider runs:

- **CLI (existing)** — the current one-shot process. This is the default, including for older saved providers.
- **ACP** — start the provider through ACP. If its command is missing, validation stops the run and names the command instead of silently falling back.
- **Auto (ACP if available)** — use ACP only when its command is installed; otherwise keep the existing CLI path.

The tab shows the **ACP command**, its arguments (one per line, never run through a shell), and a **Check** action that reports whether the command is present. Its notes explain the native-versus-adapter setup, the permission default, and how authentication and session reuse work. OpenCode and Freehand speak ACP natively (`opencode acp`, `freehand acp`); Codex, Claude Code, and Pi use an adapter package. **Install ACP adapter** downloads that package into Orc's own data folder: the copy is private to Orc, not on your PATH or in global npm, and Orc launches it directly with Node (including on Windows). Orc never installs an adapter for a provider that already speaks ACP.

Workflow runs cannot ask you mid-turn, so **Tool permissions** defaults to **Reject**. Choose **Allow** only when you accept that the agent's tool calls run unattended. If the agent reports that it needs authentication, authenticate it in its own CLI and run again. ACP sessions are named by the agent; enable **Reuse session** on a looping node to continue one through `session/load` or `session/resume` when the agent supports it.

## Skills

A skill is reusable Markdown instructions. Attach one to a node by dragging it from the **Skills library** onto the node card, or by choosing **Attach skill** in the inspector. Attached skills are appended after the prompt and hints.

Skills can be created, edited, imported, exported, duplicated, and reset to their built-in text. A skill attached to a reference-only node is labelled **Reference only** because that node does not start a process.

Skill instructions are inserted literally, so placeholders inside them are not expanded, and a skill cannot install tools or load files it references. Editing a skill affects future runs; a run snapshot keeps the exact definitions it started with.

## Preferences & updates

The bottom of the left rail opens **Preferences**, with six tabs: **General**, **Providers**, **Appearance**, **Interface**, **Companion**, and **Support**.

- **General → Updates** — packaged builds check GitHub at startup and every six hours and download new versions in the background. Restart when you are ready to install one. Turn off **Automatically check for updates** to keep manual checks only; development builds never check automatically. The first launch of a newly installed version shows that release’s description as rendered Markdown in a one-time **What’s new** dialog. Close hides it without losing it: **Orc → Changelog...** opens the same dialog again. Notes are kept from the download or the last read; if they were not captured, Orc reads them from the release through the GitHub access used for updates.
- **Appearance** — choose one light and one dark theme, then **Light**, **Dark**, or **Auto**. Auto follows the system appearance while Orc is open. Both theme choices are saved even when only one mode is active.
- **Interface** — choose the edge type and canvas chrome (background, minimap, controls). Turn on **Follow running node** to pan and zoom to a node when it starts running, once per turn (including each loop round). While a workflow run is active, a fourth canvas control button pans and zooms to the currently running node on demand (disabled when no node is running). Selecting a running node replaces **Delete** in the floating bar with **Stop**; after stopping, the bar offers **Start again** to resume only that node.
- **Providers** — configure the CLIs described under **Providers & models**. Provider drafts stay intact when switching tabs; **Save providers** commits them and closes Preferences.
- **Support** — links to the GitHub repository and optional sponsorship.

## Projects & storage

A project is a folder plus its workflows, runs, skills, and provider settings. Projects are saved by the app; a workflow file is only written when you save it. The project path is visible in the title bar. Removing a project deletes only its saved Orc record; the folder and its files stay, and active runs must finish or stop first.

Workflows, runs, and preferences are stored in the app's data directory. Exporting a workflow writes a JSON file that can be imported elsewhere; import accepts Orc and Wires JSON files. Exporting a skill writes Markdown with its metadata; a plain Markdown import takes its name from the filename and the whole text as instructions.

## Troubleshooting

- **A wire will not connect** — drag from a source handle to the target's left handle. Some nodes have no exit, and a node type that may appear only once cannot be added twice.
- **Validate reports a port problem** — an output port must exist on the source node; a wire carrying a port into one node must not duplicate another; every `{{in.<port>}}` must have a matching wire.
- **A provider call fails immediately** — check the provider command, arguments, permission mode, and whether the CLI is installed and signed in. The node's resolved input shows the exact command that was started.
- **A run is waiting** — open **Running workflows** in the header. An approval window can be reopened there. If the companion app is paired, the waiting run also shows an approval banner on the phone's Runs tab.
- **A template change is missing** — workflow nodes keep their own configuration. Use **Reset defaults** on the node or add a fresh template instance.
- **The canvas is crowded** — hide the library with the panel button in the title bar, resize the inspector, or use the zoom controls on the canvas.
