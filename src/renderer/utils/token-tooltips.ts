/**
 * Short hover texts for the node editor's "Insert" token buttons. Derived purely from a token's
 * syntax — its tag name and optional [var] segment — so it cannot drift from the tags the engine
 * accepts (src/core/asks.ts): example labels and option lists are never parsed. A token whose tag
 * is unknown gets no tooltip.
 */

const TAG_TOOLTIPS: Record<string, string> = {
  ask: 'Ask a text question when the run starts',
  fileRead: 'Ask by picking a file; its contents are inserted',
  filePath: 'Ask by picking a file; its path is inserted',
  chooseOne: 'Ask the person to choose one option',
  pickOne: 'Ask the person to choose one option',
  chooseMany: 'Ask the person to choose any number of options',
  pickMany: 'Ask the person to choose any number of options',
  start: "The Start node's task text",
  input: "The previous step's output",
  output: "This node's own output",
  item: 'The current For each item',
  index: 'The current For each item number',
  vars: 'An answer saved as a run variable',
  project: 'The project folder',
  loop: 'The feedback from the loop round',
  nodes: "Another node's output",
  in: 'A value wired into this node under a port name',
};

/** The tooltip for one insert token, or undefined when the token's tag is not known. */
export function tokenTooltip(token: string): string | undefined {
  const head = token.match(/^\{\{\s*([A-Za-z][\w-]*)/)?.[1];
  if (!head) return undefined;
  const base = TAG_TOOLTIPS[head];
  if (!base) return undefined;
  const varName = token.match(/\[([^\]]*)\]/)?.[1];
  return varName ? `${base}, saved as {{vars.${varName}}}` : base;
}
