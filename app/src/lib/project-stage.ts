/**
 * Project "Stage": a 0 to 100 value the owner sets by hand, read as a word so a
 * project that never "finishes" still has an honest label. Shared by the
 * server store (lib/project-groups.ts) and the client bar, so it has no Node
 * imports.
 */

export type StageName = "Idea" | "Prototype" | "Building" | "Live" | "Mature";

export interface StageBand {
  name: StageName;
  /** Lowest value in the band, inclusive. */
  min: number;
  /** Tailwind classes for the filled bar. */
  bar: string;
  /** Tailwind class for the word beside it (AA on the dark panel). */
  text: string;
}

// Amber (early) through blue to teal and green (mature), so a glance down the
// list compares projects without reading the words.
export const STAGE_BANDS: StageBand[] = [
  { name: "Idea", min: 0, bar: "bg-amber-500", text: "text-amber-300" },
  { name: "Prototype", min: 20, bar: "bg-sky-400", text: "text-sky-300" },
  { name: "Building", min: 40, bar: "bg-blue-500", text: "text-blue-300" },
  { name: "Live", min: 60, bar: "bg-teal-400", text: "text-teal-300" },
  { name: "Mature", min: 80, bar: "bg-emerald-500", text: "text-emerald-300" },
];

/** Whole number 0 to 100, or null for "not a usable number". */
export function clampStage(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function stageBand(value: number | null | undefined): StageBand | null {
  if (value === null || value === undefined) return null;
  const v = clampStage(value);
  if (v === null) return null;
  let band = STAGE_BANDS[0];
  for (const b of STAGE_BANDS) if (v >= b.min) band = b;
  return band;
}
