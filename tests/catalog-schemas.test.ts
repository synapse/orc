import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildCatalogSchemas } from '../scripts/generate-catalog-schemas.ts';

const DIR = new URL('../src/core/data/schema/', import.meta.url);

test('catalog JSON schemas stay in sync with the runtime zod schemas', () => {
  const built = buildCatalogSchemas();
  for (const [file, json] of Object.entries(built)) {
    const onDisk = fs.readFileSync(new URL(file, DIR), 'utf8');
    assert.equal(onDisk, `${JSON.stringify(json, null, 2)}\n`, `${file} is stale; rerun: node scripts/generate-catalog-schemas.ts`);
  }
});

test('catalog JSON schemas document every option of the four catalogs', () => {
  const built = buildCatalogSchemas();
  for (const [file, json] of Object.entries(built)) {
    const schema = json as { $schema?: string; $id?: string; title?: string; description?: string; type?: string; items?: { type?: string } };
    assert.match(schema.$schema ?? '', /^https:\/\/json-schema\.org\/draft\/2020-12/, `${file}: draft 2020-12`);
    assert.equal(schema.$id, `orc-${file.replace('.schema.json', '').replace(/s$/, '')}-catalog`);
    assert.ok(schema.title?.includes(file.replace('.schema.json', '')), `${file}: title`);
    assert.ok((schema.description ?? '').length > 100, `${file}: description documents usage`);
    assert.equal(schema.type, 'array', `${file}: catalogs are arrays`);
  }
  const nodes = JSON.parse(JSON.stringify(built['nodes.schema.json'])) as { items: { properties: { type: { enum: string[] }; config: { anyOf: { title: string }[] } } } };
  assert.equal(nodes.items.properties.type.enum.length, 23, 'all node types');
  assert.equal(nodes.items.properties.config.anyOf.length, 23, 'config branch per node type');
  const providers = JSON.parse(JSON.stringify(built['providers.schema.json'])) as { items: { required: string[]; properties: Record<string, unknown> } };
  for (const field of ['id', 'name', 'kind', 'models', 'args', 'builtin']) assert.ok(field in providers.items.properties, `providers documents ${field}`);
  const skills = JSON.parse(JSON.stringify(built['skills.schema.json'])) as { items: { properties: Record<string, { pattern?: string }> } };
  assert.ok((skills.items.properties.instructionsFile?.pattern ?? '').includes('.md'), 'skills point at their Markdown file');
});
