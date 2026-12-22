import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const badge = read('../src/renderer/components/CommunityBadge.tsx');
const workflowLibrary = read('../src/renderer/components/WorkflowLibrary.tsx');
const library = read('../src/renderer/components/Library.tsx');
const skillsLibrary = read('../src/renderer/components/skills/SkillsLibrary.tsx');
const libraryRow = read('../src/renderer/components/LibraryRow.tsx');
const nodeEditor = read('../src/renderer/components/NodeEditor.tsx');
const preview = read('../src/renderer/components/WorkflowPreview.tsx');
const orcNode = read('../src/renderer/components/OrcNode.tsx');
const workflowModel = read('../src/renderer/components/workflow-model.ts');
const workflowDocument = read('../src/renderer/hooks/useWorkflowDocument.ts');
const documentCommands = read('../src/renderer/hooks/useDocumentCommands.ts');

test('the community signal is a popover badge, not a per-row warning strip', () => {
  assert.doesNotMatch(badge, /UntrustedStrip/);
  assert.doesNotMatch(badge, /review before use/i);
  assert.match(badge, /PopoverTrigger/);
  assert.match(badge, /communitySourceUrl/);
  assert.match(badge, /data-testid="community-popover"/);
});

test('the community badge opens on hover and ships an icon and a pill presentation', () => {
  // Nodes and skills get the compact globe by default; only workflow cards opt into the pill.
  assert.match(badge, /variant = 'icon'/);
  assert.match(workflowLibrary, /variant="pill"/, 'community workflow cards carry the pill');
  // The pill is the labelled presentation; the icon variant stays text-free.
  assert.match(badge, /PILL_TRIGGER_CLASS/);
  assert.match(badge, /\{isPill && 'Community'\}/);
  // Both presentations use the same compact globe mark.
  assert.match(badge, /Icon name="globe" size=\{12\}/);
  // Hover opens the popover after a short delay; leaving the trigger or the popover schedules the close.
  assert.match(badge, /OPEN_DELAY_MS/);
  assert.match(badge, /onMouseEnter/);
  assert.match(badge, /onMouseLeave/);
  // The popover sits centered above the mark.
  assert.match(badge, /side="top"/);
  assert.match(badge, /align="center"/);
  // The mark keeps its space while a long title next to it truncates.
  assert.match(badge, /shrink-0/);
  assert.match(libraryRow, /truncate/);
  // In library rows the globe stays hidden until hover or focus — like the row actions — and
  // sits between the secondary actions and the + button, so the + is always the last item.
  assert.match(libraryRow, /opacity-0/);
  assert.match(libraryRow, /group-hover:opacity-100/);
  assert.match(libraryRow, /group-focus-within:opacity-100/);
  assert.ok(libraryRow.indexOf('{actions}') < libraryRow.indexOf('<CommunityBadge'), 'the globe renders after the row actions');
  assert.ok(libraryRow.indexOf('<CommunityBadge') < libraryRow.indexOf('{primary}'), 'the + button renders after the globe');
  assert.doesNotMatch(libraryRow, /self-start/);
});

test('library row actions carry no trailing margin; the row keeps a right padding', () => {
  // The +/attach buttons sit flush against the globe — spacing comes from the row, not button margins.
  assert.doesNotMatch(library, /icon-button[^"]*mr-1/, 'the node + button has no trailing margin');
  assert.doesNotMatch(skillsLibrary, /icon-button[^"]*mr-1/, 'the skill action buttons have no trailing margin');
  // Community skills carry no download/save button — both node and skill community rows go
  // through commit-only adoption (editor for nodes, attach for skills).
  assert.doesNotMatch(skillsLibrary, /save-community-skill|SaveCommunitySkillButton/, 'community skills have no download/save button');
  assert.doesNotMatch(skillsLibrary, /name="download"/, 'no download glyph anywhere in the skills library');
  assert.match(libraryRow, /pr-2/, 'the row keeps a right padding so the globe is not flush with the edge');
  // The +/attach/add button is wired as the row's primary action — the last item, after the globe.
  assert.match(library, /primary=\{<AddNodeButton/, 'the node + button is the row primary action');
  assert.match(skillsLibrary, /primary=\{<AttachSkillButton/, 'the skill attach button is the row primary action');
  assert.doesNotMatch(library, /actions=\{<AddNodeButton/, 'the node + button is never a secondary action');
  assert.doesNotMatch(skillsLibrary, /actions=\{<AttachSkillButton/, 'the skill attach button is never a secondary action');
});

test('built-in and community library rows render through one shared component', () => {
  assert.match(library, /<LibraryRow/, 'node rows');
  assert.match(skillsLibrary, /<LibraryRow/, 'skill rows');
  assert.doesNotMatch(library, /CommunityNodeRow/, 'the divergent community node row is gone');
  assert.doesNotMatch(skillsLibrary, /CommunitySkillRow/, 'the divergent community skill row is gone');
  // Community-ness is a prop on the shared row, not a second layout: amber border + provenance mark.
  assert.match(libraryRow, /source\?: CommunitySource/);
  assert.match(libraryRow, /border border-amber-500\/40/);
  assert.match(libraryRow, /<CommunityBadge/);
});

test('node and skill rows carry the workflow-card surface so they read as distinct items', () => {
  // Both lists render through LibraryRow; the surface lives there, not per list.
  assert.match(libraryRow, /border bg-card pr-2 text-card-foreground transition-colors/, 'rows get a card background and border');
  assert.doesNotMatch(libraryRow, /shadow-(sm|xs|md|lg|xl|2xl)/, 'rows carry no drop shadow');
  assert.match(libraryRow, /hover:border-ring\/60 hover:bg-accent/, 'hover matches the workflow-card border affordance');
  // Community rows keep the amber border and strengthen it on hover, like community workflow cards.
  assert.match(libraryRow, /border border-amber-500\/40 hover:border-amber-500\/70/, 'community rows keep the amber border on the card surface');
});

test('dragging a library row shows a compact icon-and-name ghost, not the default row snapshot', () => {
  // Both lists render through LibraryRow, so the custom drag image lives there.
  assert.match(libraryRow, /function createDragGhost/, 'a drag ghost is built for the row');
  assert.match(libraryRow, /querySelector\('\.node-icon'\)\?\.cloneNode/, 'the ghost reuses the row icon chip');
  assert.match(libraryRow, /setDragImage\(ghost, 18, hotspotY\)/, 'the ghost replaces the default drag image, hotspotted on the icon');
  assert.match(libraryRow, /onDragStart\?\.\(event\)/, 'the callers data payload is set before the ghost is installed');
  assert.match(libraryRow, /addEventListener\('dragend', \(\) => ghost\.remove\(\)/, 'the ghost is removed when the drag ends');
  assert.match(libraryRow, /onDragStart=\{handleDragStart\}/, 'the row wires the ghost handler, not the raw caller handler');
});

test('no library surface renders the old untrusted strip or its copy', () => {
  const surfaces: [string, string][] = [
    ['WorkflowLibrary', workflowLibrary], ['Library', library], ['SkillsLibrary', skillsLibrary], ['NodeEditor', nodeEditor],
  ];
  for (const [name, src] of surfaces) {
    assert.doesNotMatch(src, /UntrustedStrip/, `${name} must not render the strip`);
    // The warning copy fires once, as the adopt-time toast from App.tsx — never on library rows/cards.
    assert.doesNotMatch(src, /Untrusted community content/, `${name} must not carry the warning copy`);
  }
});

test('community rows, cards, editors and the preview carry the amber border', () => {
  assert.match(libraryRow, /border border-amber-500\/40/, 'community node and skill rows');
  assert.match(workflowLibrary, /border-amber-500\/50/, 'community workflow cards');
  assert.match(nodeEditor, /border-amber-500\/50/, 'community node editor');
  assert.match(preview, /border-amber-500\/50/, 'community workflow preview');
});

test('workflow cards open a read-only graph preview over the shared canvas renderers', () => {
  assert.match(workflowLibrary, /data-testid="workflow-inspect"/, 'card click target');
  assert.match(workflowLibrary, /<WorkflowPreview/, 'card opens the preview');
  assert.match(preview, /nodeTypes/, 'preview reuses the canvas node renderers');
  assert.match(preview, /edgeTypes/, 'preview reuses the canvas edge renderers');
  assert.match(preview, /toFlow\(/, 'preview reuses the workflow→flow conversion');
  assert.match(preview, /nodesDraggable=\{false\}/, 'preview is read-only');
  assert.match(preview, /nodesConnectable=\{false\}/, 'preview is read-only');
  assert.match(preview, /elementsSelectable=\{false\}/, 'preview is read-only');
});

test('a community node on the canvas carries an amber globe with a review tooltip, left of the info icon', () => {
  // The globe renders whenever the node carries the in-memory provenance marker — no description required.
  assert.match(orcNode, /data-testid="community-node-badge"/, 'the canvas globe has a stable test id');
  assert.match(orcNode, /Icon name="globe"/, 'the globe glyph');
  assert.match(orcNode, /Community node\. Review \$\{data\.name[^}]*\} before use/, 'the aria-label names the node and asks for review before use');
  // It renders independently of the info icon (which only shows with a description) and to its left.
  assert.ok(orcNode.indexOf('data-testid="community-node-badge"') < orcNode.indexOf('data-testid="node-info"'), 'the globe sits left of the info icon');
  assert.ok(orcNode.indexOf('{data.source && (') < orcNode.indexOf('{description && ('), 'the globe has its own gate, not the description gate');
  assert.match(orcNode, /text-amber-600/, 'the globe carries the amber community signal');
  // The marker is carried in node data but never persisted.
  assert.match(workflowModel, /source\?: CommunitySource/, 'the canvas data type carries the marker');
  assert.match(workflowModel, /toDoc/, 'toDoc is kept for the persisted document');
});

test('canvas nodes keep their provenance marker through add, replace and save', () => {
  // insertNode carries the marker into the canvas data…
  assert.match(workflowDocument, /communitySourceOf\(entry\)/, 'insertNode derives the marker from the entry');
  assert.match(workflowDocument, /\.\.\.\(source \? \{ source \} : \{\}\)/, 'the canvas data carries the marker');
  // …replaceNode falls back to the existing marker when the re-validated entry lost it…
  assert.match(workflowDocument, /communitySourceOf\(entry\) \?\? node\.data\.source/, 'replaceNode keeps the existing marker');
  // …and the add-via-editor-dialog path re-attaches it once the dialog re-validates and strips it.
  assert.match(documentCommands, /communitySourceOf\(editing\.entry\)/, 'saveNode re-reads the marker from the editing entry');
  assert.match(documentCommands, /source \? \{ \.\.\.entry, source \} : entry/, 'the re-attached marker rides the insert');
});
