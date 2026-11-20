import { auditReleaseDependencies, knownBuildAdvisoryFlag } from './release-audit.ts';

try {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== knownBuildAdvisoryFlag)) {
    throw new Error(`Usage: npm run audit:release -- [${knownBuildAdvisoryFlag}]`);
  }
  await auditReleaseDependencies(args.includes(knownBuildAdvisoryFlag));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
