"use client";

// The chat-log look shared by the live chat (message-bubble.tsx) and the
// archived-conversation view (archived-block.tsx): the owner's bubbles on the
// right, teammates' on the left, centred system pills and date
// dividers in the viewer's local time. Both views render through these so the two cannot drift apart.

import { useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Info } from "lucide-react";
import { AgentAvatar } from "./agent-avatar";
import { useOwner } from "./owner-context";
import { formatLocalDay, formatLocalStamp } from "@/lib/archive-parse";
import {
  accentBorderClass,
  accentBorderRightClass,
  accentTextClass,
  teamMember,
  type ChatTeamMember,
} from "@/lib/team-members";

export function DateDivider({ at }: { at: number }) {
  return (
    <div className="flex items-center gap-3 py-3 text-[11px] font-medium uppercase tracking-wide text-foreground/70">
      <div className="h-px flex-1 bg-border" />
      <span>{formatLocalDay(at)}</span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

export function Stamp({ at }: { at: number }) {
  return (
    <time
      dateTime={new Date(at).toISOString()}
      className="text-[11px] text-foreground/70 tabular-nums whitespace-nowrap"
      title="Your local time"
    >
      {formatLocalStamp(at)}
    </time>
  );
}

/** The grey note after a worker's name on a relayed report. */
export function reportLabel(r: { project?: string; status?: string }): string {
  return `report${r.project ? ` for ${r.project}` : ""}${r.status ? `, ${r.status}` : ""}`;
}

/** Space above a row: a full gap before a new speaker, a small one inside a group. */
export function rowGap(continued: boolean): string {
  return continued ? "mt-1" : "mt-4";
}

/** The owner's message: right-aligned dark (#2f2f2f) bubble with the owner's colour stripe on the
 *  right edge (mirroring the teammates' left stripe), name and time above, avatar on the right. */
export function OwnerRow({
  at,
  continued,
  children,
  below,
}: {
  at?: number;
  continued: boolean;
  /** Bubble content. */
  children: ReactNode;
  /** Anything that sits under the bubble, outside it. */
  below?: ReactNode;
}) {
  const owner = useOwner();
  const me = teamMember("owner");
  return (
    <div className={`flex justify-end gap-2 sm:gap-3 ${rowGap(continued)}`}>
      <div className="min-w-0 max-w-[88%] sm:max-w-[78%] flex flex-col items-end">
        {!continued && (
          <div className="flex items-baseline gap-2 mb-1 px-1">
            {at !== undefined && <Stamp at={at} />}
            <span className={`text-sm font-bold ${accentTextClass(me.color)}`}>{owner.full}</span>
          </div>
        )}
        <div
          className={`chat-prose text-sm text-foreground rounded-2xl rounded-tr-sm border border-border border-r-4 ${accentBorderRightClass(me.color)} bg-[#2f2f2f] px-3.5 py-1`}
        >
          {children}
        </div>
        {below}
      </div>
      <div className="w-8 shrink-0">
        {!continued && <AgentAvatar name={owner.first} color={me.color} imageUrl={me.imageUrl} size={32} />}
      </div>
    </div>
  );
}

/** A teammate's message: left side, small avatar, name in their accent colour,
 *  bubble with their colour stripe on the left edge. */
export function TeamRow({
  member,
  at,
  continued,
  label,
  children,
  below,
}: {
  member: ChatTeamMember;
  at?: number;
  continued: boolean;
  /** Small grey note after the name ("report for BakerySite, finished"). */
  label?: string;
  /** Bubble content. Null or undefined renders no bubble (an approval-only turn). */
  children?: ReactNode;
  below?: ReactNode;
}) {
  const m = member;
  return (
    <div className={`flex gap-2 sm:gap-3 ${rowGap(continued)}`}>
      <div className="w-8 shrink-0">
        {!continued && <AgentAvatar name={m.first} color={m.color} imageUrl={m.imageUrl} size={32} />}
      </div>
      <div className="min-w-0 max-w-[92%] sm:max-w-[85%]">
        {!continued && (
          <div className="flex flex-wrap items-baseline gap-x-2 mb-1 px-1">
            <span className={`text-sm font-bold ${accentTextClass(m.color)}`}>{m.full}</span>
            {label && <span className="text-[11px] text-muted">{label}</span>}
            {at !== undefined && <Stamp at={at} />}
          </div>
        )}
        {children !== null && children !== undefined && (
          <div
            className={`chat-prose text-sm text-foreground rounded-2xl rounded-tl-sm border border-border border-l-4 ${accentBorderClass(m.color)} bg-muted-bg/60 px-3.5 py-1`}
          >
            {children}
          </div>
        )}
        {below}
      </div>
    </div>
  );
}

const PILL_TONE = {
  neutral: "border-border bg-muted-bg/40 text-foreground/75 hover:text-foreground",
  warning:
    "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-200",
} as const;

/**
 * A centred notice. With `detail` it is a one-line button that opens the
 * detail underneath; without it the label shows in full and may wrap.
 */
export function SystemPill({
  label,
  detail,
  at,
  tone = "neutral",
  detailStyle = "raw",
}: {
  label: string;
  detail?: string;
  at?: number;
  tone?: keyof typeof PILL_TONE;
  /** raw: monospace, as logged. prose: ordinary text for a notice written to be read. */
  detailStyle?: "raw" | "prose";
}) {
  const [open, setOpen] = useState(false);
  const Icon = tone === "warning" ? AlertTriangle : Info;
  const title = at !== undefined ? formatLocalStamp(at) : undefined;
  if (detail === undefined) {
    return (
      <div className="mt-3 flex flex-col items-center">
        <div
          role="note"
          title={title}
          className={`inline-flex max-w-full items-start gap-1.5 rounded-2xl border px-3 py-1 text-[11px] text-center ${PILL_TONE[tone]}`}
        >
          <Icon className="h-3 w-3 shrink-0 mt-px" />
          <span>{label}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 flex flex-col items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] max-md:min-h-9 ${PILL_TONE[tone]}`}
        title={title}
      >
        <Icon className="h-3 w-3 shrink-0" />
        <span className="truncate">{label}</span>
        {open ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
      </button>
      {open &&
        (detailStyle === "prose" ? (
          <div
            className={`mt-1.5 w-full max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border px-3 py-2 text-xs ${
              tone === "warning"
                ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                : "border-tool-border bg-tool-bg/50 text-foreground/80"
            }`}
          >
            {detail}
          </div>
        ) : (
          <pre className="mt-1.5 w-full max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-md border border-tool-border bg-tool-bg/50 px-3 py-2 text-[11px] font-mono text-foreground/80">
            {detail}
          </pre>
        ))}
    </div>
  );
}
