# Nodes and skills
- [x] 1. Validated skill model and bundled definitions (verify source hashes/schema tests; no dependencies).
- [x] 2. Persistence and IPC (verify restart/CRUD tests; depends on 1).
- [x] Checkpoint: model/store tests and typecheck.
- [x] 3. Execution and immutable retry snapshots (verify fake-CLI integration tests; depends on 1–2).
- [x] Checkpoint: core tests and build.
- [x] 4. Searchable skills library/editor (verify Electron UI; depends on 2).
- [x] 5. Attachment controls and drag/drop (verify roundtrip, duplicate, ordering, keyboard and drop tests; depends on 3–4).
- [x] 6. Portable imports/exports (verify conflicts and headless tests; depends on 2–3).
- [x] 7. Instruction-based starter workflows (verify connected graphs/review gates; depends on 3,5).
- [x] Checkpoint: focused tests, typecheck, build.
- [x] 8. Full verification and docs (npm test, npm run typecheck, npm run build, npm run smoke; depends on 5–7).

- [x] 9. Editable JSON catalogs for nodes/workflows/skills (verify loading overrides, malformed edits, build packaging and Electron smoke).

- [x] 10. Store skill instructions in individual Markdown files and use Markdown for single-skill import/export (verify literal round-trips, custom persistence, packaging, and IPC dialogs).

- [x] 11. Update Plan & build with reviewed planning, a persistent task checklist, one-task implementation/review/fix, acceptance, and completion branching. Verify the final loop round, independent review decisions, feedback isolation, and importable workflow.

- [x] 12. Disable automatic CLI skills by default with provider opt-in, preserve attached Orc skills, and render rounded orthogonal connections with arrowheads. Verify CLI controls, prompt context, geometry, preferences, and packaged app.

- [x] 13. Load built-in providers and complete CLI invocation argument templates from an editable JSON array. Support additional CLI entries, preserve saved overrides, document the format, and verify tests, typecheck, packaging, and packaged smoke.

- [x] 14. Move permission choices and labels into providers.json; use them in provider defaults, node settings, and Codex repair/validation. Verify legacy settings, persistence, tests, typecheck, build, and packaged smoke.

- [x] 15. Add provider disable/re-enable and removal for built-ins/custom entries, persistent removal markers, restored defaults, node-choice filtering, execution validation, and empty states. Verify unit regressions, typecheck, standalone build, and packaged UI smoke.

- [x] 16. Fix squeezed provider Test/Duplicate/Reset/Remove buttons with content-based sizing and wrapping. Verify dimensions and overflow at four responsive sizes, typecheck, packaging, and packaged smoke.
