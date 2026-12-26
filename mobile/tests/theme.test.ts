import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { darkColors, lightColors, radius } from '../src/theme.ts';

const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktopCss = fs.readFileSync(path.resolve(mobileRoot, '../src/renderer/styles.css'), 'utf8');

/** Pulls one flat CSS declaration block so token parity checks read the desktop source of truth. */
function cssBlock(selector: string): Record<string, string> {
  const pattern = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`);
  const match = pattern.exec(desktopCss);
  assert.ok(match, `desktop styles.css defines ${selector}`);
  const vars: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const entry = /(--[a-z-]+):\s*([^;]+);/.exec(line);
    if (entry) vars[entry[1]] = entry[2].trim();
  }
  return vars;
}

const lightVars = cssBlock(':root, [data-theme="neutral"]');
const darkVars = cssBlock('.dark');

/** Desktop token → mobile ThemeColors key, so the two apps cannot drift apart silently. */
const parity: [cssVar: string, mobileKey: keyof typeof lightColors][] = [
  ['--background', 'bg'],
  ['--card', 'surface'],
  ['--secondary', 'fill'],
  ['--border', 'border'],
  ['--foreground', 'text'],
  ['--muted-foreground', 'muted'],
  ['--primary', 'primary'],
  ['--primary-foreground', 'onPrimary'],
  ['--secondary', 'secondary'],
  ['--secondary-foreground', 'onSecondary'],
  ['--destructive', 'destructive'],
  ['--success', 'success'],
  ['--warning', 'warning'],
  ['--info', 'info'],
  ['--ring', 'ring'],
];

test('mobile light palette mirrors the desktop neutral light tokens', () => {
  for (const [cssVar, mobileKey] of parity) {
    assert.equal(
      String(lightColors[mobileKey]).toLowerCase(),
      String(lightVars[cssVar]).toLowerCase(),
      `${mobileKey} should match desktop ${cssVar}`,
    );
  }
});

test('mobile dark palette mirrors the desktop neutral dark tokens', () => {
  for (const [cssVar, mobileKey] of parity) {
    assert.equal(
      String(darkColors[mobileKey]).toLowerCase(),
      String(darkVars[cssVar]).toLowerCase(),
      `${mobileKey} should match desktop ${cssVar}`,
    );
  }
});

test('mobile radii follow the desktop control and card radii', () => {
  // Desktop: rounded-md controls (0.375rem) and rounded-xl cards (0.75rem) on a 0.625rem base.
  assert.equal(radius.sm, 6);
  assert.equal(radius.md, 12);
});

test('the theme follows the system appearance like the desktop Light/Dark/Auto preference', () => {
  const source = fs.readFileSync(path.join(mobileRoot, 'src/theme-context.tsx'), 'utf8');
  assert.match(source, /useColorScheme/);
  assert.match(source, /ThemeProvider/);
  const root = fs.readFileSync(path.join(mobileRoot, 'app/_layout.tsx'), 'utf8');
  assert.match(root, /<ThemeProvider>/);
  const app = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8'));
  assert.equal(app.expo.userInterfaceStyle, 'automatic');
});

test('screens and components take colors only from the theme, never literal hex', () => {
  const roots = [path.join(mobileRoot, 'app'), path.join(mobileRoot, 'src/components')];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  for (const root of roots) walk(root);
  assert.ok(files.length > 0);
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const rel = path.relative(mobileRoot, file);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, `${rel} must not hard-code hex colors`);
    assert.doesNotMatch(source, /rgba?\(/, `${rel} must not hard-code rgb/rgba colors`);
  }
});
