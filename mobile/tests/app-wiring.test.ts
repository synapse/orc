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
