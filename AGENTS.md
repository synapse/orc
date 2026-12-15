# Agent instructions

## Testing requirements

Every feature or behavior change ships with a test; untested changes are not done.

- UI features (hotkeys, controls, panels, dialogs, layout): add a smoke test under `tests/` that exercises the feature's behavior or verifies the wiring end to end. Regex assertions over source are acceptable here when the behavior cannot run outside the app, but prefer testing extracted pure logic.
- Non-UI code (core engine, parsing, stores, CLI, utilities): add a unit test for every new or changed function-level behavior, importing the module directly. When logic lives inside a component or hook, extract it into a pure module (e.g. under `src/renderer/utils/`) so it is testable with `node --test`; do not reach for a DOM or React test environment.
- The app also has a real end-to-end harness: `src/main/smoke.ts` (run with `npm run smoke`) launches the Electron app and drives it with real key events, clicks, and DOM assertions. For user-facing flows that only work in the running app, extend that script instead of adding more source-regex tests.
- Run the focused tests plus `npm run typecheck` before finishing.
