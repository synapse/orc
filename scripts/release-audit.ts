import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { capture } from './desktop-common.ts';

export const knownBuildAdvisoryFlag = '--allow-known-build-advisory';
const advisoryUrl = 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf';
const expires = '2026-12-19T00:00:00Z';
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

/** Full audit, with an explicit, expiring acceptance of one build-only advisory. */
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
      const known = root.url === advisoryUrl && root.name === 'picomatch' && root.dependency === 'picomatch' &&
        root.severity === 'high' && root.range === '<=4.0.7';
      if (!known) throw new Error(`Dependency audit blocks release: ${root.name} (${root.severity}) ${root.url}`);
      if (!options.allowKnownBuildAdvisory) {
        throw new Error(`Dependency audit blocks release: ${advisoryUrl}. No patched picomatch release is available. Review docs/DESKTOP.md; accepting this build-only risk requires ${knownBuildAdvisoryFlag}.`);
      }
      if ((options.now ?? new Date()).getTime() >= Date.parse(expires)) {
        throw new Error('The build-advisory exception expired. Review upstream fixes before releasing.');
      }
      const picomatch = audit.vulnerabilities.picomatch;
      if (!picomatch?.nodes.length || !picomatch.nodes.every(node =>
        lock.packages[node]?.version === '4.0.7' && lock.packages[node]?.dev === true) ||
        !item.nodes.length || !item.nodes.every(node => lock.packages[node]?.dev === true)) {
        throw new Error('The advisory exception requires picomatch 4.0.7 and development-only affected dependencies.');
      }
      accepted.add(`WARNING: explicitly accepted ${advisoryUrl} for build-only picomatch 4.0.7 through 2026-12-18. Never process untrusted glob patterns during this build.`);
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
