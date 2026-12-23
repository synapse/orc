# Patched `plist` compatibility package

Orc's Electron packaging tools still declare `plist` 3.x. Those versions are affected by
GHSA-rwwr-mcmf-whxp (uncontrolled recursion while parsing binary property lists); the fixed
`plist` 5.x line is ESM-only and has no default export. The tools use both
`import plist from "plist"` and CommonJS `require("plist")`, so replacing the package directly
breaks them.

This local package exposes the patched `plist` 5.2.2 functions as named exports, a default ESM
export, and a CommonJS API. `package.json` maps every `plist` dependency to this wrapper through
`overrides`; the root `@orc/plist` alias installs the actual patched package under a non-conflicting
name so the wrapper can import it. These are build-time dependencies only.

When the packaging tools support the patched package directly, remove the wrapper, the `plist`
override, and the `@orc/plist` alias. Until then, verify changes with `npm run audit:release`, the
compatibility tests, and a packaged build.
