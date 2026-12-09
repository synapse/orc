export type FadeEdge = 'top' | 'bottom' | 'left' | 'right';

/**
 * The edges one fade instance watches: all on a single axis. A scroll region is measured
 * per axis (vertical uses scrollHeight/clientHeight/scrollTop, horizontal uses
 * scrollWidth/clientWidth/scrollLeft), so a mixed set like ['top', 'right'] cannot be
 * honoured — the type rejects it instead of silently dropping the off-axis edges.
 */
export type FadeEdgeSet = Array<'top' | 'bottom'> | Array<'left' | 'right'>;

/**
 * Which fade edges should show for a scrollable/clipped region. Vertical edges use the
 * scrollHeight/clientHeight axis, horizontal edges the scrollWidth/clientWidth axis.
 * A fade hides itself when the region is pinned to that edge.
 */
export function activeFadeEdges({ scrollSize, clientSize, offset, edges }: {
  scrollSize: number;
  clientSize: number;
  offset: number;
  edges: FadeEdgeSet;
}): FadeEdge[] {
  if (scrollSize <= clientSize + 1) return [];
  const watched: FadeEdge[] = edges; // single-axis set, widened only for reading
  const vertical = watched.some((edge) => edge === 'top' || edge === 'bottom');
  const active: FadeEdge[] = [];
  if (vertical) {
    if (watched.includes('top') && offset > 1) active.push('top');
    if (watched.includes('bottom') && offset + clientSize < scrollSize - 1) active.push('bottom');
  } else {
    if (watched.includes('left') && offset > 1) active.push('left');
    if (watched.includes('right') && offset + clientSize < scrollSize - 1) active.push('right');
  }
  return active;
}
