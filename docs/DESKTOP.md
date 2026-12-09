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

### Temporary build-advisory acceptance

As of 2026-11-18, the latest `picomatch` (4.0.7) has no patched release for
[GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf).
The vulnerability is excessive regex backtracking when an attacker supplies
crafted glob patterns. npm reports it through Vite and electron-builder's
development dependency chains. Its suggested force fix downgrades major build
tools; it does not install a patched picomatch.

As of 2026-12-02, `tar` (7.x) has no patched release for the high-severity
advisories npm reports against **app-builder-lib** (e.g.
[GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm) and
[GHSA-3wwj-8j6r-q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339) and
[GHSA-9239-v992-p74f](https://github.com/advisories/GHSA-9239-v992-p74f) , [GHSA-5qxq-cgm8-6j7r](https://github.com/advisories/GHSA-5qxq-cgm8-6j7r) and
[GHSA-343g-5v7x-x325](https://github.com/advisories/GHSA-343g-5v7x-x325)).
The packaged runtime includes neither tar nor picomatch. Fixup upstream is
pending a tar **8.0.0** major release, which electron-builder does not yet
depend on. The acceptance verifies every affected tar node is development-only
and version 7.x in the lockfile.

For this build, patterns and archives come from the trusted checkout and build
configuration. The packaged runtime includes only the compiled app and zod, not
picomatch or tar. If you accept the residual risk of building with the
vulnerable glob matcher or tar, use the explicit option below. Build only a
trusted checkout with trusted glob configuration; do not accept attacker-supplied
patterns or archives during the build.

```sh
npm run audit:release -- --allow-known-build-advisory
npm run release -- --allow-known-build-advisory
# Noninteractive alternative:
npm run desktop:release -- 0.2.0 --allow-known-build-advisory
```

This does **not** fix the vulnerabilities. The option accepts only these exact
high-severity advisories for picomatch **4.0.7** and tar **7.x**, verifies every
affected package is development-only in the lockfile, and expires after
**2026-12-18 UTC**. Unknown high/critical advisories, runtime dependencies,
changed versions, incomplete audit responses, and an expired exception still
stop the release. Moderate findings remain visible in native `npm audit` and
keep the existing non-blocking policy. Remove the exception when upstream
provides patched releases. Commit and push any release-tool changes before
running a real release.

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
Orc shows **Show download**. Dismiss the notification to keep working; the
download remains available from Preferences. Failed checks/downloads can be
retried from the menu or Preferences. Quit Orc and replace the macOS app or run
the Windows installer when convenient. Installation is manual, as in Double
Agent. Projects, workflows, providers, and run history live in Electron's user
data directory, separately from the application bundle.

## Verification scope

Unit tests cover release prompts, version/asset selection, checksum validation,
cache reuse, incomplete downloads, update state transitions, and renderer IPC
URL restrictions. The release preview is exercised without publishing. Local
packaged smoke validation exercises the real Electron app. Testing an update
from an older installed version requires a published newer release and an
authenticated `gh` account with repository access.
