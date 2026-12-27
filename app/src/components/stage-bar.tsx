"use client";

import { useRef, useState } from "react";
import { stageBand } from "@/lib/project-stage";
import { Tooltip } from "@/components/tooltip";

/**
 * The Stage bar: a thin colored bar, set by the owner.
 * Click the bar to set it in steps of 5. Keyboard: arrows step by 5, Home and
 * End jump, Delete clears, Enter types a number.
 *
 * Full form (the project's own page): bar, the number and the stage word;
 * clicking the number or the word types a number.
 *
 * `barOnly` (the Projects list, every width): just the bar. The number and
 * word live in its tooltip instead, and double-clicking the bar types a
 * number, with the box taking the bar's place so the column never widens.
 */
export function StageBar({
  value,
  onSet,
  label,
  barOnly = false,
  className = "",
}: {
  value: number | null;
  onSet: (v: number | null) => void;
  /** Project name, for the screen-reader label. */
  label: string;
  barOnly?: boolean;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const trackRef = useRef<HTMLDivElement>(null);
  const band = stageBand(value);
  const pct = value ?? 0;

  function setFromPointer(clientX: number) {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    onSet(Math.max(0, Math.min(100, Math.round(raw / 5) * 5)));
  }

  function onKey(e: React.KeyboardEvent) {
    const base = value ?? 0;
    let next: number | null | undefined;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(100, base + 5);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, base - 5);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = 100;
    else if (e.key === "Delete" || e.key === "Backspace") next = null;
    else if (e.key === "Enter") {
      startEdit();
      e.preventDefault();
      return;
    }
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    onSet(next);
  }

  function startEdit(e?: React.MouseEvent) {
    e?.preventDefault();
    e?.stopPropagation();
    setDraft(value === null ? "" : String(value));
    setEditing(true);
  }

  function commit() {
    setEditing(false);
    const t = draft.trim();
    if (t === "") {
      if (value !== null) onSet(null);
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n)) return;
    const v = Math.max(0, Math.min(100, Math.round(n)));
    if (v !== value) onSet(v);
  }

  const word = band?.name ?? "Not set";
  const hint = barOnly
    ? "Click to set, in steps of 5. Double-click to type a number."
    : "Click to set, in steps of 5.";

  const input = (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={100}
      step={5}
      aria-label={`Stage for ${label}, 0 to 100. Leave blank to clear.`}
      className={`${barOnly ? "w-16" : "w-12"} text-xs text-right font-mono bg-transparent border-b border-accent outline-none text-foreground`}
      value={draft}
      autoFocus
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setEditing(false);
      }}
    />
  );

  const slider = (
    <Tooltip keepOnClick content={<StageTip value={value} hint={hint} />}>
      {/* Taller invisible hit area around a 6px bar, so a thumb can hit it. */}
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Stage for ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value ?? undefined}
        aria-valuetext={band ? `${value}, ${band.name}` : "Not set"}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setFromPointer(e.clientX);
        }}
        onDoubleClick={barOnly ? startEdit : undefined}
        onKeyDown={onKey}
        className="w-16 shrink-0 py-2 cursor-pointer touch-manipulation rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        <div ref={trackRef} className="h-1.5 rounded-full bg-muted/20 overflow-hidden">
          {band && (
            <div
              className={`h-full rounded-full ${band.bar} transition-[width] duration-200`}
              style={{ width: `${Math.max(pct, 3)}%` }}
            />
          )}
        </div>
      </div>
    </Tooltip>
  );

  if (barOnly) {
    return <div className={`flex items-center ${className}`}>{editing ? input : slider}</div>;
  }

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      {slider}
      {editing ? (
        input
      ) : (
        <>
          <Tooltip content="Type a stage from 0 to 100">
            <button
              type="button"
              onClick={startEdit}
              aria-label={`Type a stage for ${label}`}
              className="w-6 shrink-0 text-right text-[11px] font-mono text-muted hover:text-foreground"
            >
              {value ?? ""}
            </button>
          </Tooltip>
          <Tooltip content="Type a stage from 0 to 100">
            <button
              type="button"
              onClick={startEdit}
              aria-label={`${word}. Type a stage for ${label}`}
              className={`w-[3.75rem] shrink-0 text-left text-[11px] truncate ${
                band ? band.text : "text-muted/60"
              } hover:underline underline-offset-2`}
            >
              {word}
            </button>
          </Tooltip>
        </>
      )}
    </div>
  );
}

/** The stage tooltip: the word in its band color, the number, and how to set it. */
function StageTip({ value, hint }: { value: number | null; hint: string }) {
  const band = stageBand(value);
  return (
    <span className="block min-w-[11rem]">
      <span className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${band ? band.bar : "bg-muted/40"}`} />
        <span className={`font-semibold ${band ? band.text : "text-muted"}`}>
          {band ? band.name : "Stage not set"}
        </span>
        {band && (
          <span className="ml-auto pl-3 font-mono text-foreground">
            {value}
            <span className="text-muted">/100</span>
          </span>
        )}
      </span>
      <span className="mt-1 block text-[11px] text-muted">{hint}</span>
    </span>
  );
}
