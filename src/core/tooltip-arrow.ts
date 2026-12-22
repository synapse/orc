/**
 * Pure geometry for the tooltip-arrow smoke guard. No DOM, no imports: the smoke
 * helper injects this function's source into the renderer (`fn.toString()`), so it
 * must stay self-contained — no closures over module constants.
 *
 * A fixed arrow sits on the anchor-facing popup edge: its centre is 1–2px from that
 * edge, it protrudes 5–6px past it, and only the diamond tip touches the text line.
 * The pre-fix arrow floated inside the popup (centre 8–17px from the anchor edge,
 * protrusion ≤0.1px, covering ~100px² of text), so each rule below separates the two.
 */

/** Physical (already RTL-resolved) side the popup sits on. */
export type PhysicalTooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface ArrowRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * True when the arrow sits on the anchor-facing edge of the popup, protrudes past
 * it, stays inside the popup's cross-axis span, and overlaps the text rects only
 * with the diamond tip. Overlap is measured against the rotated diamond, not its
 * bounding box: for left/right the bbox never reaches the `px-3` text inset, so a
 * bbox test there could never fail.
 */
export function tooltipArrowIsOnEdge(
  popup: ArrowRect,
  arrow: ArrowRect,
  side: PhysicalTooltipSide,
  textRects: readonly ArrowRect[],
): boolean {
  const cx = (arrow.left + arrow.right) / 2;
  const cy = (arrow.top + arrow.bottom) / 2;
  let anchorDistance: number;
  let protrudes: boolean;
  let crossAxisInside: boolean;
  if (side === 'top') {
    anchorDistance = popup.bottom - cy;
    protrudes = arrow.bottom > popup.bottom + 2;
    crossAxisInside = cx >= popup.left - 4 && cx <= popup.right + 4;
  } else if (side === 'bottom') {
    anchorDistance = cy - popup.top;
    protrudes = arrow.top < popup.top - 2;
    crossAxisInside = cx >= popup.left - 4 && cx <= popup.right + 4;
  } else if (side === 'left') {
    anchorDistance = popup.right - cx;
    protrudes = arrow.right > popup.right + 2;
    crossAxisInside = cy >= popup.top - 4 && cy <= popup.bottom + 4;
  } else {
    anchorDistance = cx - popup.left;
    protrudes = arrow.left < popup.left - 2;
    crossAxisInside = cy >= popup.top - 4 && cy <= popup.bottom + 4;
  }
  if (!protrudes || anchorDistance > 4 || !crossAxisInside) return false;

  // Diamond vertices of the rotate-45 square: centre ± half the bbox in each axis.
  let diamond: Array<[number, number]> = [
    [cx, arrow.top],
    [arrow.right, cy],
    [cx, arrow.bottom],
    [arrow.left, cy],
  ];
  let overlap = 0;
  for (const text of textRects) {
    const clip = (inside: (p: [number, number]) => boolean, intersect: (a: [number, number], b: [number, number]) => [number, number]) => {
      const out: Array<[number, number]> = [];
      for (let i = 0; i < diamond.length; i++) {
        const current = diamond[i];
        const previous = diamond[(i + diamond.length - 1) % diamond.length];
        const currentInside = inside(current);
        const previousInside = inside(previous);
        if (currentInside) {
          if (!previousInside) out.push(intersect(previous, current));
          out.push(current);
        } else if (previousInside) {
          out.push(intersect(previous, current));
        }
      }
      diamond = out;
    };
    clip((p) => p[0] >= text.left, (a, b) => [text.left, a[1] + ((b[1] - a[1]) * (text.left - a[0])) / (b[0] - a[0])]);
    clip((p) => p[0] <= text.right, (a, b) => [text.right, a[1] + ((b[1] - a[1]) * (text.right - a[0])) / (b[0] - a[0])]);
    clip((p) => p[1] >= text.top, (a, b) => [a[0] + ((b[0] - a[0]) * (text.top - a[1])) / (b[1] - a[1]), text.top]);
    clip((p) => p[1] <= text.bottom, (a, b) => [a[0] + ((b[0] - a[0]) * (text.bottom - a[1])) / (b[1] - a[1]), text.bottom]);
    let area2 = 0;
    for (let i = 0; i < diamond.length; i++) {
      const [x1, y1] = diamond[i];
      const [x2, y2] = diamond[(i + 1) % diamond.length];
      area2 += x1 * y2 - x2 * y1;
    }
    overlap += Math.abs(area2) / 2;
    // Restore the full diamond for the next text rect.
    diamond = [
      [cx, arrow.top],
      [arrow.right, cy],
      [cx, arrow.bottom],
      [arrow.left, cy],
    ];
  }
  return overlap <= 40;
}
