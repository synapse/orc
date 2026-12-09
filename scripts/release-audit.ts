import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { capture } from './desktop-common.ts';

export const knownBuildAdvisoryFlag = '--allow-known-build-advisory';
const advisoryUrl = 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf';
const tarAdvisoryUrls = new Set([
  'https://github.com/advisories/GHSA-25mm-r35j-6hgm',
  'https://github.com/advisories/GHSA-mhqm-9wj8-w7r4',
  'https://github.com/advisories/GHSA-jmj2-9c5q-vw73',
  'https://github.com/advisories/GHSA-hqgx-p3r3-2cfg',
  'https://github.com/advisories/GHSA-gvrf-jx37-rjv5',
  'https://github.com/advisories/GHSA-6wwr-g865-f46r',
  'https://github.com/advisories/GHSA-4pf9-5fpx-xmr6',
  'https://github.com/advisories/GHSA-3wwj-8j6r-q339',
  'https://github.com/advisories/GHSA-98v3-7xjr-fg83',
  'https://github.com/advisories/GHSA-wpwg-r92p-fjjh',
  'https://github.com/advisories/GHSA-rgjp-p5j7-w36x',
  'https://github.com/advisories/GHSA-qv2w-fc3h-pm27',
  'https://github.com/advisories/GHSA-mpg7-vg3p-wc3m',
  'https://github.com/advisories/GHSA-ffhw-4r4q-5cwv',
  'https://github.com/advisories/GHSA-7c32-79xj-j3jp',
  'https://github.com/advisories/GHSA-72fp-85cc-g945',
  'https://github.com/advisories/GHSA-xm6h-2993-3ch9',
  'https://github.com/advisories/GHSA-9hmx-4f52-v64x',
  'https://github.com/advisories/GHSA-9239-v992-p74f',
  'https://github.com/advisories/GHSA-5qxq-cgm8-6j7r',
  'https://github.com/advisories/GHSA-343g-5v7x-x325',
]);
const expires = '2026-12-19T00:00:00Z';
const semverMajor = (version: string | undefined) => (version ? Number(version.split('.')[0]) : NaN);
const severity = z.enum(['info', 'low', 'moderate', 'high', 'critical']);
const advisorySchema = z.object({
  name: z.string(), dependency: z.string().optional(), severity,
  url: z.string(), range: z.string().optional(),
});
const auditSchema = z.object({
  auditReportVersion: z.literal(2), error: z.never().optional(),
  metadata: z.object({ vulnerabilities: z.object({ moderate: z.number().int().nonnegative().default(0), high: z.number().int().nonnegative(), critical: z.number().int().nonnegative() }) }),
  vulnerabilities: z.record(z.string(), z.object({
    name: z.string(), severity, via: z.array(z.union([z.string(), advisorySchema])), nodes: z.array(z.string()),
  })),
});
const lockSchema = z.object({
  lockfileVersion: z.number().min(2),
  packages: z.record(z.string(), z.object({ version: z.string().optional(), dev: z.boolean().optional() })),
});
const isBlocking = (value: string) => value === 'high' || value === 'critical';

/** Full audit, with an explicit, expiring acceptance of build-only advisories. */
export function assertReleaseAudit(report: unknown, lockfile: unknown, options: {
  allowKnownBuildAdvisory?: boolean; now?: Date;
} = {}) {
  const audit = auditSchema.parse(report);
  const lock = lockSchema.parse(lockfile);
  const blocking = Object.entries(audit.vulnerabilities).filter(([, item]) => isBlocking(item.severity));
  if (blocking.length !== audit.metadata.vulnerabilities.high + audit.metadata.vulnerabilities.critical) {
    throw new Error('Incomplete npm audit report. Release stopped.');
  }
  const causes = (name: string, seen = new Set<string>()): z.infer<typeof advisorySchema>[] => {
    if (seen.has(name)) return [];
    const entry = audit.vulnerabilities[name];
    if (!entry) throw new Error(`Missing npm audit dependency: ${name}. Release stopped.`);
    return entry.via.flatMap(via => typeof via === 'string' ? causes(via, new Set([...seen, name])) : [via]);
  };
  const accepted = new Set<string>();
  for (const [name, item] of blocking) {
    const roots = causes(name).filter(root => isBlocking(root.severity));
    if (!roots.length) throw new Error(`Cannot resolve high-severity audit finding for ${name}. Release stopped.`);
    for (const root of roots) {
      const isPicomatch = root.url === advisoryUrl && root.name === 'picomatch' && root.dependency === 'picomatch' &&
        root.severity === 'high' && root.range === '<=4.0.7';
      const isTar = tarAdvisoryUrls.has(root.url) && root.name === 'tar' && root.dependency === 'tar' &&
        root.severity === 'high';
      if (!isPicomatch && !isTar)
        throw new Error(`Dependency audit blocks release: ${root.name} (${root.severity}) ${root.url}`);
      if (!options.allowKnownBuildAdvisory) {
        const packageName = isPicomatch ? 'picomatch' : 'tar';
        throw new Error(`Dependency audit blocks release: ${root.url}. No patched ${packageName} release is available. Review docs/DESKTOP.md; accepting this build-only risk requires ${knownBuildAdvisoryFlag}.`);
      }
      if ((options.now ?? new Date()).getTime() >= Date.parse(expires)) {
        throw new Error('The build-advisory exception expired. Review upstream fixes before releasing.');
      }
      if (isPicomatch) {
        const picomatch = audit.vulnerabilities.picomatch;
        if (!picomatch?.nodes.length || !picomatch.nodes.every(node =>
          lock.packages[node]?.version === '4.0.7' && lock.packages[node]?.dev === true) ||
          !item.nodes.length || !item.nodes.every(node => lock.packages[node]?.dev === true)) {
          throw new Error('The advisory exception requires picomatch 4.0.7 and development-only affected dependencies.');
        }
        accepted.add(`WARNING: explicitly accepted ${advisoryUrl} for build-only picomatch 4.0.7 through 2026-12-18. Never process untrusted glob patterns during this build.`);
      } else {
        const tar = audit.vulnerabilities.tar;
        if (!tar?.nodes.length || !tar.nodes.every(node =>
          lock.packages[node]?.version !== undefined && semverMajor(lock.packages[node]?.version) === 7 && lock.packages[node]?.dev === true) ||
          !item.nodes.length || !item.nodes.every(node => lock.packages[node]?.dev === true)) {
          throw new Error('The advisory exception requires development-only tar 7.x dependencies.');
        }
        accepted.add(`WARNING: explicitly accepted tar high-severity ${root.url} for build-only tar 7.x through 2026-12-18. Do not extract untrusted archives during this build.`);
      }
    }
  }
  return [...accepted];
}

export async function auditReleaseDependencies(allowKnownBuildAdvisory = false) {
  const cli = process.env.npm_execpath;
  if (!cli) throw new Error('Run the release audit through npm run.');
  let stdout: string;
  try {
    ({ stdout } = await capture(process.execPath, [cli, 'audit', '--json'], { timeout: 60_000, maxBuffer: 8 * 1024 ** 2 }));
  } catch (error) {
    const failure = error as { code?: unknown; stdout?: unknown };
    if (failure.code !== 1 || typeof failure.stdout !== 'string') throw error;
    stdout = failure.stdout;
  }
  const report: unknown = JSON.parse(stdout);
  const lock: unknown = JSON.parse(await readFile('package-lock.json', 'utf8'));
  const counts = auditSchema.parse(report).metadata.vulnerabilities;
  console.log(`Native npm audit: ${counts.moderate} moderate, ${counts.high} high, ${counts.critical} critical findings.`);
  const warnings = assertReleaseAudit(report, lock, { allowKnownBuildAdvisory });
  for (const warning of warnings) console.warn(warning);
  console.log(warnings.length ? 'Release audit passed with the explicit build-advisory acceptance.' : 'Release audit passed: no high/critical findings.');
}
