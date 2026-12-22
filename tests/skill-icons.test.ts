import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BUILTIN_SKILLS } from '../src/core/catalogs.ts';
import { NODE_ICONS } from '../src/core/library.ts';

const skillsJson = JSON.parse(fs.readFileSync(new URL('../src/core/data/skills.json', import.meta.url), 'utf8')) as { id: string; icon: string }[];
const iconSource = fs.readFileSync(new URL('../src/renderer/components/Icon.tsx', import.meta.url), 'utf8');

function registry(): Map<string, string> {
  const start = iconSource.indexOf('const icons');
  assert.ok(start >= 0, 'Icon.tsx defines an icons registry');
  const brace = iconSource.indexOf('{', start);
  const end = iconSource.indexOf('\n};', brace);
  assert.ok(brace > start && end > brace, 'icons registry closes');
  const body = iconSource.slice(brace, end);
  const entries = new Map<string, string>();
  for (const match of body.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*)):\s*([A-Z][A-Za-z0-9]*)/g)) {
    entries.set(match[1] ?? match[2]!, match[3]!);
  }
  return entries;
}

function importedComponents(): Set<string> {
  const match = iconSource.match(/import\s*\{([\s\S]*?)\}\s*from\s*'lucide-react'/);
  assert.ok(match, 'Icon.tsx imports from lucide-react');
  return new Set([...match[1]!.matchAll(/\b([A-Z][A-Za-z0-9]*)\b/g)].map((m) => m[1]!));
}

test('every icon in skills.json is registered in the Icon component', () => {
  assert.ok(skillsJson.length > 0, 'skills.json is non-empty');
  const distinct = [...new Set(skillsJson.map((s) => s.icon))];
  assert.ok(distinct.length > 0);
  const entries = registry();
  const imports = importedComponents();
  for (const icon of distinct) {
    const component = entries.get(icon);
    assert.ok(component, `skills.json icon "${icon}" has an entry in the Icon registry`);
    assert.ok(imports.has(component!), `Icon registry component ${component} for "${icon}" is imported from lucide-react`);
  }
});

test('the four previously unregistered skill icons resolve to their exact Lucide components', () => {
  const expected: Record<string, string> = {
    feather: 'Feather',
    grid: 'Grid3x3',
    lighthouse: 'Lighthouse',
    shield: 'Shield',
  };
  const entries = registry();
  for (const [name, component] of Object.entries(expected)) {
    assert.ok(iconSource.includes(`${name}: ${component}`), `Icon registry contains entry "${name}: ${component}"`);
    assert.equal(entries.get(name), component, `"${name}" resolves to ${component}`);
  }
  assert.equal(new Set(Object.values(expected)).size, 4, 'the four components are pairwise distinct');
});

test('NODE_ICONS includes every icon used by skills.json', () => {
  const palette = new Set(NODE_ICONS);
  for (const icon of new Set(skillsJson.map((s) => s.icon))) {
    assert.ok(palette.has(icon), `NODE_ICONS includes "${icon}" used by skills.json`);
  }
});

test('BUILTIN_SKILLS carry the icon from skills.json for every entry', () => {
  assert.equal(BUILTIN_SKILLS.length, skillsJson.length);
  const byId = new Map(skillsJson.map((s) => [s.id, s.icon]));
  for (const skill of BUILTIN_SKILLS) {
    assert.equal(skill.icon, byId.get(skill.id), `BUILTIN_SKILLS icon for ${skill.id} matches skills.json`);
  }
});

test('Icon falls back to Bot for unknown names', () => {
  assert.match(iconSource, /\?\? Bot/, 'Icon lookup falls back to Bot');
  const entries = registry();
  assert.ok(!entries.has(''), 'empty name is not a registry key');
  assert.ok(!entries.has('does-not-exist'), 'unknown name is not a registry key');
});
