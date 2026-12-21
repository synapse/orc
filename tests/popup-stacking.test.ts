import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('every floating popup wrapper stacks its positioner at isolate z-50, above dialog content', () => {
  // Base UI nests a popup portal inside the parent dialog's portal container
  // (PortalContext), so a popup wrapper that paints below the dialog's z-50
  // content becomes invisible and unclickable inside dialogs — synthetic clicks
  // in the smoke suite bypass hit-testing and never catch it. Tooltip, Popover
  // and DropdownMenu isolate their positioner at z-50; Select must match.
  for (const file of ['select', 'tooltip', 'popover', 'dropdown-menu']) {
    const source = read(`../src/renderer/components/ui/${file}.tsx`);
    assert.match(
      source,
      /Positioner[\s\S]{0,400}?className="isolate z-50"/,
      `${file} positioner carries isolate z-50`,
    );
  }
});