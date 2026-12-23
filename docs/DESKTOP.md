# Desktop releases and updates

Orc uses the release and update workflow from Double Agent, adapted to
`github.com/synapse/orc` and Orc's `main` branch.

## Build bundles locally

Use Node 24 or later, install dependencies with `npm ci`, then run:

```sh
npm run desktop:bundle          # macOS arm64 + Windows x64 + Linux x64 from an Apple Silicon Mac
npm run desktop:bundle -- --mac # macOS arm64 only
npm run desktop:bundle -- --win # Windows x64 only
npm run desktop:bundle -- --linux # Linux x64 AppImage only
npm run test:desktop            # exercise the packaged macOS app with isolated temporary data
```

The `release/` directory contains versioned macOS ZIP/DMG, Windows ZIP/EXE, and
Linux x64 AppImage files plus a `SHA256SUMS` manifest. Each bundle command writes
checksums for the targets it builds; a release builds all three targets
together. Linux x64 builds also run on Linux x64 hosts (macOS and Windows
bundles require Apple Silicon macOS). The existing
`npm run build:app` command still creates an app for the current OS/architecture.

macOS builds have an ad-hoc signature and are not notarized. Copy `Orc.app` to
Applications. If macOS blocks a downloaded copy, use the system's Open Anyway
control in Privacy & Security after verifying its source. On Windows x64, run
the EXE installer or extract the portable ZIP. On Linux x64, download the
AppImage and run it (it is a self-contained executable). Windows workflow execution has not been certified. Linux workflow execution has
not been certified either.

Agent CLIs must be installed and authenticated separately. End users do not
need Node or this checkout. Keep the same app identity (`dev.orc.app`, `Orc`)
when packaging so that existing projects and workflows remain available.

## Publish to GitHub

Install GitHub CLI (`gh`) and sign in:

```sh
gh auth login --hostname github.com
npm run release -- --dry-run
npm run release
```

The interactive command asks for a patch, minor, or major release, suggests a
version, and permits editing it. Enter `q` to cancel. For explicit versions, use:

```sh
npm run desktop:release -- patch --dry-run
npm run desktop:release -- 0.2.0
```

Publishing requires an Apple Silicon Mac, a clean `main` branch synchronized
with `origin/main`, and `origin` pointing to the configured Orc repository.
Linux x64 AppImage builds run on the same Apple Silicon Mac (and on Linux x64
hosts for `--linux` bundles).
The command validates repository access, rejects existing tags, runs type
checking/tests/build and a full `npm audit --json` with a high/critical gate, bumps `package.json`
and its lockfile, and builds all three platforms.
It then commits the version, creates an annotated `vX.Y.Z` tag, pushes branch
and tag atomically, uploads all six assets to a draft release, and publishes
it as latest only after uploading succeeds.

Audit findings at high severity or above stop publishing by default. The dry run
is available independently of audit/network access and changes no files,
commits, tags, or releases. Run `npm run audit:release` to check the gate alone.

### Build-advisory acceptance (resolved 2026-12-19)

`tar` 8.1.10 includes the upstream fixes for the high-severity tar advisories npm reported against
electron-builder's build tooling. electron-builder 26.18.0 still declares `tar ^7.5.7`, so
`package.json` overrides `tar` to 8.1.10 and the lockfile resolves only that patched release.
Native `npm audit` now reports 0 high and 0 critical findings. The former expiring
`--allow-known-build-advisory` path remains fail-closed for old lockfiles and is no longer needed.

Patterns and archives still come from the trusted checkout and build configuration. Do not accept
attacker-supplied glob patterns or archives during a build.

DMG creation and verification retry temporary resource-busy errors up to five
times; other errors still fail immediately. Failed packaging or packaged
validation restores the previous package files before the release commit,
provided those files have not been edited during preparation.

If a real release fails during the version bump, commit, or after pushing its tag, inspect
the local changes and the GitHub draft before retrying. The script deliberately
does not reset work, overwrite a tag, or publish incomplete uploads.

## Automatic updates

Packaged apps check GitHub ten seconds after launch and every six hours.
Linux builds use the same release feed; the AppImage is downloaded and the user
runs it manually. **Orc → Check for updates…** and **Preferences → General → Updates** allow
manual checks. Development and smoke builds never contact GitHub automatically.

Updates use the user's authenticated `gh` session, with no embedded token.
Only stable releases newer than the installed version are selected. Updates
support macOS arm64 ZIP and Windows x64 EXE; other architectures keep local
packaging support but cannot use this release feed.

Downloads run in the background and must match their SHA-256 checksum before
Orc shows **Show download**. The release description is retained with that
verified download. On the first launch of a newer installed version, Orc opens
a **What’s new** dialog with that release’s description rendered as Markdown;
**Orc → Changelog...** reopens the same dialog for the installed version, with
no update check or installation. If no description was retained, Orc fetches
it for the exact installed release using the same `gh` access. Dismiss the notification to keep working; the
download remains available from Preferences. Failed checks/downloads can be
retried from the menu or Preferences. Quit Orc and replace the macOS app or run
the Windows installer when convenient. Installation is manual, as in Double
Agent. Projects, workflows, providers, and run history live in Electron's user
data directory, separately from the application bundle.

## Verification scope

Unit tests cover release prompts, version/asset selection, release-description
capture, checksum validation, cache reuse, incomplete downloads, update state
transitions, changelog launch decisions, and renderer IPC URL restrictions. The release preview is exercised without publishing. Local
packaged smoke validation exercises the real Electron app. Testing an update
from an older installed version requires a published newer release and an
authenticated `gh` account with repository access.
