// Tests for tooltip placement (lib/tooltip-place.ts).
// Run from the app folder: node --test src/lib/tooltip-place.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./test-support/ts-resolve.mjs", import.meta.url));
const { placeTooltip, TIP_GAP, TIP_MARGIN } = await import("./tooltip-place.ts");

const VP = { width: 1440, height: 900 };
const TIP = { width: 200, height: 60 };

test("sits centered above an anchor with room", () => {
  const a = { left: 600, top: 400, width: 40, height: 20 };
  const p = placeTooltip(a, TIP, VP);
  assert.equal(p.side, "top");
  assert.equal(p.top, 400 - TIP_GAP - 60);
  assert.equal(p.left, 620 - 100);
  assert.equal(p.arrowX, 100);
});

test("flips below when the anchor is near the top of the screen", () => {
  const a = { left: 600, top: 20, width: 40, height: 20 };
  const p = placeTooltip(a, TIP, VP);
  assert.equal(p.side, "bottom");
  assert.equal(p.top, 40 + TIP_GAP);
});

test("stays above near the bottom of the screen", () => {
  const a = { left: 600, top: 880, width: 40, height: 16 };
  const p = placeTooltip(a, TIP, VP);
  assert.equal(p.side, "top");
  assert.ok(p.top + TIP.height <= 880);
});

test("shifts left at the right edge and the arrow still points at the anchor", () => {
  const a = { left: 1380, top: 400, width: 24, height: 24 };
  const p = placeTooltip(a, TIP, VP);
  assert.equal(p.left, VP.width - TIP_MARGIN - TIP.width);
  assert.equal(p.left + p.arrowX, 1392);
});

test("shifts right at the left edge, arrow kept off the rounded corner", () => {
  const a = { left: 0, top: 400, width: 10, height: 10 };
  const p = placeTooltip(a, TIP, VP);
  assert.equal(p.left, TIP_MARGIN);
  assert.equal(p.arrowX, 12);
});

test("a wide anchor aims at the pointer, not its middle", () => {
  const a = { left: 20, top: 400, width: 800, height: 40 };
  assert.equal(placeTooltip(a, TIP, VP, 300).left, 200);
  // No pointer (keyboard focus): near the start, not 420px away in the middle.
  assert.equal(placeTooltip(a, TIP, VP).left, 40);
});

test("a tooltip wider than a phone screen pins to the left margin", () => {
  const p = placeTooltip({ left: 100, top: 400, width: 20, height: 20 }, { width: 500, height: 40 }, { width: 390, height: 800 });
  assert.equal(p.left, TIP_MARGIN);
});
