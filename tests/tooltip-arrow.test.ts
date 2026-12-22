import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tooltipArrowIsOnEdge, type ArrowRect } from '../src/core/tooltip-arrow.ts';

// Rects are the measured Chrome geometry for a 14.1px diamond (size-2.5, rotate-45).
const rect = (left: number, top: number, right: number, bottom: number): ArrowRect => ({ left, top, right, bottom });
// Arrow centred `fromEdge` px inside the anchor edge, centred on the cross axis.
const onEdgeArrow = (popup: ArrowRect, side: 'top' | 'bottom' | 'left' | 'right', fromEdge: number, crossOffset = 0): ArrowRect => {
  const cx = (popup.left + popup.right) / 2 + crossOffset;
  const cy = (popup.top + popup.bottom) / 2 + crossOffset;
  const d = 7.05;
  if (side === 'top') return rect(cx - d, popup.bottom - fromEdge - d, cx + d, popup.bottom - fromEdge + d);
  if (side === 'bottom') return rect(cx - d, popup.top + fromEdge - d, cx + d, popup.top + fromEdge + d);
  if (side === 'left') return rect(popup.right - fromEdge - d, cy - d, popup.right - fromEdge + d, cy + d);
  return rect(popup.left + fromEdge - d, cy - d, popup.left + fromEdge + d, cy + d);
};

const popup55 = rect(0, 0, 55, 28);
const text55 = rect(12, 6, 43, 22);

test('top arrow centred 2px from the bottom edge with tip-only text overlap passes', () => {
  assert.equal(tooltipArrowIsOnEdge(popup55, onEdgeArrow(popup55, 'top', 2), 'top', [text55]), true);
});

test('pre-fix top arrow (8px from the bottom edge, inside the popup) fails', () => {
  assert.equal(tooltipArrowIsOnEdge(popup55, onEdgeArrow(popup55, 'top', 8), 'top', [text55]), false);
});

test('bottom arrow centred 2px from the top edge passes', () => {
  const popup = rect(0, 0, 80, 28);
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'bottom', 2), 'bottom', [rect(12, 6, 68, 22)]), true);
});

test('right arrow centred 1px from the left edge passes', () => {
  const popup = rect(0, 0, 64, 28);
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'right', 1), 'right', [rect(12, 6, 52, 22)]), true);
});

test('left arrow centred 1px from the right edge passes', () => {
  const popup = rect(0, 0, 64, 28);
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'left', 1), 'left', [rect(12, 6, 52, 22)]), true);
});

test('pre-fix left/right arrow (17px from the anchor edge, on the cross axis) fails', () => {
  const popup = rect(0, 0, 64, 28);
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'left', 17), 'left', [rect(12, 6, 52, 22)]), false);
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'right', 17), 'right', [rect(12, 6, 52, 22)]), false);
});

test('an arrow on the wrong edge fails even though it protrudes and clears the text', () => {
  // Top-side popup, arrow centred on the left edge instead of the bottom edge.
  assert.equal(tooltipArrowIsOnEdge(popup55, onEdgeArrow(popup55, 'left', 1), 'top', [text55]), false);
});

test('an arrow whose centre lies outside the popup cross-axis span fails', () => {
  assert.equal(tooltipArrowIsOnEdge(popup55, onEdgeArrow(popup55, 'top', 2, -37.5), 'top', [text55]), false);
});

test('align="end" offset does not fail: the centre only needs to stay inside the popup span', () => {
  const popup = rect(0, 0, 105, 28);
  // Measured transcript tooltip: centre 19.9px from the right edge (32.6px off the midpoint).
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'top', 2, 32.6), 'top', [rect(12, 6, 93, 22)]), true);
});

test('overlap is measured against the diamond, not its bounding box', () => {
  const popup = rect(0, 0, 64, 28);
  // Text rect starts at x=4: the bbox overlaps by ~57px^2, the diamond tip by ~16px^2.
  assert.equal(tooltipArrowIsOnEdge(popup, onEdgeArrow(popup, 'right', 1), 'right', [rect(4, 6, 52, 22)]), true);
});

test('a text rect covering the whole popup makes the tip overlap too much', () => {
  assert.equal(tooltipArrowIsOnEdge(popup55, onEdgeArrow(popup55, 'top', 2), 'top', [rect(0, 0, 55, 28)]), false);
});
