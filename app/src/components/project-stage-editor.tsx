"use client";

import { useState } from "react";
import { StageBar } from "@/components/stage-bar";

/** The Stage bar in a project's own page header. Saves on every change. */
export function ProjectStageEditor({
  slug,
  initial,
}: {
  slug: string;
  initial: number | null;
}) {
  const [value, setValue] = useState<number | null>(initial);
  const [error, setError] = useState(false);

  async function save(next: number | null) {
    const prev = value;
    setValue(next);
    setError(false);
    try {
      const res = await fetch("/api/projects/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stage", project: slug, value: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error ?? "failed");
      setValue(data.state.stage[slug] ?? null);
    } catch {
      setValue(prev);
      setError(true);
    }
  }

  return (
    <div className="flex items-center gap-2 shrink-0">
      <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-wider text-muted/70">
        Stage
      </span>
      <StageBar value={value} onSet={save} label={slug} />
      {error && (
        <span className="text-[11px] text-error" role="status">
          Not saved
        </span>
      )}
    </div>
  );
}
