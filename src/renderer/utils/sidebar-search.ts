/** Selector for the search field rendered by the active sidebar section (one per section). */
export const SIDEBAR_SEARCH_SELECTOR = '.library-pane input[type="search"]';

/**
 * Focus the active sidebar's search field. Returns false when no field is rendered.
 * The caller is responsible for only calling this while the sidebar is open — a collapsed
 * desktop panel keeps the input mounted at zero width, and focusing it would move focus
 * into an invisible panel.
 */
export function focusSidebarSearch(): boolean {
  const field = document.querySelector<HTMLInputElement>(SIDEBAR_SEARCH_SELECTOR);
  if (!field) return false;
  field.focus();
  return true;
}
