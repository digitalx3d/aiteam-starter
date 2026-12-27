/**
 * Where a tooltip goes, given the thing it describes. Pure, so it is unit
 * tested (tooltip-place.test.mjs) and the component only measures and applies.
 *
 * Above the anchor by default; below when there is not room above; then
 * shifted sideways so it never leaves the screen. The arrow follows the
 * anchor (or the pointer, on a wide anchor) so it still points at the right
 * thing after a shift.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Placement {
  left: number;
  top: number;
  side: "top" | "bottom";
  /** Arrow position from the tooltip's left edge, in px. */
  arrowX: number;
}

/** Gap between anchor and tooltip, and the minimum distance from screen edges. */
export const TIP_GAP = 8;
export const TIP_MARGIN = 8;
/** Anchors wider than this point at the pointer (or near their start), not their middle. */
export const WIDE_ANCHOR = 240;
const ARROW_INSET = 12;

export function placeTooltip(
  anchor: Box,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
  pointerX?: number | null
): Placement {
  const anchorBottom = anchor.top + anchor.height;
  const roomAbove = anchor.top - TIP_GAP - TIP_MARGIN;
  const roomBelow = viewport.height - anchorBottom - TIP_GAP - TIP_MARGIN;

  let side: "top" | "bottom" = "top";
  if (tip.height > roomAbove && roomBelow > roomAbove) side = "bottom";

  let top = side === "top" ? anchor.top - TIP_GAP - tip.height : anchorBottom + TIP_GAP;
  top = clamp(top, TIP_MARGIN, Math.max(TIP_MARGIN, viewport.height - TIP_MARGIN - tip.height));

  // The point the arrow aims at.
  let aim = anchor.left + anchor.width / 2;
  if (anchor.width > WIDE_ANCHOR) {
    aim =
      typeof pointerX === "number"
        ? clamp(pointerX, anchor.left, anchor.left + anchor.width)
        : anchor.left + Math.min(anchor.width / 2, WIDE_ANCHOR / 2);
  }

  const maxLeft = Math.max(TIP_MARGIN, viewport.width - TIP_MARGIN - tip.width);
  const left = clamp(aim - tip.width / 2, TIP_MARGIN, maxLeft);
  const arrowX = clamp(aim - left, ARROW_INSET, Math.max(ARROW_INSET, tip.width - ARROW_INSET));

  return { left: Math.round(left), top: Math.round(top), side, arrowX: Math.round(arrowX) };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
