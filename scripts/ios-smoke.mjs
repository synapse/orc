// Local iOS companion smoke: builds the Expo app for a simulator, then runs the full Electron
// smoke sweep with ORC_IOS_SMOKE=1 so the tandem scenario drives Maestro against the live
// companion server. macOS only (Xcode, simctl, CocoaPods and Maestro are required).
//
//   npm run smoke:ios            # hidden Electron window, booted simulator
//   npm run smoke:ios -- --headed
//   npm run smoke:ios -- --udid <simulator-udid>
//   ORC_IOS_SIM_UDID=<udid> MAESTRO_BIN=/path/to/maestro npm run smoke:ios
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mobileDir = path.join(root, 'mobile');
const iosDir = path.join(mobileDir, 'ios');
const appPath = path.join(iosDir, 'build', 'Build', 'Products', 'Release-iphonesimulator', 'OrcCompanion.app');
const bundleId = 'dev.orc.companion';
const headed = process.argv.includes('--headed');

function fail(message) {
  console.error(`ios-smoke: ${message}`);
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
  fail('Maestro is required for the iOS smoke. Install it (https://maestro.mobile.dev) or set MAESTRO_BIN.');
}

function simulatorEntries() {
  const listed = run('xcrun', ['simctl', 'list', 'devices', 'available', '-j']);
  if (listed.error) fail(`could not run xcrun: ${listed.error.message}. Xcode is required.`);
  if (listed.status !== 0) fail(`xcrun simctl failed: ${listed.stderr.trim()}`);
  let parsed;
  try {
    parsed = JSON.parse(listed.stdout);
  } catch (error) {
    fail(`could not parse simctl device list: ${error.message}`);
  }
  const runtimeVersion = (runtime) => {
    const match = /iOS-(\d+)-(\d+)/.exec(runtime);
    return match ? Number(match[1]) * 1000 + Number(match[2]) : 0;
  };
  return Object.entries(parsed.devices ?? {})
    .flatMap(([runtime, devices]) => devices
      .filter((device) => device.isAvailable !== false && /iPhone/i.test(device.name))
      .map((device) => ({ ...device, runtime, version: runtimeVersion(runtime) })))
    .sort((a, b) => b.version - a.version || a.name.localeCompare(b.name));
}

function resolveSimulator() {
  const requested = argValue('--udid') ?? process.env.ORC_IOS_SIM_UDID?.trim();
  const entries = simulatorEntries();
  if (requested) {
    const match = entries.find((device) => device.udid === requested);
    if (!match) fail(`unknown or unavailable iPhone simulator UDID: ${requested}`);
    return match;
  }
  if (!entries.length) fail('no available iPhone simulator found. Install an iOS simulator runtime in Xcode.');
  return entries.find((device) => device.state === 'Booted') ?? entries[0];
}

function ensureMobileProject() {
  if (!fs.existsSync(path.join(mobileDir, 'node_modules'))) {
    fail('mobile dependencies are missing. Run `npm --prefix mobile install` first.');
  }
  const projectFile = path.join(iosDir, 'OrcCompanion.xcodeproj', 'project.pbxproj');
  const appJsonPath = path.join(mobileDir, 'app.json');
  const hashFile = path.join(iosDir, '.orc-app-json-sha256');
  const appJsonHash = crypto.createHash('sha256').update(fs.readFileSync(appJsonPath)).digest('hex');
  const recordedHash = fs.existsSync(hashFile) ? fs.readFileSync(hashFile, 'utf8').trim() : '';
  // app.json drives native config (URL scheme, Info.plist keys, icons, splash, notification
  // permissions); a changed hash means the generated project is stale and must be prebuilt again
  // even when it already exists.
  let prebuilt = false;
  const needsPrebuild = !fs.existsSync(projectFile) || recordedHash !== appJsonHash;
  if (needsPrebuild) {
    console.log(fs.existsSync(projectFile)
      ? 'ios-smoke: app.json changed since the last prebuild; regenerating mobile/ios'
      : 'ios-smoke: generating mobile/ios with Expo prebuild (first run only)');
    // `expo prebuild` rewrites some tracked files; snapshot and restore them so the ignored
    // native folder never dirties the worktree, even when prebuild fails halfway.
    const tracked = [path.join(mobileDir, 'package.json'), path.join(mobileDir, 'tsconfig.json')];
    const before = tracked.map((file) => [file, fs.readFileSync(file, 'utf8')]);
    let prebuild;
    try {
      prebuild = spawnSync('npx', ['expo', 'prebuild', '--platform', 'ios', '--no-install'], {
        stdio: 'inherit',
        cwd: mobileDir,
        env: { ...process.env, CI: '1' },
      });
    } finally {
      for (const [file, contents] of before) {
        if (fs.readFileSync(file, 'utf8') !== contents) {
          fs.writeFileSync(file, contents);
          console.log(`ios-smoke: restored ${path.relative(root, file)} after Expo prebuild`);
        }
      }
    }
    if (prebuild.error) fail(`could not run npx expo prebuild: ${prebuild.error.message}`);
    if (prebuild.status !== 0) fail(`npx expo prebuild failed with exit ${prebuild.status ?? '?'}`);
    fs.writeFileSync(hashFile, appJsonHash);
    prebuilt = true;
  }
  const workspace = path.join(iosDir, 'OrcCompanion.xcworkspace');
  // Prebuild regenerates Podfile from the current package.json, so new native modules (or a
  // first run) need a fresh pod install even when an old Pods directory is still on disk.
  if (prebuilt || !fs.existsSync(path.join(iosDir, 'Pods')) || !fs.existsSync(workspace)) {
    console.log('ios-smoke: installing CocoaPods dependencies');
    const podInstall = runInherited('pod', ['install'], { cwd: iosDir, env: process.env });
    if (!fs.existsSync(workspace)) fail(`pod install did not create ${path.relative(root, workspace)}`);
    return podInstall;
  }
}

function buildMobileApp(simulator) {
  console.log(`ios-smoke: building Release simulator app for ${simulator.name} (${simulator.udid})`);
  const build = run('xcodebuild', [
    '-workspace', 'OrcCompanion.xcworkspace',
    '-scheme', 'OrcCompanion',
    '-configuration', 'Release',
    '-sdk', 'iphonesimulator',
    '-destination', `platform=iOS Simulator,id=${simulator.udid}`,
    '-derivedDataPath', 'build',
  ], {
    cwd: iosDir,
    env: { ...process.env, EXPO_PUBLIC_E2E_PAIRING: '1' },
  });
  if (build.error) fail(`could not run xcodebuild: ${build.error.message}`);
  if (build.status !== 0) {
    console.error((build.stdout ?? '').split('\n').slice(-160).join('\n'));
    console.error(build.stderr ?? '');
    fail(`xcodebuild failed with exit ${build.status ?? '?'}`);
  }
  if (!fs.existsSync(appPath)) fail(`mobile build did not produce ${path.relative(root, appPath)}`);
  console.log('ios-smoke: mobile simulator build succeeded');
}

function prepareSimulator(simulator, maestro) {
  const udid = simulator.udid;
  if (simulator.state !== 'Booted') {
    console.log(`ios-smoke: booting simulator ${simulator.name} (${udid})`);
    run('xcrun', ['simctl', 'boot', udid]);
  }
  const booted = runInherited('xcrun', ['simctl', 'bootstatus', udid, '-b']);
  if (booted.status !== 0) fail(`simulator ${udid} did not finish booting`);

  // Start every run from a clean app and keychain so pairing and the persisted session are fresh.
  run('xcrun', ['simctl', 'terminate', udid, bundleId]);
  run('xcrun', ['simctl', 'uninstall', udid, bundleId]);
  const keychain = run('xcrun', ['simctl', 'keychain', udid, 'reset']);
  if (keychain.status !== 0) {
    console.warn(`ios-smoke: could not reset simulator keychain (${keychain.stderr.trim()}); continuing with uninstalled app`);
  }
  runInherited('xcrun', ['simctl', 'install', udid, appPath]);
  if (headed) {
    run('open', ['-a', 'Simulator']);
  }
  console.log(`ios-smoke: simulator ready with Maestro at ${maestro}`);
}

if (process.platform !== 'darwin') fail('the iOS simulator smoke requires macOS with Xcode.');

const simulator = resolveSimulator();
const maestro = resolveMaestro();
ensureMobileProject();
buildMobileApp(simulator);
prepareSimulator(simulator, maestro);

const smokeEnv = {
  ...process.env,
  ORC_IOS_SMOKE: '1',
  ORC_IOS_SIM_UDID: simulator.udid,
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
