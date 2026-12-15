import type { LibraryEntry } from '../../core/library.ts';

/** Node types that belong to the Flow category. */
export const FLOW_NODE_TYPES = ['router', 'condition', 'foreach', 'loop', 'parallel', 'serial', 'merge', 'vote', 'approval', 'plan', 'subworkflow', 'text', 'notify', 'redact', 'validate', 'compare', 'assert', 'discover', 'http', 'wait', 'file-read', 'file-write', 'git', 'json', 'filter', 'replace', 'variable'];

/** Sidebar tabs for the nodes library. `Built-in` is the union of the old Essentials / Flow / Scripts tabs. */
export const NODE_FILTERS = ['All', 'Built-in', 'Custom'] as const;

export type NodeCategory = 'Essentials' | 'Flow' | 'Scripts' | 'Custom';

export function nodeCategory(entry: LibraryEntry): NodeCategory {
  if (!entry.builtin) return 'Custom';
  if (entry.type === 'script' || entry.type === 'code') return 'Scripts';
  return FLOW_NODE_TYPES.includes(entry.type) ? 'Flow' : 'Essentials';
}

/** Type line shown under the node name in the sidebar. */
export function nodeSummary(entry: LibraryEntry) {
  if (entry.type === 'code') return `Script · ${entry.config.language}`;
  if (entry.type === 'script') return entry.config.branch ? 'Command · pass/fail' : 'Command';
  if (entry.type === 'review') return 'Review · 2 exits';
  if (entry.type === 'agent') return 'Agent';
  return FLOW_NODE_TYPES.includes(entry.type) ? 'Flow' : 'Control';
}

export function nodeMatchesFilter(entry: LibraryEntry, filter: string): boolean {
  if (filter === 'All') return true;
  if (filter === 'Built-in') return nodeCategory(entry) !== 'Custom';
  return nodeCategory(entry) === filter;
}
