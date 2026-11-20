# Separate nodes from reusable skills

Nodes own task instructions and execution settings. Skills own reusable instructions and attach to any number of nodes via ordered IDs. Drag skills from a separate library onto nodes; show chips and inspector controls. Script and End attachments are reference only. Resolve live skill definitions at run start and preserve immutable run snapshots. Export referenced definitions; import conflicts as independent copies. No legacy migration required.

## Delivery
1. Introduce validated skills and node attachments; extract 25 bundled definitions.
2. Persist skills separately and expose validated IPC CRUD/sharing.
3. Apply ordered, literal skill instructions in one agent call; preserve run/retry snapshots.
4. Build searchable skill management UI.
5. Implement drag/drop, chips, inspector controls, and node-template defaults.
6. Make node/workflow exports portable and resolve import conflicts.
7. Update starter templates to instruction nodes with attachments.
8. Verify core tests, typecheck, build, Electron smoke and update docs.

## Defaults
Library edits affect future runs; active runs retain definitions. Missing active skills block execution; missing reference-only skills warn. Skill text does not interpolate Orc placeholders or enable tools. No duplicate attachments, no arbitrary count limit. Preserve pre-existing uncommitted edits.

## Baseline
2026-11-17: 67/69 tests pass. Existing failures: skill prompt source format and missing starter-template review gates. The working tree was clean at implementation start.

## Added requirement: editable built-in catalogs
Read built-in nodes, skills and workflows from src/core/data/nodes.json, skills.json and workflows.json. Workflow JSON owns graph topology and references node defaults via templateId, with optional per-node overrides. Validate all catalogs on load. Include these files in standalone packaging.

## Completed validation
87 tests pass; typecheck, production build, standalone packaging, source Electron smoke and packaged Electron smoke pass. See docs/validation.md for coverage and build warnings.

## Markdown skill storage
Skill metadata stays in JSON and references individual `skills/<skill-name>.md` instruction files. Custom skill text is stored as Markdown too. Individual skill imports/exports use `.md`, with optional Orc metadata frontmatter and literal body preservation. Plain Markdown imports use the filename as the name. Source and packaged Electron smoke verify actual file/dialog IPC behavior, including cancellation.
