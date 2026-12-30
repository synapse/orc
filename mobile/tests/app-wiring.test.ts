import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(mobileRoot, '..');

function readJson(file: string): any {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('app config enables LAN cleartext deliberately and camera permission without microphone', () => {
  const app = readJson(path.join(mobileRoot, 'app.json')).expo;
  assert.equal(app.scheme, 'orc');
  assert.equal(app.ios.infoPlist.NSAppTransportSecurity.NSAllowsLocalNetworking, true);
  assert.match(app.ios.infoPlist.NSLocalNetworkUsageDescription, /local Wi-Fi network/i);

  const plugins = app.plugins as unknown[];
  const camera = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-camera');
  assert.ok(Array.isArray(camera), 'expo-camera plugin configured');
  assert.match(String((camera as any)[1].cameraPermission), /scan the pairing QR code/i);
  assert.equal((camera as any)[1].microphonePermission, false);
  assert.equal((camera as any)[1].recordAudioAndroid, false);

  const buildProps = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties');
  assert.ok(Array.isArray(buildProps), 'expo-build-properties plugin configured');
  assert.equal((buildProps as any)[1].android.usesCleartextTraffic, true);
  assert.ok(plugins.includes('expo-router'));
  assert.ok(plugins.includes('expo-background-task'));

  assert.equal(app.icon, './assets/icon.png');
  assert.equal(app.android.adaptiveIcon.foregroundImage, './assets/adaptive-icon.png');
  assert.ok(app.android.adaptiveIcon.backgroundColor);

  const splash = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen');
  assert.ok(Array.isArray(splash), 'expo-splash-screen plugin configured');
  assert.equal((splash as any)[1].image, './assets/splash-icon.png');
  assert.ok((splash as any)[1].backgroundColor);
  assert.ok((splash as any)[1].dark?.backgroundColor);

  const notifications = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications');
  assert.ok(Array.isArray(notifications), 'expo-notifications plugin configured');
  assert.equal((notifications as any)[1].icon, './assets/notification-icon.png');
  assert.equal((notifications as any)[1].defaultChannel, 'orc-alerts');
  assert.equal((notifications as any)[1].enableRemoteNotifications, false, 'local notifications only: no APNs entitlement');

  const pngSize = (relative: string) => {
    const file = path.join(mobileRoot, relative);
    assert.ok(fs.existsSync(file), `${relative} exists`);
    const buffer = fs.readFileSync(file);
    assert.equal(buffer.subarray(1, 4).toString(), 'PNG');
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), colorType: buffer[25] };
  };
  assert.deepEqual(pngSize('assets/icon.png'), { width: 1024, height: 1024, colorType: 2 });
  assert.deepEqual(pngSize('assets/adaptive-icon.png'), { width: 1024, height: 1024, colorType: 6 });
  assert.equal(pngSize('assets/splash-icon.png').width, 512);
  assert.deepEqual(pngSize('assets/notification-icon.png'), { width: 96, height: 96, colorType: 6 });
});

test('tabs and root layout use lucide icons and the shared theme provider', () => {
  const tabs = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/_layout.tsx'), 'utf8');
  assert.match(tabs, /from 'lucide-react-native'/);
  assert.match(tabs, /<Play size=/);
  assert.match(tabs, /<Workflow size=/);
  assert.match(tabs, /<Settings size=/);

  const root = fs.readFileSync(path.join(mobileRoot, 'app/_layout.tsx'), 'utf8');
  assert.match(root, /<ThemeProvider>/);
  assert.match(root, /StatusBar style=\{scheme === 'light' \? 'dark' : 'light'\}/);
});

test('mobile dependencies keep zod parity and avoid AsyncStorage / deprecated barcode scanner', () => {
  const mobilePkg = readJson(path.join(mobileRoot, 'package.json'));
  const rootPkg = readJson(path.join(repoRoot, 'package.json'));
  assert.equal(mobilePkg.dependencies.zod, rootPkg.dependencies.zod);
  assert.ok(mobilePkg.dependencies['expo-camera']);
  assert.ok(mobilePkg.dependencies['expo-secure-store']);
  assert.ok(mobilePkg.dependencies['expo-clipboard']);
  assert.ok(mobilePkg.dependencies['expo-notifications']);
  assert.ok(mobilePkg.dependencies['expo-background-task']);
  assert.ok(mobilePkg.dependencies['expo-task-manager']);
  assert.ok(mobilePkg.dependencies['expo-splash-screen']);
  const allDeps = { ...mobilePkg.dependencies, ...mobilePkg.devDependencies };
  assert.equal('expo-barcode-scanner' in allDeps, false);
  assert.equal('@react-native-async-storage/async-storage' in allDeps, false);
});

test('mobile source never uses AsyncStorage, WebSockets, or console logging of session data', () => {
  const files = [
    ...listSourceFiles(path.join(mobileRoot, 'app')),
    ...listSourceFiles(path.join(mobileRoot, 'src')),
  ];
  assert.ok(files.length > 0);
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(mobileRoot, file);
    assert.doesNotMatch(source, /AsyncStorage\s*\.|from ['"]@react-native-async-storage/, `${rel} must not use AsyncStorage`);
    assert.doesNotMatch(source, /\bWebSocket\b/, `${rel} must not use WebSockets`);
    assert.doesNotMatch(source, /\bconsole\.(log|info|warn|error|debug)\s*\(/, `${rel} must not log to the console`);
  }
});

test('pairing is QR-only through expo-camera and stores the session in SecureStore', () => {
  const pair = fs.readFileSync(path.join(mobileRoot, 'app/pair.tsx'), 'utf8');
  assert.match(pair, /CameraView/);
  assert.match(pair, /useCameraPermissions/);
  assert.match(pair, /parsePairingQr/);
  assert.match(pair, /Linking\.openSettings/);
  assert.doesNotMatch(pair, /placeholder="[^"]*(?:code|http|host|port)/i);
  // The simulator smoke seam is compile-time gated; production builds ignore pairing deep links.
  assert.match(pair, /E2E_PAIRING_ENABLED/);
  assert.match(pair, /pairingPayloadFromDeepLink/);
  assert.match(pair, /handleScannedRef\.current\(payload\)/);
  const qr = fs.readFileSync(path.join(mobileRoot, 'src/lib/qr.ts'), 'utf8');
  assert.match(qr, /E2E_PAIRING_ENABLED\s*=\s*process\.env\.EXPO_PUBLIC_E2E_PAIRING === '1'/);

  const session = fs.readFileSync(path.join(mobileRoot, 'src/session.tsx'), 'utf8');
  assert.match(session, /expo-secure-store/);
  assert.match(session, /SESSION_STORAGE_KEY/);
  assert.match(session, /createSessionMutationQueue/);
  assert.match(session, /removeIfCurrent\(\)/);
});

test('run detail and workflows wire approval controls, run-start form, and forget flow', () => {
  const runDetail = fs.readFileSync(path.join(mobileRoot, 'app/run/[id].tsx'), 'utf8');
  assert.match(runDetail, /<NodeSheet/);
  assert.match(runDetail, /onApprovalSubmitted/);
  const sheet = fs.readFileSync(path.join(mobileRoot, 'src/components/NodeSheet.tsx'), 'utf8');
  assert.match(sheet, /ApprovalControls/);
  assert.match(sheet, /Log tail/);

  const workflows = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/workflows.tsx'), 'utf8');
  assert.match(workflows, /<RunSheet/);

  const settings = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/settings.tsx'), 'utf8');
  assert.match(settings, /clearLocalSession/);
  assert.match(settings, /Forget on this phone only/);
  assert.match(settings, /Retry revocation/);
});

test('active runs can be cancelled from the phone with a confirmation step', () => {
  const runDetail = fs.readFileSync(path.join(mobileRoot, 'app/run/[id].tsx'), 'utf8');
  assert.match(runDetail, /api\.cancelRun\(/);
  assert.match(runDetail, /testID="cancel-run-button"/);
  assert.match(runDetail, /Cancel this run\?/);
  assert.match(runDetail, /Stop run/);
  assert.match(runDetail, /run\.status === 'running'/);
  assert.match(runDetail, /Could not cancel run/);
});

test('node inputs, outputs and logs can be copied to the clipboard with visible feedback', () => {
  const sheet = fs.readFileSync(path.join(mobileRoot, 'src/components/NodeSheet.tsx'), 'utf8');
  assert.match(sheet, /expo-clipboard/);
  assert.match(sheet, /Clipboard\.setStringAsync/);
  assert.match(sheet, /formatRecordText/);
  assert.match(sheet, /copy-inputs/);
  assert.match(sheet, /copy-outputs/);
  assert.match(sheet, /copy-log/);
  assert.match(sheet, /'Copied'/);
  // The accessible label must match the visible confirmation so iOS exposes "Copied" to assistive
  // tools and Maestro instead of hiding the child text behind a different accessibilityLabel.
  assert.match(sheet, /accessibilityLabel=\{done \? 'Copied' : `Copy \$\{label\}`\}/);
});

test('local notifications are wired through the provider, background task, and Settings toggle', () => {
  const root = fs.readFileSync(path.join(mobileRoot, 'app/_layout.tsx'), 'utf8');
  assert.match(root, /<NotificationsProvider>/);
  assert.match(root, /addNotificationResponseReceivedListener/);
  assert.match(root, /notificationRunId/);

  const runtime = fs.readFileSync(path.join(mobileRoot, 'src/notifications.tsx'), 'utf8');
  assert.match(runtime, /TaskManager\.defineTask\(NOTIFICATION_TASK_NAME/);
  assert.match(runtime, /BackgroundTask\.registerTaskAsync\(NOTIFICATION_TASK_NAME/);
  assert.match(runtime, /BackgroundTask\.getStatusAsync\(\)/);
  assert.match(runtime, /setNotificationHandler\(/);
  assert.match(runtime, /scheduleNotificationAsync\(/);
  assert.match(runtime, /setNotificationChannelAsync\(/);
  assert.match(runtime, /SecureStore\.getItemAsync\(NOTIFICATIONS_PREFERENCE_KEY/);
  assert.match(runtime, /shouldShowBanner: true/);
  assert.match(runtime, /createNotificationStateWriter\(/);
  assert.match(runtime, /createNotificationDeliveryCoordinator\(/);
  assert.match(runtime, /getPermission: \(\) => Notifications\.getPermissionsAsync\(\)/);
  assert.match(runtime, /hasNotificationPermission\(/);
  assert.match(runtime, /AppState\.addEventListener\('change'/);
  assert.match(runtime, /isExpectedBackgroundError\(error\)/);
  assert.equal(
    (runtime.match(/await deliveryCoordinator\.run\(/g) ?? []).length,
    2,
    'foreground polling and the background task share the delivery coordinator',
  );

  const coordinator = fs.readFileSync(path.join(mobileRoot, 'src/lib/notification-delivery.ts'), 'utf8');
  assert.match(coordinator, /claimNotificationLease\(/);
  assert.match(coordinator, /renewNotificationLease\(/);
  assert.match(coordinator, /releaseNotificationLease\(/);
  assert.match(coordinator, /deliverNotifications\(/);
  assert.match(coordinator, /saveRawState/);
  assert.match(coordinator, /hasNotificationPermission\(/);
  assert.match(coordinator, /const serialize = <T>/);
  assert.match(coordinator, /const ensureLease = async/);
  assert.match(coordinator, /const releaseLease = async/);

  const storage = fs.readFileSync(path.join(mobileRoot, 'src/storage.ts'), 'utf8');
  assert.match(storage, /AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY/);

  const settings = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/settings.tsx'), 'utf8');
  assert.match(settings, /<Switch/);
  assert.match(settings, /testID="notifications-toggle"/);
  assert.match(settings, /Run notifications/);
  assert.match(settings, /useNotifications\(\)/);
  assert.match(settings, /Linking\.openSettings\(\)/);
  assert.match(settings, /Alerts stay paused until permission is allowed/);
  assert.match(settings, /Pair a different desktop/);
  assert.match(settings, /pair-different-button/);
  assert.match(settings, /Pair a different desktop\?/);
  assert.match(settings, /clearLocalSession\(\)/);
});

test('mobile copy points companion settings to Preferences → Companion', () => {
  const pair = fs.readFileSync(path.join(mobileRoot, 'app/pair.tsx'), 'utf8');
  const settings = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/settings.tsx'), 'utf8');
  assert.match(pair, /Preferences → Companion/);
  assert.ok((settings.match(/Preferences → Companion/g) ?? []).length >= 2, 'settings points revocation to Preferences → Companion');
  for (const [name, source] of [['pair', pair], ['settings', settings]] as const) {
    assert.doesNotMatch(source, /Automations\s*(?:→|->)\s*Companion|desktop Automations pane/, `${name} has no stale Automations copy`);
  }
});

test('cancelling a run ignores stale responses after navigation or run changes', () => {
  const runDetail = fs.readFileSync(path.join(mobileRoot, 'app/run/[id].tsx'), 'utf8');
  const performCancel = runDetail.slice(runDetail.indexOf('const performCancel'), runDetail.indexOf('const confirmCancel'));
  assert.match(performCancel, /const isCurrent = \(\) => mountedRef\.current && activeRunIdRef\.current === id/);
  const cancelIndex = performCancel.indexOf('await api.cancelRun(id)');
  assert.ok(cancelIndex >= 0, 'cancel request is issued');
  const afterCancel = performCancel.slice(cancelIndex);
  assert.match(afterCancel, /if \(!isCurrent\(\)\) return;\s*await refresh\(\)/);
  assert.match(afterCancel, /catch \(caught\) \{\s*if \(!isCurrent\(\)\) return;/);
  assert.match(afterCancel, /finally \{\s*if \(isCurrent\(\)\) setCancelling\(false\);/);
  assert.match(runDetail, /setCancelError\(null\);\s*setCancelling\(false\);\s*\}, \[runId\]\);/);

  const hook = fs.readFileSync(path.join(mobileRoot, 'src/hooks/useRun.ts'), 'utf8');
  const load = hook.slice(hook.indexOf('const load ='), hook.indexOf('const running'));
  assert.match(
    load,
    /activeRunRef\.current !== runId \|\| activeApiRef\.current !== api\) return;\s*const token = gateRef\.current\.next\(\);/,
    'a stale refresh cannot mint a new request-gate token',
  );
  assert.match(hook, /setRefreshing\(false\)/);
  assert.match(load, /finally \{\s*if \(isCurrent\(\)\)/);
});

test('polling is bounded against overlap, hangs, and stale responses', () => {
  const pollingHook = fs.readFileSync(path.join(mobileRoot, 'src/hooks/usePolling.ts'), 'utf8');
  assert.match(pollingHook, /let inFlight = false/);
  assert.match(pollingHook, /if \(cancelled \|\| inFlight \|\| AppState\.currentState !== 'active'\) return/);
  for (const file of ['src/hooks/useRuns.ts', 'src/hooks/useRun.ts', 'src/hooks/useProjects.ts']) {
    const source = fs.readFileSync(path.join(mobileRoot, file), 'utf8');
    assert.match(source, /createRequestGate\(\)/, `${file} guards stale responses`);
    assert.match(source, /gateRef\.current\.isCurrent\(token\)/, `${file} drops superseded responses`);
  }
  const api = fs.readFileSync(path.join(mobileRoot, 'src/lib/api.ts'), 'utf8');
  assert.match(api, /new AbortController\(\)/);
  assert.match(api, /setTimeout\(\(\) => controller\.abort\(\), timeoutMs\)/);
  assert.match(api, /clearTimeout\(timer\)/);
});

test('the Runs tab shows a disconnected banner with last-seen while polling retries', () => {
  const runs = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/index.tsx'), 'utf8');
  assert.match(runs, /connectionState\(/);
  assert.match(runs, /testID="connection-banner"/);
  assert.match(runs, /Disconnected from/);
  assert.match(runs, /Retrying/);
  assert.match(runs, /Connected to \$\{connectedHost\}/);
  const hooks = fs.readFileSync(path.join(mobileRoot, 'src/hooks/useRuns.ts'), 'utf8');
  assert.match(hooks, /lastUpdatedAt/);
  assert.match(hooks, /setLastUpdatedAt\(Date\.now\(\)\)/);
});

test('Android modals and the pairing screen lift above the soft keyboard', () => {
  // Edge-to-edge Android leaves Modal windows un-resized behind the IME; sheets add the
  // keyboard height as bottom padding so their footers (Start run, approval actions) stay usable.
  const hook = fs.readFileSync(path.join(mobileRoot, 'src/hooks/useKeyboardInset.ts'), 'utf8');
  assert.match(hook, /Platform\.OS !== 'android'/);
  assert.match(hook, /keyboardDidShow/);
  assert.match(hook, /keyboardDidHide/);
  assert.match(hook, /Keyboard\.isVisible\(\)/);
  for (const file of ['src/components/RunSheet.tsx', 'src/components/NodeSheet.tsx', 'app/pair.tsx']) {
    const source = fs.readFileSync(path.join(mobileRoot, file), 'utf8');
    assert.match(source, /useAndroidKeyboardInset/, `${file} uses the Android keyboard inset`);
  }
  const runSheet = fs.readFileSync(path.join(mobileRoot, 'src/components/RunSheet.tsx'), 'utf8');
  assert.match(runSheet, /keyboardInset > 0 \? \{ paddingBottom: keyboardInset \}/);
});

test('tab buttons expose platform-independent testIDs for the shared iOS/Android flows', () => {
  // React Navigation only adds the iOS "Label, tab, n of m" accessibility label on iOS, so the
  // Maestro flows must target explicit testIDs that exist on both platforms.
  const tabs = fs.readFileSync(path.join(mobileRoot, 'app/(tabs)/_layout.tsx'), 'utf8');
  assert.match(tabs, /tabBarButtonTestID: 'tab-runs'/);
  assert.match(tabs, /tabBarButtonTestID: 'tab-workflows'/);
  assert.match(tabs, /tabBarButtonTestID: 'tab-settings'/);
  for (const flow of ['ios-companion-runs.yaml', 'ios-companion-settings.yaml', 'ios-companion-repair.yaml', 'ios-companion-forget.yaml']) {
    const source = fs.readFileSync(path.join(mobileRoot, 'e2e', flow), 'utf8');
    assert.doesNotMatch(source, /, tab\.\*/, `${flow} must not rely on the iOS-only tab accessibility label`);
    assert.match(source, /id: "tab-(runs|workflows|settings)"/, `${flow} targets tab testIDs`);
  }
});
