// Local Android companion smoke: builds the Expo Release APK, boots or reuses an emulator,
// installs the app, then runs the full Electron smoke sweep with ORC_ANDROID_SMOKE=1 so the
// tandem scenario drives Maestro against the live companion server over the LAN.
//
//   npm run smoke:android
//   npm run smoke:android -- --headed
//   npm run smoke:android -- --avd Pixel_10_Pro
//   npm run smoke:android -- --serial emulator-5554
//   ORC_ANDROID_SERIAL=emulator-5554 MAESTRO_BIN=/path/to/maestro npm run smoke:android
//
// Requires Android SDK platform-tools + emulator (ANDROID_HOME or ~/Library/Android/sdk),
// a Gradle-compatible JDK (17+; 21 tested), an AVD with Google APIs, and Maestro.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobileDir = path.join(root, 'mobile');
const androidDir = path.join(mobileDir, 'android');
const bundleId = 'dev.orc.companion';
const headed = process.argv.includes('--headed');
const exe = process.platform === 'win32' ? '.exe' : '';
const gradlew = path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');

function fail(message) {
  console.error(`android-smoke: ${message}`);
  process.exit(1);
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
}

function runInherited(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) fail(`could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) fail(`${command} ${args.join(' ')} failed with exit ${result.status ?? '?'}`);
  return result;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function resolveSdk() {
  const configured = process.env.ANDROID_HOME?.trim() || process.env.ANDROID_SDK_ROOT?.trim();
  const candidates = [
    ...(configured ? [configured] : []),
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
  ];
  const sdk = candidates.find((dir) => dir
    && fs.existsSync(path.join(dir, 'platform-tools', `adb${exe}`))
    && fs.existsSync(path.join(dir, 'emulator', `emulator${exe}`)));
  if (!sdk) {
    fail('Android SDK not found. Install Android Studio / SDK command-line tools and set ANDROID_HOME (needs platform-tools and emulator).');
  }
  return sdk;
}

function resolveMaestro() {
  const configured = process.env.MAESTRO_BIN?.trim();
  if (configured) {
    const resolved = configured.includes(path.sep) ? path.resolve(configured) : configured;
    if (resolved.includes(path.sep) && !fs.existsSync(resolved)) {
      fail(`MAESTRO_BIN points to a missing file: ${resolved}`);
    }
    return resolved;
  }
  const homeBin = path.join(os.homedir(), '.maestro', 'bin', 'maestro');
  if (fs.existsSync(homeBin)) return homeBin;
  const found = run('which', ['maestro']);
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  fail('Maestro is required for the Android smoke. Install it (https://maestro.mobile.dev) or set MAESTRO_BIN.');
}

function ensureMobileProject() {
  if (!fs.existsSync(path.join(mobileDir, 'node_modules'))) {
    fail('mobile dependencies are missing. Run `npm --prefix mobile install` first.');
  }
  const projectFile = path.join(androidDir, 'app', 'build.gradle');
  const appJsonPath = path.join(mobileDir, 'app.json');
  const hashFile = path.join(androidDir, '.orc-app-json-sha256');
  const appJsonHash = crypto.createHash('sha256').update(fs.readFileSync(appJsonPath)).digest('hex');
  const recordedHash = fs.existsSync(hashFile) ? fs.readFileSync(hashFile, 'utf8').trim() : '';
  // app.json drives native config (icons, splash, notification channel, permissions); a changed
  // hash means the generated project is stale and must be prebuilt again even when it exists.
  const needsPrebuild = !fs.existsSync(projectFile) || !fs.existsSync(gradlew) || recordedHash !== appJsonHash;
  if (needsPrebuild) {
    console.log(fs.existsSync(projectFile)
      ? 'android-smoke: app.json changed since the last prebuild; regenerating mobile/android'
      : 'android-smoke: generating mobile/android with Expo prebuild (first run only)');
    // `expo prebuild` rewrites some tracked files; snapshot and restore them so the ignored
    // native folder never dirties the worktree, even when prebuild fails halfway.
    const tracked = [path.join(mobileDir, 'package.json'), path.join(mobileDir, 'tsconfig.json')];
    const before = tracked.map((file) => [file, fs.readFileSync(file, 'utf8')]);
    let prebuild;
    try {
      prebuild = spawnSync('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], {
        stdio: 'inherit',
        cwd: mobileDir,
        env: { ...process.env, CI: '1' },
        shell: process.platform === 'win32',
      });
    } finally {
      for (const [file, contents] of before) {
        if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== contents) {
          fs.writeFileSync(file, contents);
          console.log(`android-smoke: restored ${path.relative(root, file)} after Expo prebuild`);
        }
      }
    }
    if (prebuild.error) fail(`could not run npx expo prebuild: ${prebuild.error.message}`);
    if (prebuild.status !== 0) fail(`npx expo prebuild failed with exit ${prebuild.status ?? '?'}`);
    fs.writeFileSync(hashFile, appJsonHash);
  }
  if (process.platform !== 'win32') {
    try { fs.chmodSync(gradlew, 0o755); } catch { /* best effort */ }
  }
}

function buildMobileApp(sdk) {
  console.log('android-smoke: building Release APK (first run takes several minutes)');
  const architectures = process.env.ORC_ANDROID_ARCHITECTURES?.trim() || 'arm64-v8a';
  const build = spawnSync(gradlew, [
    'assembleRelease',
    '--console=plain',
    `-PreactNativeArchitectures=${architectures}`,
  ], {
    cwd: androidDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      ANDROID_HOME: sdk,
      ANDROID_SDK_ROOT: sdk,
      EXPO_PUBLIC_E2E_PAIRING: '1',
    },
  });
  if (build.error) fail(`could not run Gradle: ${build.error.message}. Install Temurin JDK 17+ and set JAVA_HOME if needed.`);
  if (build.status !== 0) fail(`Gradle assembleRelease failed with exit ${build.status ?? '?'}`);
  const apkPath = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  if (!fs.existsSync(apkPath)) fail(`Gradle did not produce ${path.relative(root, apkPath)}`);
  console.log(`android-smoke: Release APK built (${architectures})`);
  return apkPath;
}

function adbDevices(adb) {
  const listed = run(adb, ['devices']);
  if (listed.error) fail(`could not run adb: ${listed.error.message}. Check ANDROID_HOME.`);
  if (listed.status !== 0) fail(`adb devices failed: ${listed.stderr.trim()}`);
  return listed.stdout
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, state] = line.split(/\s+/);
      return { serial, state };
    })
    .filter((device) => device.state === 'device');
}

function isBooted(adb, serial) {
  const completed = run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { timeout: 10_000 });
  if (completed.error || completed.status !== 0) return false;
  return completed.stdout.trim() === '1';
}

function listAvds(emulator) {
  const listed = run(emulator, ['-list-avds']);
  if (listed.error) fail(`could not run the Android emulator: ${listed.error.message}`);
  if (listed.status !== 0) fail(`emulator -list-avds failed: ${listed.stderr.trim()}`);
  return listed.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

function launchEmulator(adb, emulator) {
  const avds = listAvds(emulator);
  if (!avds.length) {
    fail('no Android AVD found. Create an emulator in Android Studio (Device Manager) or with avdmanager first.');
  }
  const requested = argValue('--avd') ?? process.env.ORC_ANDROID_AVD?.trim();
  const avd = requested ?? avds[0];
  if (!avds.includes(avd)) {
    fail(`unknown Android AVD: ${avd}. Available: ${avds.join(', ')}`);
  }
  const known = new Set(adbDevices(adb).map((device) => device.serial));
  const args = ['-avd', avd, '-no-boot-anim', '-no-snapshot-save'];
  if (!headed) args.push('-no-window', '-no-audio');
  console.log(`android-smoke: launching emulator ${avd}${headed ? '' : ' (headless)'}`);
  const child = spawn(emulator, args, { detached: true, stdio: 'ignore' });
  child.unref();

  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    sleepSync(3_000);
    const fresh = adbDevices(adb).find((device) => !known.has(device.serial) && device.serial.startsWith('emulator-'));
    if (fresh && isBooted(adb, fresh.serial)) {
      return fresh.serial;
    }
  }
  fail(`emulator ${avd} did not finish booting within 5 minutes`);
}

function resolveDevice(adb, emulator) {
  const requested = argValue('--serial') ?? process.env.ORC_ANDROID_SERIAL?.trim();
  if (requested) {
    const connected = adbDevices(adb).some((device) => device.serial === requested);
    if (!connected) fail(`Android device ${requested} is not connected or authorized (check \`adb devices\`).`);
    return requested;
  }
  const existing = adbDevices(adb);
  const emulatorDevice = existing.find((device) => device.serial.startsWith('emulator-'));
  if (emulatorDevice) {
    if (!isBooted(adb, emulatorDevice.serial)) fail(`Android emulator ${emulatorDevice.serial} is still booting. Wait for it or pass --serial.`);
    return emulatorDevice.serial;
  }
  if (existing.length) return existing[0].serial;
  return launchEmulator(adb, emulator);
}

function prepareDevice(serial, adb, apkPath) {
  const adbAt = (args, options = {}) => run(adb, ['-s', serial, ...args], options);
  adbAt(['shell', 'settings', 'put', 'global', 'window_animation_scale', '0']);
  adbAt(['shell', 'settings', 'put', 'global', 'transition_animation_scale', '0']);
  adbAt(['shell', 'settings', 'put', 'global', 'animator_duration_scale', '0']);
  adbAt(['shell', 'wm', 'dismiss-keyguard']);
  adbAt(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
  // Start every run from a clean app and permission state so pairing/session are fresh.
  adbAt(['uninstall', bundleId]);
  runInherited(adb, ['-s', serial, 'install', '-r', '-g', apkPath]);
  // `-g` grants runtime permissions on install; grant explicitly too for older adb/OS combos.
  adbAt(['shell', 'pm', 'grant', bundleId, 'android.permission.CAMERA']);
  adbAt(['shell', 'pm', 'grant', bundleId, 'android.permission.POST_NOTIFICATIONS']);
  console.log(`android-smoke: device ready (${serial})`);
}

const sdk = resolveSdk();
const adb = path.join(sdk, 'platform-tools', `adb${exe}`);
const emulator = path.join(sdk, 'emulator', `emulator${exe}`);
const maestro = resolveMaestro();
ensureMobileProject();
const apkPath = buildMobileApp(sdk);
const serial = resolveDevice(adb, emulator);
prepareDevice(serial, adb, apkPath);

const smokeEnv = {
  ...process.env,
  ORC_ANDROID_SMOKE: '1',
  ORC_ANDROID_SERIAL: serial,
  MAESTRO_BIN: maestro,
};
if (headed) delete smokeEnv.ORC_SMOKE_HEADED;
// Electron must start as an app, not as Node, even when the caller's shell sets this.
delete smokeEnv.ELECTRON_RUN_AS_NODE;

const smokeArgs = ['scripts/smoke.mjs', ...(headed ? ['--headed'] : [])];
const result = spawnSync(process.execPath, smokeArgs, {
  cwd: root,
  stdio: 'inherit',
  env: smokeEnv,
});
process.exit(result.status ?? 1);
