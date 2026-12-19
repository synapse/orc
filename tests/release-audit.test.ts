import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertReleaseAudit } from '../scripts/release-audit.ts';

const advisory = {
  name: 'picomatch', dependency: 'picomatch', severity: 'high', range: '<=4.0.7',
  url: 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf',
};
const now = new Date('2026-11-18T12:00:00Z');
function fixture() {
  return {
    report: { auditReportVersion: 2, metadata: { vulnerabilities: { high: 2, critical: 0 } }, vulnerabilities: {
      picomatch: { name: 'picomatch', severity: 'high', via: [advisory], nodes: ['node_modules/picomatch'] },
      vite: { name: 'vite', severity: 'high', via: ['picomatch'], nodes: ['node_modules/vite'] },
    } },
    lock: { lockfileVersion: 3, packages: {
      'node_modules/picomatch': { version: '4.0.7', dev: true },
      'node_modules/vite': { version: '8.3.8', dev: true },
    } },
  };
}
test('audit gate blocks the known advisory unless explicitly accepted', () => {
  const { report, lock } = fixture();
  assert.throws(() => assertReleaseAudit(report, lock, { now }), /--allow-known-build-advisory/);
  assert.equal(assertReleaseAudit(report, lock, { now, allowKnownBuildAdvisory: true }).length, 1);
});
test('exception requires the exact advisory, severity, version and development-only dependencies', () => {
  for (const change of [
    (s: ReturnType<typeof fixture>) => { s.report.vulnerabilities.picomatch.via = [{ ...advisory, url: 'https://github.com/advisories/GHSA-new' }]; },
    (s: ReturnType<typeof fixture>) => { s.report.vulnerabilities.picomatch.via = [{ ...advisory, severity: 'critical' }]; },
    (s: ReturnType<typeof fixture>) => { s.lock.packages['node_modules/picomatch'].version = '4.0.6'; },
    (s: ReturnType<typeof fixture>) => { s.lock.packages['node_modules/picomatch'].dev = false; },
    (s: ReturnType<typeof fixture>) => { s.lock.packages['node_modules/vite'].dev = false; },
  ]) {
    const s = fixture(); change(s);
    assert.throws(() => assertReleaseAudit(s.report, s.lock, { now, allowKnownBuildAdvisory: true }));
  }
});
test('new high advisories still block, including alongside the accepted advisory', () => {
  const { report, lock } = fixture();
  report.vulnerabilities.picomatch.via.push({ ...advisory, url: 'https://github.com/advisories/GHSA-other' });
  assert.throws(() => assertReleaseAudit(report, lock, { now, allowKnownBuildAdvisory: true }), /GHSA-other/);
});
test('exception expires and malformed, incomplete or cyclic reports fail closed', () => {
  const { report, lock } = fixture();
  assert.throws(() => assertReleaseAudit(report, lock, { now: new Date('2026-12-19'), allowKnownBuildAdvisory: true }), /expired/);
  for (const invalid of [{}, { error: { message: 'network failed' } }, { ...report, vulnerabilities: {} }]) {
    assert.throws(() => assertReleaseAudit(invalid, lock, { now, allowKnownBuildAdvisory: true }));
  }
  report.vulnerabilities.vite.via = ['vite'];
  assert.throws(() => assertReleaseAudit(report, lock, { now, allowKnownBuildAdvisory: true }));
});
test('moderate findings and clean reports preserve the existing high-severity threshold', () => {
  const clean = { auditReportVersion: 2, metadata: { vulnerabilities: { high: 0, critical: 0 } }, vulnerabilities: {} };
  assert.deepEqual(assertReleaseAudit(clean, fixture().lock), []);
  assert.deepEqual(assertReleaseAudit({ ...clean, vulnerabilities: { minimatch: {
    name: 'minimatch', severity: 'moderate', via: [{ ...advisory, name: 'minimatch', severity: 'moderate' }], nodes: ['node_modules/minimatch'],
  } } }, fixture().lock), []);
});

const tarAdvisory = {
  name: 'tar', dependency: 'tar', severity: 'high', range: '<8.0.0',
  url: 'https://github.com/advisories/GHSA-mhqm-9wj8-w7r4',
};
function tarFixture() {
  return {
    report: { auditReportVersion: 2, metadata: { vulnerabilities: { high: 1, critical: 0 } }, vulnerabilities: {
      tar: { name: 'tar', severity: 'high', via: [tarAdvisory], nodes: ['node_modules/tar'] },
    } },
    lock: { lockfileVersion: 3, packages: {
      'node_modules/tar': { version: '7.5.24', dev: true },
    } },
  };
}
test('tar build-only exception requires the explicit flag and passes the dev-only shape', () => {
  const { report, lock } = tarFixture();
  assert.throws(() => assertReleaseAudit(report, lock, { now }), /--allow-known-build-advisory/);
  const warnings = assertReleaseAudit(report, lock, { now, allowKnownBuildAdvisory: true });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /tar/);
});
test('tar exception rejects unknown advisories, runtime tar and non-7.x versions', () => {
  const { report, lock } = tarFixture();
  report.vulnerabilities.tar.via = [{ ...tarAdvisory, url: 'https://github.com/advisories/GHSA-new' }];
  assert.throws(() => assertReleaseAudit(report, lock, { now, allowKnownBuildAdvisory: true }), /GHSA-new/);
  lock.packages['node_modules/tar'].dev = false;
  assert.throws(() => assertReleaseAudit(tarFixture().report, lock, { now, allowKnownBuildAdvisory: true }));
  const s = tarFixture();
  s.lock.packages['node_modules/tar'].version = '8.0.5';
  assert.throws(() => assertReleaseAudit(s.report, s.lock, { now, allowKnownBuildAdvisory: true }));
});
test('tar exception expires like the picomatch exception', () => {
  const { report, lock } = tarFixture();
  assert.throws(() => assertReleaseAudit(report, lock, { now: new Date('2026-12-19'), allowKnownBuildAdvisory: true }), /expired/);
});
test('new tar advisory GHSA-5qxq-cgm8-6j7r is accepted through the same dev-only 7.x gate', () => {
  const s = tarFixture();
  s.report.vulnerabilities.tar.via = [{ ...tarAdvisory, url: 'https://github.com/advisories/GHSA-5qxq-cgm8-6j7r' }];
  const warnings = assertReleaseAudit(s.report, s.lock, { now, allowKnownBuildAdvisory: true });
  assert.equal(warnings.length, 1);
});


test('the lockfile overrides tar to the upstream-patched major release', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const version = lock.packages['node_modules/tar'].version as string;
  assert.equal(pkg.overrides?.tar, version, 'the npm override must match the locked patched tar');
  assert.ok(Number(version.split('.')[0]) >= 8, `tar ${version} must include the upstream high-severity fixes`);
});
