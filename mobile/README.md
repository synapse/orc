# Orc Companion (mobile)

Expo / React Native app for pairing with Orc on your local network. It lists active and recent runs, shows the run timeline and node sheets with log tails, starts saved workflows, approves or denies waiting approvals, and forgets the device. It does not edit workflows, change run settings, send push notifications, or render the desktop canvas.

The app talks to Orc's LAN companion API (`src/core/companion-contract.ts`, mirrored to `mobile/src/contract.ts`). Orc serves that API only while **Companion mode** is turned on in **Automations → Companion** on the desktop.

## Requirements and setup

- Node.js ≥ 24 and npm (same as Orc).
- Desktop Orc running on the same Wi-Fi/LAN as the phone, with Companion mode on.
- For a phone build: Expo Go/dev build via `npm start` (`npm run android` / `npm run ios`), or a standalone/dev build from this directory. Use a dev or standalone build to verify the platform config below; Expo Go can differ in native network/camera configuration.
- For the optional iOS simulator smoke (macOS only): Xcode with an iPhone simulator runtime, CocoaPods (`pod`), Maestro CLI (Java 17+), and a LAN IPv4 interface on the Mac.

```sh
npm install                 # from the repo root
npm --prefix mobile install # installs Expo/React Native deps in mobile/

npm run mobile:typecheck    # tsc --noEmit in mobile/
npm run mobile:test         # node:test + tsx over mobile/tests/
node scripts/sync-companion-contract.mjs --check
npm run smoke:ios           # optional macOS simulator tandem smoke (from the repo root)
```

Useful while iterating from `mobile/`:

```sh
npm --prefix mobile start        # Expo dev server
npm --prefix mobile run android  # or ios
npm --prefix mobile run typecheck
npm --prefix mobile test
npm --prefix mobile run sync-contract
```

`mobile/src/contract.ts` is generated from `src/core/companion-contract.ts`; do not edit it by hand. Run `node scripts/sync-companion-contract.mjs` after changing the canonical contract. Root `tests/companion-contract*.test.ts` checks the mirror, zod version parity between root and mobile, and checks the sync script with `--check`.

## Platform configuration (LAN cleartext + camera)

The companion API is plain HTTP on the local network in this version. Real builds must deliberately allow that:

- **iOS** (`app.json` → `expo.ios.infoPlist`): `NSAppTransportSecurity.NSAllowsLocalNetworking = true` and `NSLocalNetworkUsageDescription` explaining LAN companion access. `expo-camera`'s config plugin supplies the camera usage string.
- **Android**: `expo-build-properties` sets `android.usesCleartextTraffic = true`, and the `expo-camera` plugin supplies the camera permission. Microphone/audio permission is disabled in the plugin config because the app only scans QR codes.
- The `expo-camera` plugin's `cameraPermission` explains scanning the desktop pairing QR code.

**Do not ship this app as a general-purpose internet client.** Cleartext LAN HTTP is enabled only for trusted local networks. There is no TLS in the MVP; for anything beyond trusted home/office Wi-Fi, use a VPN or tailnet. Verify on a real iOS and Android dev/standalone build that pairing and cleartext HTTP work and that the permission prompts/strings appear; Expo Go defaults alone are not proof of release behavior.

## Simulator smoke (tandem with Electron)

On macOS, `npm run smoke:ios` runs the app in an iOS simulator against the live companion server while the existing Electron smoke suite runs in the same process. The runner resolves an available iPhone simulator (prefers a booted one, or pass `-- --udid <udid>` / set `ORC_IOS_SIM_UDID`), builds the Release simulator app with `EXPO_PUBLIC_E2E_PAIRING=1`, resets the simulator app and keychain, installs the build, and runs the full Electron smoke with `ORC_IOS_SMOKE=1`. The first run generates the gitignored `mobile/ios` project with Expo prebuild (restoring the tracked `mobile/package.json`) and runs `pod install`. `MAESTRO_BIN` overrides the Maestro executable, and `npm run smoke:ios -- --headed` shows both the Electron window and Simulator.

The extra scenario seeds an **iOS smoke** project and drives two Maestro flows in `mobile/e2e/`:

- `ios-companion-runs.yaml` pairs the simulator with the desktop's ephemeral QR payload, starts the echo workflow with text/single-choice/multi-choice inputs and file hints, opens the node output, then starts the approval workflow, opens the **Needs attention** banner and submits a typed form (enum, multiselect, boolean, `showWhen`, note ignored) from the phone.
- `ios-companion-settings.yaml` relaunches the app to confirm the stored session survives, verifies Settings connection/device info, and forgets the device through the iOS confirmation alert.

After each flow the desktop scenario asserts the paired-device list, single-use pairing consumption, stored run inputs/outputs, approval decision/form values, and that forgetting removes only the simulator while leaving the other paired device intact. Companion mode is always turned back off. This requires a LAN IPv4 address because the simulator reaches the desktop over the companion HTTP listener.

Because the simulator has no camera for QR pairing, the smoke build enables a compile-time-gated seam: `orc://pair?payload=<encoded>` in `mobile/app/pair.tsx` only listens when `EXPO_PUBLIC_E2E_PAIRING === '1'` (`E2E_PAIRING_ENABLED` in `mobile/src/lib/qr.ts`), and the payload still goes through `parsePairingQr` and the same scan path as the camera. Production/dev builds without that env var ignore pairing deep links, and there is still no manual pairing entry. The simulator build keeps ad-hoc code signing so `expo-secure-store` can use the Keychain. Flow failures print Maestro's debug artifact folder under `~/.maestro/tests/`.

## Design language (desktop parity)

The app mirrors the desktop's neutral shadcn theme so both ends read as one product:

- **Tokens:** `mobile/src/theme.ts` holds light and dark palettes copied 1:1 from the desktop's neutral tokens in `src/renderer/styles.css` (`--background`, `--card`, `--secondary`, `--border`, `--foreground`, `--muted-foreground`, `--primary`, `--destructive`, `--success`, `--warning`, `--info`, `--ring`). `mobile/tests/theme.test.ts` parses the desktop CSS and fails if either palette drifts.
- **Themes:** `ThemeProvider` in `mobile/src/theme-context.tsx` follows the system appearance (`userInterfaceStyle: "automatic"`), like the desktop's Light/Dark/Auto preference. Components read colors through `useTheme()`; screens and components must not hard-code hex or rgb values (the parity test enforces this).
- **Shapes:** 6px control radii (desktop `rounded-md`), 12px card radii (`rounded-xl`), 4px spacing steps, and system sans with `Menlo`/`monospace` for logs and node types — the desktop's `--font-mono` stack.
- **Controls:** primary buttons are the desktop's `bg-primary text-primary-foreground` (near-black in light, near-white in dark), not an accent blue; secondary buttons use `--secondary`; destructive buttons use the `dark:bg-destructive/60` blend. Choice chips are square-ish `rounded-md` controls with a check mark when selected, matching the desktop's segmented/select states. Status chips are desktop badges (pill, tinted fill, dot + label).
- **Icons:** lucide (`lucide-react-native` + `react-native-svg`), the same icon family as the desktop's icon registry, used for tabs, back/close, approve/deny, checkbox marks, notices and empty states.

## Screens and behavior

- **Pair** — shown when no session is stored. Uses `expo-camera` to scan the QR code from Orc's **Automations → Companion** panel, posts the code with an optional sanitized device label to `POST /v1/pair`, and stores `{ baseUrl, sessionToken, deviceId, deviceLabel }` in `expo-secure-store`. No manual host/port or code entry. If camera permission is denied, the screen explains why the camera is needed and links to system Settings; the desktop QR must be regenerated if it expired.
- **Runs** — active runs refresh every 2 s, recent runs every 10 s while the app is foregrounded (`AppState` pauses timers in the background). Each active run with a waiting approval node (`waiting && kind !== 'stopped'`) gets a "Waiting for your approval" banner that deep-links to that node. Pull to refresh.
- **Run detail** — header (workflow, project, status, timing, run error) and vertical node timeline in the server-provided execution order. Tapping a node opens the node sheet with final record inputs/outputs, error text, node-scoped log tail, and truncation notice. The poll sends `sinceSeq` and reloads the returned tail (resetting the cursor) when the server truncates or a gap is detected; the local tail is capped at 5,000 events. Waiting approval nodes also show typed Approve/Deny controls (no response text or deny comment; required file fields show "set on desktop" and block Approve, Deny stays available; server 422 errors are shown without consuming the approval).
- **Workflows** — projects and workflows from the desktop. Tap a workflow to load its `findAskDefinitions` form: text inputs, single/multi choice pickers, read-only "set on desktop" hints for `{{fileRead}}`/`{{filePath}}` (left blank and tolerated by the desktop). No defaults are prefilled. Starting a workflow already running shows Orc's error and keeps the sheet open; success opens the new run detail.
- **Settings** — connection info (host, port, device label), server check/retry, and **Forget this device**. Forget asks for confirmation, calls `DELETE /v1/session` when reachable, then always clears SecureStore. If Orc cannot be reached, the app explains that the token may remain valid until revoked from the desktop and offers **Retry revocation** or **Forget on this phone only**. A 401 from any request clears the local session and returns to Pair with a re-pair explanation.

Pure logic lives in `mobile/src/lib/` with no React Native imports so it can be unit tested with `node:test` + `tsx` (`npm run mobile:test`): URL/QR parsing, session serialization, API error mapping, polling/gap/truncation reduction, time formatting, waiting helpers, approval form state/validation, and run-start form state.

## Security notes

- **QR-only pairing.** No manual host, port, or pairing-code entry. The desktop code is 128-bit, single-use, in-memory, expires after 10 minutes, and is attempt-limited; the old QR is rejected after pairing or regenerate.
- **Token storage.** The session token lives only in `expo-secure-store` (Keychain/Keystore-backed) under `orc.companion.session.v1`; never AsyncStorage, never logs. The app never logs request bodies, authorization headers, pairing codes, tokens, or QR payloads.
- **Transport.** LAN HTTP, no TLS, no CORS headers on the Orc server. Anyone who obtains a valid session token can read the API's run data: snapshots, node inputs/outputs (including `{{fileRead}}` contents and ask answers), and logs. Pair only on trusted networks; use a VPN/tailnet beyond that.
- **Revocation.** Disabling Companion mode on the desktop stops the listener but keeps paired tokens dormant (disable ≠ revoke). Revoking a device on the desktop or forgetting it on the phone removes/invalidates its token. Re-enabling issues a fresh pairing code while dormant tokens resume.
- **Scope.** No workflow editing, push notifications, WebSockets, mDNS, relay, TLS, or approval text/deny comments. IPv4 hosts only.

## Manual checklist (real desktop + dev/standalone build)

The simulator smoke above automates the core pair, run-start, approval, Settings/relaunch and Forget path on a macOS simulator. Run this checklist against the desktop app and a real device/dev build for camera, permissions and other device-specific behavior.

- [ ] **Pairing:** enable Companion mode on desktop (confirm LAN-exposure warning); QR appears; scan with the phone; device appears in Paired devices with label/last-seen and no token/hash. Verify the QR/pairing code disappears or is rejected on a second use.
- [ ] **Regenerate:** click Regenerate; old QR is rejected, new QR pairs.
- [ ] **Camera permission denied:** deny camera permission; the Pair screen explains how to grant it and opens system Settings; no manual entry/dead end; regenerating after expiry works once permission is granted.
- [ ] **Live watch:** start a run from desktop; it appears under Active runs within 2 s; open the run detail, watch timeline/log tail update; background the app and confirm polling pauses, foreground and confirm it resumes.
- [ ] **Run detail:** node sheet shows inputs/outputs, error text for failed nodes, server-order timeline, node-scoped logs. Generate >5,000 events or otherwise exercise the tail cap; truncation notice shows and polling recovers with `earliestSeq`/cursor without skipping or duplicating.
- [ ] **Approve/Deny:** trigger an approval node; Runs shows "Waiting for your approval"; banner opens the node sheet. Approve/deny advances the run. On a form approval, verify enum/multiselect/boolean/number/slider/date/string controls, note callout, `showWhen`, prefilled values, and client-side required/type errors. Submit an invalid form (or use a client that bypasses checks) and verify the server 422 message appears and the node stays waiting. Confirm there is no response text editor or deny comment field.
- [ ] **File-field hint:** run-start `{{fileRead}}`/`{{filePath}}` asks show read-only "set on desktop" hints; start succeeds with them blank. On an approval form, a required empty file field shows "set on desktop" and disables Approve while Deny stays enabled; a prefilled file path displays and allows Approve.
- [ ] **Run start:** open Workflows, start a workflow with text/choice inputs; it navigates to the new run detail. Start the same workflow again while active and confirm the "already running" error appears and no duplicate run starts.
- [ ] **Forget / self-revoke:** with desktop reachable, Forget revokes the device (list updates) and returns the phone to Pair. With desktop unreachable, Forget shows the token-may-remain-valid explanation and offers Retry revocation and Forget on this phone only; local-only forget clears SecureStore. Revoking the device on desktop causes the phone's next request to return to Pair with the re-pair explanation.
- [ ] **Disable vs revoke:** turn Companion mode off; listener stops. Turn it back on; old QR/code is rejected, a fresh code works, and the already-paired phone resumes without re-pairing. Revoke the phone; it is rejected.
- [ ] **Platform build:** on a standalone/dev build (not only Expo Go), verify iOS local-network permission/ATS and Android cleartext HTTP allow pairing and API calls, and camera permission strings match the configured copy.
