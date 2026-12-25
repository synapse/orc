// Mirrors the canonical zod-only companion contract into the Expo app and verifies dependency parity.
// Usage: node scripts/sync-companion-contract.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'src/core/companion-contract.ts');
const target = path.join(root, 'mobile/src/contract.ts');
const rootPackage = path.join(root, 'package.json');
const mobilePackage = path.join(root, 'mobile/package.json');
const header = '// GENERATED FILE — do not edit. Source: src/core/companion-contract.ts\n// Regenerate with: node scripts/sync-companion-contract.mjs\n';

export function expectedContract() {
  return header + fs.readFileSync(source, 'utf8');
}

export function zodParityError() {
  let rootPkg;
  let mobilePkg;
  try { rootPkg = JSON.parse(fs.readFileSync(rootPackage, 'utf8')); } catch { return 'Cannot read root package.json'; }
  try { mobilePkg = JSON.parse(fs.readFileSync(mobilePackage, 'utf8')); } catch { return 'Cannot read mobile/package.json'; }
  const rootZod = rootPkg?.dependencies?.zod;
  const mobileZod = mobilePkg?.dependencies?.zod;
  if (typeof rootZod !== 'string' || !rootZod) return 'Root package.json does not declare zod';
  if (typeof mobileZod !== 'string' || !mobileZod) return 'mobile/package.json does not declare zod';
  if (rootZod !== mobileZod) return `zod version mismatch: root ${rootZod} vs mobile ${mobileZod}`;
  return null;
}

function main() {
  const check = process.argv.includes('--check');
  const expected = expectedContract();
  const parity = zodParityError();
  if (parity) {
    console.error(`sync-companion-contract: ${parity}`);
    process.exit(1);
  }
  if (check) {
    let current = '';
    try { current = fs.readFileSync(target, 'utf8'); } catch {
      console.error('sync-companion-contract: mobile/src/contract.ts is missing; run node scripts/sync-companion-contract.mjs');
      process.exit(1);
    }
    if (current !== expected) {
      console.error('sync-companion-contract: mobile/src/contract.ts is out of date; run node scripts/sync-companion-contract.mjs');
      process.exit(1);
    }
    return;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, expected);
  console.log('sync-companion-contract: updated mobile/src/contract.ts');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
