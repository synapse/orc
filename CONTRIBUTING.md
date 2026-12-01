# Contributing to Orc

Thanks for your interest in contributing. Orc is a small open-source project; contributions that are focused, well-scoped, and honest about their impact are the most useful.

## Ways to contribute

- Report bugs or unexpected behavior; before opening a PR for a behavior change, file an issue first
- Suggest features or improvements (issues, or design notes in the relevant planning docs)
- Ask questions and improve docs (typos, unclear steps, stale links)
- Fix bugs, add features, or harden the engine (the main case for pull requests)
- Improve tests, examples, or documentation

## Reporting a bug

Use the bug report template at [.github/ISSUE_TEMPLATE/bug_report.md](.github/ISSUE_TEMPLATE/bug_report.md) or open a GitHub issue. Include:

- What happened (observed behavior, ideally with the exact error message)
- What you expected
- Steps to reproduce (workflow, prompt, provider, OS)
- Environment: macOS/Windows, Node version, Orc version or commit hash

Session logs and run records are useful but must not contain secrets — redact anything personal.

## Suggesting a feature

Open a GitHub issue using the feature request template. Describe the problem you're solving, your use case, and any constraints you hit with the current behavior. Not every request will land; the issue is the place to align on scope before building.

## Asking questions

Use GitHub Issues for how-to questions. For security or data-exposure questions, see [SECURITY.md](SECURITY.md) instead — never post a vulnerability in a public issue.

## Before submitting a contribution

- Check existing issues and the planning docs in `tasks/` to avoid duplicated work.
- Read the relevant source files and the sections of the README that describe the behavior you're changing.
- Keep changes small and focused: one concern per PR.
- Include the motivation and impact in the PR description — what problem it solves and what changes for users.

## Development environment setup

```sh
npm install
npm run dev          # Vite + Electron with HMR
npm run typecheck    # both tsconfigs
npm test             # node:test suite
npm run check        # typecheck + tests + production build
```

Prerequisites: Node.js ≥ 24. Development runs TypeScript natively; no build step is required for iterating, but `npm run build:app` is what produces the standalone app.

## Repository conventions

- Engine code lives in `src/core/` with no UI or Electron imports. Keep it that way.
- The Electron main process lives in `src/main/`; the React UI in `src/renderer/`. Do not mirror app-logic handlers into `src/main/` (or browser-facing logic into `src/renderer/`) without an explicit maintainer decision.
- Data catalogs (agents, nodes, skills, workflows) live in `src/core/data/` as JSON + Markdown. Edit them before starting the app, then restart — invalid catalogs fail validation on startup.
- Protocol messages to renderer are zod-validated at the boundary in the server/main process. Add new handlers through the same path.
- UI primitives come from shadcn/ui; new screens compose them. `components.json` maps `@/` to `src/renderer`.

## Code style

No linter or formatter is configured. Match the surrounding style: TypeScript, pure functions in the core, no framework dependencies in `src/core/`, no invented dependencies. Do not commit `dist/`, `build/`, `release/`, `node_modules/`, or other generated output (all gitignored).

## Branches and commits

No enforced branch-naming or commit-message convention is documented yet. Keep commits small and imperative; include the why in the PR description, not just the diff.

## Pull request process

1. Fork / branch from `main`.
2. Make your change with matching tests and docs.
3. Run `npm run check` and fix anything it surfaces.
4. Open a PR using the PR template — summary, motivation, changes, testing performed, and documentation impact.
5. Small, focused PRs are easier to review and land.

## Testing requirements

- Add or update tests for behavior changes. Engine changes are tested against `tests/fixtures/fake-cli.mjs`.
- New features in the UI should be accompanied by behavior tests or a smoke-path check.
- Do not claim tests pass unless you ran them.

## Documentation contributions

Update `README.md`, `docs/`, or the in-app guide (`src/renderer/help.md`) when you change behavior, workflows, or how-to steps. Keep documentation grounded in the actual implementation — do not publish features that do not exist.

## Security considerations

- Do not commit secrets, `.env` files, tokens, or user data.
- Do not add dependencies that send data to third parties without an explicit maintainer decision.
- Do not bypass the zod validation at the protocol boundary.
- Report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## Code of conduct

TODO: MAINTAINER INPUT REQUIRED — no Code of Conduct exists in this repository yet. We recommend adding one (e.g. a Contributor Covenant style policy) before the project grows beyond a small team. Until it exists, the reasonable baseline is: be respectful, assume good intent, and keep discussions focused on the work.
