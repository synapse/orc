# Orc Companion (mobile)

Expo / React Native app for pairing with Orc on your local network. It lists active and recent runs (with a disconnected/retrying banner when the desktop is unreachable), shows the run timeline and node sheets with copyable inputs/outputs/log tails, starts saved workflows, cancels a running run, approves or denies waiting approvals, supports local-first run notifications, pairs a different desktop without forgetting first, and forgets the device. It does not edit workflows, change run settings, use a hosted push service, or render the desktop canvas.

The app talks to Orc's LAN companion API (`src/core/companion-contract.ts`, mirrored to `mobile/src/contract.ts`). Orc serves that API only while **Companion mode** is turned on in **Preferences → Companion** on the desktop; the pairing QR appears in the **Connect device** dialog.

## Requirements and setup

- Node.js ≥ 24 and npm (same as Orc).
- Desktop Orc running on the same Wi-Fi/LAN as the phone, with Companion mode on.
- For a phone build: Expo Go/dev build via `npm start` (`npm run android` / `npm run ios`), or a standalone/dev build from this directory. Use a dev or standalone build to verify the platform config below; Expo Go can differ in native network/camera configuration.
- For the optional iOS simulator smoke (macOS only): Xcode with an iPhone simulator runtime, CocoaPods (`pod`), Maestro CLI (Java 17+), and a LAN IPv4 interface on the Mac.
- For the optional Android emulator/device smoke: Android SDK with `platform-tools` and `emulator` (`ANDROID_HOME` or `~/Library/Android/sdk`), a JDK 17+ (21 tested), an AVD with Google APIs, Maestro CLI, and a LAN IPv4 interface on the host.

```sh
npm install                 # from the repo root
npm --prefix mobile install # installs Expo/React Native deps in mobile/

npm run mobile:typecheck    # tsc --noEmit in mobile/
npm run mobile:test         # node:test + tsx over mobile/tests/
node scripts/sync-companion-contract.mjs --check
npm run mobile:assets       # regenerate icon/splash/notification assets from assets/icons/orc-1024.png
npm run smoke:ios           # optional macOS simulator tandem smoke (from the repo root)
npm run smoke:android       # optional Android emulator/device tandem smoke (from the repo root)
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

## Building and installing on a phone or tablet

`npm --prefix mobile start` (or `npm --prefix mobile run ios` / `npm --prefix mobile run android`) opens the app through the Expo dev server, including in Expo Go. Expo Go is fine for UI iteration, but it does not prove this project's native setup: LAN cleartext policy, camera/notification permissions, icons/splash, local notifications/background refresh, and the `orc://` URL scheme are generated from `app.json`. Use a dev or standalone build on a physical device to verify those.

Both `mobile/ios` and `mobile/android` are gitignored generated projects. Generate or refresh them with Expo prebuild whenever `app.json`, native dependencies, or plugins change:

```sh
npm --prefix mobile install
cd mobile
npx expo prebuild --platform ios --no-install       # or --platform android
```

Prebuild can rewrite tracked files such as `package.json` and `tsconfig.json`; inspect `git diff` and restore unrelated changes before committing. The smoke runners snapshot and restore those files automatically.

### Local device build

- **iOS (macOS + Xcode + CocoaPods):** from `mobile/`, `npx expo run:ios --device` builds and installs a development build on a connected iPhone/iPad. A signing team is required; open `mobile/ios/OrcCompanion.xcworkspace` if you prefer to select the device and team in Xcode. For a release build, use the Release configuration (`npx expo run:ios --configuration Release --device`, or archive the workspace in Xcode).
- **Android (Android Studio/SDK + JDK 17+):** `npx expo run:android --device` installs a development build on a USB-connected device with USB debugging enabled, or on a running emulator. `npx expo run:android --variant release --device` builds the release variant. For distribution, configure your own signing config/keystore in the generated Gradle project. The Android smoke runner builds `app-release.apk` with `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` and installs it with `adb install -r -g`.

Do not set `EXPO_PUBLIC_E2E_PAIRING=1` for normal builds. That compile-time flag enables the `orc://pair?...` deep-link test seam used only by the simulator/emulator smokes; without it, dev and production builds ignore pairing deep links and pair only through the camera.

This repository does not configure EAS Build or app-store credentials. For cloud builds or store submission later, configure EAS with your Expo account and signing credentials and use `eas build` in place of the local native steps.

## Platform configuration (LAN cleartext, camera, assets, notifications)

The companion API is plain HTTP on the local network in this version. Real builds must deliberately allow that:

- **iOS** (`app.json` → `expo.ios.infoPlist`): `NSAppTransportSecurity.NSAllowsLocalNetworking = true` and `NSLocalNetworkUsageDescription` explaining LAN companion access. `expo-camera`'s config plugin supplies the camera usage string.
- **Android**: `expo-build-properties` sets `android.usesCleartextTraffic = true`, and the `expo-camera` plugin supplies the camera permission. Microphone/audio permission is disabled in the plugin config because the app only scans QR codes. Android 13+ asks for `POST_NOTIFICATIONS` when notifications are enabled.
- **Assets:** `npm run mobile:assets` (`scripts/generate-mobile-assets.mjs`) derives `mobile/assets/icon.png` (opaque 1024×1024 for iOS), `adaptive-icon.png`, `splash-icon.png`, and the white-on-transparent 96×96 `notification-icon.png` from the desktop master art `assets/icons/orc-1024.png`. `app.json` points `icon`, `android.adaptiveIcon`, the `expo-splash-screen` plugin (light/dark backgrounds), and the `expo-notifications` plugin (Android icon/color/default channel `orc-alerts`) at those files. The master art carries alpha, so the generator flattens edge colors for the opaque app icon.
- **Local notifications (not push):** `expo-notifications` posts on-device alerts only (`enableRemoteNotifications: false`, no APNs/FCM/hosted service). The Android channel is `orc-alerts` (HIGH importance); the shared foreground handler shows banners/list entries with sound. `expo-background-task` registers a best-effort background refresh (minimum interval 15 minutes) that polls `/v1/runs?status=all` over LAN and compares the snapshot against a small SecureStore alert state. The OS decides when/if background tasks run, and iOS simulators/restricted devices may skip them; the in-app toggle still works while the phone is open. The stored session uses `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` so the background task can read it while the phone is locked after the first unlock; tokens never sync to other devices.
- **expo-camera strings:** the plugin's `cameraPermission` explains scanning the desktop pairing QR code.

**Do not ship this app as a general-purpose internet client.** Cleartext LAN HTTP is enabled only for trusted local networks. There is no TLS in the MVP; for anything beyond trusted home/office Wi-Fi, use a VPN or tailnet. Verify on a real iOS and Android dev/standalone build that pairing, cleartext HTTP, camera/notification permissions, icons/splash and local notifications work; Expo Go defaults alone are not proof of release behavior.

## Device smoke (tandem with Electron)

Both platforms use the same shared Maestro flows in `mobile/e2e/` and the same scenario in `e2e/mobile-companion.e2e.ts` against the live companion server while the existing Electron smoke suite runs in the same process. The scenario seeds platform-named smoke projects (`iOS smoke` / `Android smoke`) with echo, cancel (a 30s sleep node), and form-approval workflows. Device label and task text are flow parameters (`ORC_DEVICE_LABEL`, `ORC_TASK_TEXT`) so the flows stay platform-agnostic. The workflow ids remain `ios-smoke-echo` / `ios-smoke-approval` / `ios-smoke-cancel` to keep the established `workflow-row-*`, `run-ask-*`, and `run-node-*` testIDs stable.

The flows cover:

- `ios-companion-runs.yaml` — pairs via the desktop's ephemeral QR payload, starts the echo workflow with text/single-choice/multi-choice inputs and file hints, opens the node output and taps **Copy** to see **Copied** feedback, starts the cancel workflow and cancels it through the **Cancel this run?** confirmation, then starts the approval workflow, opens the **Needs attention** banner and submits the typed form (enum, multiselect, boolean, `showWhen`, note ignored).
- `ios-companion-offline.yaml` — launches with the companion listener stopped and checks the Runs **Disconnected from …** banner and **No answer yet. Retrying…** line.
- `ios-companion-settings.yaml` — after the listener returns, confirms the stored session reconnects, verifies Settings connection/device info, toggles **Run notifications** on (dismissing the system prompt when shown, then checking the background-refresh note) and off, then chooses **Pair a different desktop** and confirms it returns to Pair.
- `ios-companion-repair.yaml` — pairs again with a freshly regenerated `window.orc.regenerateCompanionCode()` deep link, confirms the new session reaches the desktop, and verifies it in Settings.
- `ios-companion-forget.yaml` — relaunches, opens Settings and forgets the device through the confirmation alert.

After each flow the desktop scenario asserts the paired-device list, single-use pairing consumption, revoke on pair-different, fresh-code re-pair, stored run inputs/outputs, cancel status, approval decision/form values, and that forgetting removes only the phone while leaving other paired devices intact. Companion mode is always turned back off. This requires a LAN IPv4 address because the simulator/emulator reaches the desktop over the companion HTTP listener.

### iOS simulator

On macOS, `npm run smoke:ios` runs the app in an iOS simulator. The runner resolves an available iPhone simulator (prefers a booted one, or pass `-- --udid <udid>` / set `ORC_IOS_SIM_UDID`), builds the Release simulator app with `EXPO_PUBLIC_E2E_PAIRING=1`, resets the simulator app and keychain, installs the build, and runs the full Electron smoke with `ORC_IOS_SMOKE=1`. The first run generates the gitignored `mobile/ios` project with Expo prebuild (restoring tracked `mobile/package.json`/`tsconfig.json`) and runs `pod install`; app.json changes trigger a fresh prebuild via `mobile/ios/.orc-app-json-sha256`. `MAESTRO_BIN` overrides the Maestro executable, and `npm run smoke:ios -- --headed` shows both the Electron window and Simulator. The simulator build keeps ad-hoc code signing so `expo-secure-store` can use the Keychain.

### Android emulator or device

`npm run smoke:android` mirrors the iOS flow: it generates `mobile/android` with Expo prebuild when missing or stale (`mobile/android/.orc-app-json-sha256`, restoring tracked `mobile/package.json`/`tsconfig.json`), builds `app-release.apk` with Gradle (`assembleRelease`; `ORC_ANDROID_ARCHITECTURES` defaults to `arm64-v8a`, matching Apple Silicon emulators), boots an AVD headlessly (or uses a connected emulator/device), uninstalls any old app, installs with `adb install -r -g`, grants camera and notification permissions, and runs the Electron smoke with `ORC_ANDROID_SMOKE=1`, `ORC_ANDROID_SERIAL`, and `MAESTRO_BIN`. Options: `--avd <name>` / `ORC_ANDROID_AVD`, `--serial <id>` / `ORC_ANDROID_SERIAL`, `--headed` to show both Electron and the emulator window. The runner needs `ANDROID_HOME` (or the default SDK paths) with `platform-tools` and `emulator`, plus a JDK 17+. Gradle's first build takes several minutes; later builds reuse the cache and generated project.

### Pairing test seam

Because the simulator/emulator has no camera aimed at a QR code, smoke builds enable a compile-time-gated seam: `orc://pair?payload=<encoded>` in `mobile/app/pair.tsx` only listens when `EXPO_PUBLIC_E2E_PAIRING === '1'` (`E2E_PAIRING_ENABLED` in `mobile/src/lib/qr.ts`), and the payload still goes through `parsePairingQr` and the same scan path as the camera. Production/dev builds without that env var ignore pairing deep links, and there is still no manual pairing entry. Flow failures print Maestro's debug artifact folder under `~/.maestro/tests/`.

## Design language (desktop parity)

The app mirrors the desktop's neutral shadcn theme so both ends read as one product:

- **Tokens:** `mobile/src/theme.ts` holds light and dark palettes copied 1:1 from the desktop's neutral tokens in `src/renderer/styles.css` (`--background`, `--card`, `--secondary`, `--border`, `--foreground`, `--muted-foreground`, `--primary`, `--destructive`, `--success`, `--warning`, `--info`, `--ring`). `mobile/tests/theme.test.ts` parses the desktop CSS and fails if either palette drifts.
- **Themes:** `ThemeProvider` in `mobile/src/theme-context.tsx` follows the system appearance (`userInterfaceStyle: "automatic"`), like the desktop's Light/Dark/Auto preference. Components read colors through `useTheme()`; screens and components must not hard-code hex or rgb values (the parity test enforces this).
- **Shapes:** 6px control radii (desktop `rounded-md`), 12px card radii (`rounded-xl`), 4px spacing steps, and system sans with `Menlo`/`monospace` for logs and node types — the desktop's `--font-mono` stack.
- **Controls:** primary buttons are the desktop's `bg-primary text-primary-foreground` (near-black in light, near-white in dark), not an accent blue; secondary buttons use `--secondary`; destructive buttons use the `dark:bg-destructive/60` blend. Choice chips are square-ish `rounded-md` controls with a check mark when selected, matching the desktop's segmented/select states. Status chips are desktop badges (pill, tinted fill, dot + label).
- **Icons:** lucide (`lucide-react-native` + `react-native-svg`), the same icon family as the desktop's icon registry, used for tabs, back/close, approve/deny, checkbox marks, notices and empty states.

## Screens and behavior

- **Pair** — shown when no session is stored. Uses `expo-camera` to scan the QR code from Orc's **Preferences → Companion → Connect device** dialog, posts the code with an optional sanitized device label to `POST /v1/pair`, and stores `{ baseUrl, sessionToken, deviceId, deviceLabel }` in `expo-secure-store`. No manual host/port or code entry. If camera permission is denied, the screen explains why the camera is needed and links to system Settings; the desktop QR must be regenerated if it expired.
- **Runs** — active runs refresh every 2 s, recent runs every 10 s while the app is foregrounded (`AppState` pauses timers in the background). Each active run with a waiting approval node (`waiting && kind !== 'stopped'`) gets a "Waiting for your approval" banner that deep-links to that node. When polling errors, the header switches to "Disconnected from …" and a warning banner shows the host, "Last seen …" (or "No answer yet"), and that polling is retrying; the "Connected to …" header returns on the next successful poll. Pull to refresh.
- **Run detail** — header (workflow, project, status, timing, run error), **Cancel run** for `running` runs (confirmation with "Keep running" / "Stop run"; calls `POST /v1/runs/:id/cancel` and refreshes; 409/404/network errors are shown inline), and vertical node timeline in the server-provided execution order. Tapping a node opens the node sheet with final record inputs/outputs (each block has a **Copy** action with **Copied** feedback via `expo-clipboard`), error text, node-scoped log tail (copyable too), and truncation notice. The poll sends `sinceSeq` and reloads the returned tail (resetting the cursor) when the server truncates or a gap is detected; the local tail is capped at 5,000 events. Waiting approval nodes also show typed Approve/Deny controls (no response text or deny comment; required file fields show "set on desktop" and block Approve, Deny stays available; server 422 errors are shown without consuming the approval).
- **Workflows** — projects and workflows from the desktop. Tap a workflow to load its `findAskDefinitions` form: text inputs, single/multi choice pickers, read-only "set on desktop" hints for `{{fileRead}}`/`{{filePath}}` (left blank and tolerated by the desktop). No defaults are prefilled. Starting a workflow already running shows Orc's error and keeps the sheet open; success opens the new run detail.
- **Notifications** — Settings has a **Run notifications** switch. Turning it on requests system notification permission (if denied, a warning offers **Open notification settings**), creates the Android `orc-alerts` channel, registers the background refresh task when available, and persists `orc.companion.notifications.v1` in SecureStore. While the app is foregrounded and enabled, a 10 s poll compares `/v1/runs?status=all` against the stored alert state and posts local notifications for newly waiting approval nodes and runs that finish after being seen running (first snapshot seeds silently); the checkpoint is saved after each post. The same diff runs in the background task when the OS schedules it. Foreground and background delivery share a serialized coordinator with a persisted lease that renews during long deliveries, re-check OS notification permission before posting, and pause without advancing the alert checkpoint while permission is revoked or missing (foreground re-checks on app resume; the Settings warning explains that alerts are paused). Background network/API failures are treated as completed checks rather than retried failures. Turning it off unregisters the task and clears the alert state. Tapping a notification opens that run.
- **Settings** — connection info (host, port, device label), server check/retry, **Pair a different desktop**, **Forget this device**, and notifications. **Pair a different desktop** asks for confirmation, best-effort revokes the old session (`DELETE /v1/session`), clears the local session and returns to Pair so a new QR code can be scanned without first forfeiting via Forget. **Forget** asks for confirmation, calls `DELETE /v1/session` when reachable, then always clears SecureStore. If Orc cannot be reached, the app explains that the token may remain valid until revoked from the desktop and offers **Retry revocation** or **Forget on this phone only**. A 401 from any request clears the local session and returns to Pair with a re-pair explanation.

Pure logic lives in `mobile/src/lib/` with no React Native imports so it can be unit tested with `node:test` + `tsx` (`npm run mobile:test`): URL/QR parsing, session serialization, API error mapping, polling/gap/truncation reduction, time formatting, waiting helpers, approval form state/validation, run-start form state, connection-banner state (`connection.ts`), notification settings/alert-state/diffing, checkpoints, permission checks, lease parsing/renewal, and background error classification (`notifications.ts`), the injectable delivery coordinator (`notification-delivery.ts`), and record text formatting for clipboard copies.

## Security notes

- **QR-only pairing.** No manual host, port, or pairing-code entry. The desktop code is 128-bit, single-use, in-memory, expires after 10 minutes, and is attempt-limited; the old QR is rejected after pairing or regenerate.
- **Token storage.** The session token lives only in `expo-secure-store` (Keychain/Keystore-backed) under `orc.companion.session.v1`; never AsyncStorage, never logs. The app never logs request bodies, authorization headers, pairing codes, tokens, or QR payloads.
- **Transport.** LAN HTTP, no TLS, no CORS headers on the Orc server. Anyone who obtains a valid session token can read the API's run data: snapshots, node inputs/outputs (including `{{fileRead}}` contents and ask answers), and logs. Pair only on trusted networks; use a VPN/tailnet beyond that.
- **Revocation.** Disabling Companion mode on the desktop stops the listener but keeps paired tokens dormant (disable ≠ revoke). Revoking a device on the desktop or forgetting it on the phone removes/invalidates its token. Re-enabling issues a fresh pairing code while dormant tokens resume.
- **Notifications.** Local-only via `expo-notifications`: no Expo Push Service, APNs/FCM remote push, hosted relay, or third-party notification backend. Alert titles/bodies contain workflow and project names and for failures a truncated error; they are generated on the phone from run summaries over LAN. The background task reads the stored session token from the device-only SecureStore after first unlock; turning notifications off deletes the alert state, and switching desktops/forgetting clears it too. Missing system permission pauses delivery without advancing checkpoints, so alerts are not silently consumed. Background delivery is OS-scheduled and best-effort (not real-time while the app is closed); network/API errors end a background check quietly, while local/storage faults report failure to the OS. Delivery is **at-least-once**: an alert is checkpointed only after a confirmed post. If a runtime loses its delivery lease after posting (the lease store is a plain SecureStore string with no atomic compare-and-swap), the alert is left un-checkpointed and the next owner posts it again — a rare duplicate, never a lost alert.
- **Scope.** No workflow editing, remote push notifications, WebSockets, mDNS, relay, TLS, or approval text/deny comments. IPv4 hosts only.

## Manual checklist (real desktop + dev/standalone build)

The iOS simulator and Android emulator smokes above automate pair, run-start, clipboard feedback, cancel, approval, offline banner, notification toggle, pair-different/re-pair, Settings/relaunch and Forget. Run this checklist against the desktop app and a real device/dev build for camera, permissions, icons/splash and OS-scheduled background notifications.

- [ ] **Pairing:** enable Companion mode on desktop (confirm LAN-exposure warning); choose **Connect device** and confirm the QR opens in a dialog; scan with the phone; device appears in Paired devices with label/last-seen and no token/hash. Verify the QR/pairing code disappears or is rejected on a second use.
- [ ] **Regenerate:** click Regenerate; old QR is rejected, new QR pairs.
- [ ] **Camera permission denied:** deny camera permission; the Pair screen explains how to grant it and opens system Settings; no manual entry/dead end; regenerating after expiry works once permission is granted.
- [ ] **Live watch:** start a run from desktop; it appears under Active runs within 2 s; open the run detail, watch timeline/log tail update; background the app and confirm polling pauses, foreground and confirm it resumes.
- [ ] **Run detail:** node sheet shows inputs/outputs, error text for failed nodes, server-order timeline, node-scoped logs. Generate >5,000 events or otherwise exercise the tail cap; truncation notice shows and polling recovers with `earliestSeq`/cursor without skipping or duplicating.
- [ ] **Approve/Deny:** trigger an approval node; Runs shows "Waiting for your approval"; banner opens the node sheet. Approve/deny advances the run. On a form approval, verify enum/multiselect/boolean/number/slider/date/string controls, note callout, `showWhen`, prefilled values, and client-side required/type errors. Submit an invalid form (or use a client that bypasses checks) and verify the server 422 message appears and the node stays waiting. Confirm there is no response text editor or deny comment field.
- [ ] **File-field hint:** run-start `{{fileRead}}`/`{{filePath}}` asks show read-only "set on desktop" hints; start succeeds with them blank. On an approval form, a required empty file field shows "set on desktop" and disables Approve while Deny stays enabled; a prefilled file path displays and allows Approve.
- [ ] **Run start:** open Workflows, start a workflow with text/choice inputs; it navigates to the new run detail. Start the same workflow again while active and confirm the "already running" error appears and no duplicate run starts.
- [ ] **Forget / self-revoke:** with desktop reachable, Forget revokes the device (list updates) and returns the phone to Pair. With desktop unreachable, Forget shows the token-may-remain-valid explanation and offers Retry revocation and Forget on this phone only; local-only forget clears SecureStore. Revoking the device on desktop causes the phone's next request to return to Pair with the re-pair explanation.
- [ ] **Disable vs revoke:** turn Companion mode off; listener stops. Turn it back on; old QR/code is rejected, a fresh code works, and the already-paired phone resumes without re-pairing. Revoke the phone; it is rejected.
- [ ] **Clipboard:** copy node inputs, outputs and log tail; paste into another app and confirm the `key: value` block matches; feedback switches to **Copied** until another copy or until the sheet closes.
- [ ] **Cancel run:** start a long-running workflow, open its detail, tap **Cancel run**, confirm **Stop run**; status becomes **Canceled**, the button disappears, and the desktop run settles as canceled.
- [ ] **Disconnected banner:** with the phone paired, stop Companion mode (or leave Wi-Fi); Runs shows "Disconnected from …" with **Last seen … Retrying…**. Re-enable Companion mode and confirm **Connected to …** returns without re-pairing.
- [ ] **Local notifications:** enable **Run notifications**; verify the system permission prompt (and **Open notification settings** when denied). With the app open, start a run from the desktop that pauses for approval and confirm a local notification appears; approve/complete it and confirm the finished notification. Revoke notification permission in system settings and confirm the Settings warning says alerts are paused; approve/complete a run during the pause, restore permission, and confirm the missed transition still notifies. Background the app, wait for an OS-scheduled refresh (may not run promptly on simulators), and confirm the same transitions notify; turn the toggle off and confirm no further alerts. On Android, check the `orc-alerts` channel uses high importance and the small icon is white-on-transparent.
- [ ] **Pair a different desktop:** tap **Pair a different desktop**, confirm the warning, verify the old desktop device is revoked when reachable and the phone returns to Pair; scan a fresh QR from the same or another desktop and verify the new session works.
- [ ] **Assets:** confirm the app icon is opaque on iOS, adaptive icon looks right on Android launcher shapes, splash uses the light/dark background, and the Android notification icon renders as a white glyph.
- [ ] **Platform build:** on a standalone/dev build (not only Expo Go), verify iOS local-network permission/ATS and Android cleartext HTTP allow pairing and API calls, camera/notification permission strings match the configured copy, and deep links are ignored unless compiled with `EXPO_PUBLIC_E2E_PAIRING=1`.
