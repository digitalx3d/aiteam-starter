"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { GitBranch, Package, Sparkles, Flag, MoreVertical } from "lucide-react";
import { ProjectUnreadBadge } from "@/components/project-unread-badge";
import { StageBar } from "@/components/stage-bar";
import { Tooltip, TipTable } from "@/components/tooltip";

export interface RowProject {
  slug: string;
  name: string;
  path: string;
  modifiedMs: number;
  hasGit: boolean;
  hasPackageJson: boolean;
  hasClaude: boolean;
}

export interface RowSignals {
  agents: { running: string[]; recentFailures: number; recentDone: number };
  tasks: { total: number; done: number; blocked: number; inProgress: number };
  git: { branch: string | null; dirty: number } | null;
  needsYou: boolean;
}

interface RowStats {
  cost: { chat: number; agents: number; total: number };
  tokens: { input: number; output: number; cacheWrite: number; cacheRead: number };
  timeMs: { you: number; agents: number };
  daily: Record<string, { cost: number; youMs: number; agentMs: number }>;
  since: string | null;
}

/**
 * Layout constants shared by the header and every row.
 *
 * Header and rows live in separate DOM subtrees, so identical widths, gap and
 * insets are the only thing keeping the columns lined up. The header ends in
 * a spacer the width of each row's actions button for the same reason.
 *
 * A row is four pieces side by side: the name link, the Stage cell, a second
 * link holding the data cells, then the actions button. Stage sits right
 * after the name (2026-12-26) but has its own controls, and a control can't
 * live inside a link, so the row's link is split in two around it. The second
 * link is skipped by Tab (the name link is the row's keyboard stop) but stays
 * readable to screen readers. Name link pr-3 plus the stage cell's px-1 make
 * the same 16px as the data cells' gap-4.
 *
 * Which cells show depends on the width the list actually gets, and the
 * sidebar takes about 220px from 768px up, so these breakpoints are set for
 * the list area, not the screen:
 *
 *   below lg (1024): name plus a second line of agent, cost and age, then
 *                    the stage bar and the actions button.
 *   lg:      one line; stage, agent, tasks, time, cost, age.
 *   xl:      adds git and the 14-day spark.
 *   1400px:  adds the icon column.
 *
 * The Stage cell is bar only at every width; the number and the stage word
 * are in its tooltip.
 */
/**
 * Tree steps for rows inside groups. Each level's NAME starts 16px (about two
 * characters) right of its parent's name. Project rows carry no icon
 * (2026-12-27): only groups and sub-groups have a chevron, so a chevron alone
 * means "this holds things". The name padding covers the space the old folder
 * icon took, so names did not move. EmptyHint in project-board.tsx mirrors
 * these; the tree guide lines there sit at each chevron's centre (20/24 and
 * 36/40), clear of the names.
 *
 *   group header name   36 / 40 (phone / sm and up)
 *   level 1  loose rows and sub-group header names   52 / 56
 *   level 2  rows inside a sub-group   68 / 72
 *   level 0  only when there are no groups at all: a plain list at 16 / 20
 */
const NAME_PAD = {
  0: "pl-4 sm:pl-5 pr-3",
  1: "pl-13 sm:pl-14 pr-3",
  2: "pl-17 sm:pl-18 pr-3",
} as const;
export type RowDepth = 0 | 1 | 2;
/** The data cells: a fixed block from lg up, so the name takes what is left. */
const DATA = "shrink-0 items-center gap-4 pl-3 pr-4 sm:pr-5";
export const ACTIONS_BTN = "w-11 sm:w-10"; // the row's actions button; the header spacer matches it
const CELL = {
  // Outside both row links (it holds its own controls). The bar is 64px.
  stage: "w-[4.5rem] px-1",
  agent: "w-28",
  tasks: "w-16",
  time: "w-14",
  cost: "w-20",
  git: "w-32",
  spark: "w-[76px]",
  icons: "w-[88px]",
  age: "w-16",
};

function timeAgo(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const m = Math.floor(diff / 60000);
  if (m < 60) return m <= 1 ? "just now" : `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

/** Whole dollars once we're past pocket change — cents only add noise at $342. */
function fmtUsd(n: number): string {
  if (n <= 0) return "—";
  if (n < 10) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString()}`;
}

function fmtDuration(ms: number): string {
  if (ms <= 0) return "—";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h`;
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

function lastNDays(n: number): string[] {
  const out: string[] = [];
  const d = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
    out.push(
      `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(
        x.getDate()
      ).padStart(2, "0")}`
    );
  }
  return out;
}

/** Fixed-size slot so icons form straight vertical columns even when a project
 *  is missing one of them. */
function IconSlot({ children }: { children?: ReactNode }) {
  return (
    <span className="w-4 h-4 shrink-0 flex items-center justify-center">{children}</span>
  );
}

/**
 * The bar container IS the grid cell — it carries the width itself.
 *
 * Previously the width lived on an outer wrapper and this element had none;
 * inside a `justify-end` flex parent it collapsed to zero and the whole chart
 * silently disappeared while its column header stayed put.
 */
function Sparkline({ daily }: { daily: Record<string, { cost: number }> }) {
  const days = lastNDays(14);
  const vals = days.map((d) => daily[d]?.cost ?? 0);
  const max = Math.max(...vals);
  const total = vals.reduce((a, b) => a + b, 0);
  return (
    <Tooltip
      content={
        max > 0 ? (
          <TipTable
            rows={[
              ["Last 14 days", fmtUsd(total)],
              ["Busiest day", fmtUsd(max)],
            ]}
            note="Daily spend, oldest on the left."
          />
        ) : (
          "No spend in the last 14 days"
        )
      }
    >
      <span className={`hidden xl:flex ${CELL.spark} shrink-0 items-end gap-[2px] h-4`}>
        {vals.map((v, i) => (
          <span
            key={days[i]}
            // Floor at a few percent so a quiet day still reads as a day, not a gap.
            style={{ height: `${max > 0 && v > 0 ? Math.max(14, (v / max) * 100) : 7}%` }}
            className={`flex-1 rounded-[1px] ${
              max > 0 && v > 0 ? "bg-accent-2/70" : "bg-muted/25"
            }`}
          />
        ))}
      </span>
    </Tooltip>
  );
}

/**
 * Agent column. Three states, each a compact badge so the column reads as a
 * column: working (live, green), a failed run (amber), or idle (deliberately
 * dim — present so the column never looks broken, quiet enough to scan past).
 */
function AgentCell({ signals, inline = false }: { signals: RowSignals; inline?: boolean }) {
  const { running, recentFailures, recentDone } = signals.agents;
  // inline: the phone second line, where the cell sizes to its text instead of
  // holding a column width.
  const base = inline
    ? "min-w-0 flex items-center gap-1.5 text-[11px]"
    : `hidden lg:flex ${CELL.agent} shrink-0 items-center gap-1.5 text-[11px]`;

  if (running.length > 0) {
    const label = running.join(", ");
    return (
      <Tooltip content={`Working right now: ${label}`}>
        <span className={`${base} text-emerald-600 dark:text-emerald-400`}>
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70 animate-ping" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
          </span>
          <span className="truncate">{label}</span>
        </span>
      </Tooltip>
    );
  }
  if (recentFailures > 0) {
    return (
      <Tooltip
        content={`${recentFailures} dispatched run${
          recentFailures === 1 ? "" : "s"
        } failed in the last 24 hours. Open the project to see why.`}
      >
        <span className={`${base} text-amber-600 dark:text-amber-400`}>
          <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
          <span className="truncate">{recentFailures} failed</span>
        </span>
      </Tooltip>
    );
  }
  return (
    <Tooltip
      content={
        recentDone > 0
          ? `No agent working now. ${recentDone} run${
              recentDone === 1 ? "" : "s"
            } finished in the last 24 hours.`
          : "No agent activity"
      }
    >
      <span className={`${base} text-muted/40`}>
        <span className="h-2 w-2 rounded-full bg-muted/30 shrink-0" />
        <span className="truncate">idle</span>
      </span>
    </Tooltip>
  );
}

/** One of the small icons in the 1400px+ column. Icon only, so it carries its own name. */
function IconTip({ tip, className, children }: { tip: string; className?: string; children: ReactNode }) {
  return (
    <Tooltip content={tip}>
      <span role="img" aria-label={tip} className={className}>
        {children}
      </span>
    </Tooltip>
  );
}

export function ProjectRow({
  project,
  signals,
  stats,
  loading,
  stage,
  onStage,
  onActions,
  draggable = false,
  depth = 0,
}: {
  project: RowProject;
  signals: RowSignals;
  stats: RowStats | undefined;
  loading: boolean;
  stage: number | null;
  onStage: (v: number | null) => void;
  onActions: () => void;
  draggable?: boolean;
  /** Tree level: 0 ungrouped, 1 in a group, 2 in a sub-group. The columns stay put. */
  depth?: RowDepth;
}) {
  const { tasks, git } = signals;
  const pending = loading && !stats;
  const href = `/projects/${encodeURIComponent(project.slug)}`;

  const tasksTip =
    tasks.total > 0 ? (
      <TipTable
        rows={[
          ["Done", `${tasks.done} of ${tasks.total}`],
          ...(tasks.inProgress > 0 ? [["In progress", String(tasks.inProgress)] as [string, string]] : []),
          ...(tasks.blocked > 0 ? [["Blocked", String(tasks.blocked)] as [string, string]] : []),
        ]}
      />
    ) : (
      "No tasks on this project's board"
    );

  const hoursTip = stats ? (
    <TipTable
      rows={[
        ["Your engaged time", fmtDuration(stats.timeMs.you)],
        ["Agent time", fmtDuration(stats.timeMs.agents)],
      ]}
      note="Pauses longer than 15 minutes count as time away, so this is a floor rather than a ceiling."
    />
  ) : (
    "Your engaged time on this project"
  );

  const costTip = stats ? (
    <TipTable
      rows={[
        ["You", fmtUsd(stats.cost.chat)],
        ["Dispatched agents", fmtUsd(stats.cost.agents)],
        ["Tokens in and out", fmtTokens(stats.tokens.input + stats.tokens.output)],
        ["Read from cache", fmtTokens(stats.tokens.cacheRead)],
      ]}
      note={`Running total since ${stats.since ?? "?"}, priced at each model's list rate.`}
    />
  ) : (
    "Total spend on this project"
  );

  const gitTip = git
    ? `On branch ${git.branch ?? "unknown"}\n` +
      (git.dirty > 0
        ? `${git.dirty} file${git.dirty === 1 ? "" : "s"} changed but not committed`
        : "Everything committed")
    : "Not a git repository";

  const dots = <span className="opacity-30">··</span>;

  return (
    <div
      className="flex items-stretch hover:bg-muted-bg/40 transition-colors group"
      draggable={draggable}
      onDragStart={
        draggable
          ? (e) => {
              e.dataTransfer.setData(DRAG_TYPE, project.slug);
              e.dataTransfer.effectAllowed = "move";
            }
          : undefined
      }
    >
      <Tooltip content={<span className="font-mono text-[11px] break-all">{project.path}</span>}>
        <Link
          href={href}
          className={`flex-1 min-w-0 ${NAME_PAD[depth]} py-3 lg:py-2.5 flex items-center`}
        >
          <span className="flex flex-col gap-1 lg:gap-0 min-w-0 flex-1">
            <span className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-normal text-foreground/85 truncate">
                {project.name}
              </span>
              <ProjectUnreadBadge slug={project.slug} />
            </span>
            {/* Second line below lg: the three cells that are hidden there. */}
            <span className="lg:hidden flex items-center gap-2 min-w-0 text-[11px] text-muted font-mono">
              <AgentCell signals={signals} inline />
              <span className="shrink-0 text-muted/50" aria-hidden>·</span>
              <Tooltip content={costTip}>
                <span className="shrink-0 text-foreground/70">
                  {pending ? dots : fmtUsd(stats?.cost.total ?? 0)}
                </span>
              </Tooltip>
              <span className="shrink-0 text-muted/50" aria-hidden>·</span>
              <span className="shrink-0">{timeAgo(project.modifiedMs)}</span>
            </span>
          </span>
        </Link>
      </Tooltip>

      <StageCell name={project.name} value={stage} onSet={onStage} />

      <Link href={href} tabIndex={-1} className={`hidden lg:flex ${DATA} py-2.5`}>
        <AgentCell signals={signals} />

        <Tooltip content={tasksTip}>
          <span
            className={`hidden lg:block ${CELL.tasks} text-right shrink-0 text-xs font-mono ${
              tasks.blocked > 0 ? "text-amber-500" : "text-muted"
            }`}
          >
            {tasks.total > 0 ? (
              `${tasks.done}/${tasks.total}`
            ) : (
              <span className="opacity-40">—</span>
            )}
          </span>
        </Tooltip>

        <Tooltip content={hoursTip}>
          <span className={`hidden lg:block ${CELL.time} text-right shrink-0 text-xs font-mono text-muted`}>
            {pending ? dots : fmtDuration(stats?.timeMs.you ?? 0)}
          </span>
        </Tooltip>

        <Tooltip content={costTip}>
          <span className={`hidden lg:block ${CELL.cost} text-right shrink-0 text-xs font-mono text-foreground/70`}>
            {pending ? dots : fmtUsd(stats?.cost.total ?? 0)}
          </span>
        </Tooltip>

        {/* Branch truncates; the uncommitted count never does — it was getting
            swallowed by long branch names like "ios-revenuecat-integration". */}
        <Tooltip content={gitTip}>
          <span
            className={`hidden xl:flex ${CELL.git} shrink-0 items-center justify-end gap-1 min-w-0 text-xs font-mono text-muted`}
          >
            {git ? (
              <>
                <span className="truncate">{git.branch ?? "?"}</span>
                {git.dirty > 0 && <span className="text-amber-500 shrink-0">+{git.dirty}</span>}
              </>
            ) : (
              <span className="opacity-40">—</span>
            )}
          </span>
        </Tooltip>

        {stats ? (
          <Sparkline daily={stats.daily} />
        ) : (
          <span className={`hidden xl:block ${CELL.spark} shrink-0`} />
        )}

        <span
          className={`hidden min-[1400px]:flex ${CELL.icons} shrink-0 items-center justify-end gap-2 text-muted`}
        >
          <IconSlot>
            {signals.needsYou && (
              <IconTip
                className="text-amber-500"
                tip={
                  tasks.blocked > 0
                    ? `${tasks.blocked} blocked task${tasks.blocked === 1 ? "" : "s"}. Needs you.`
                    : "A dispatched run failed in the last 24 hours. Needs you."
                }
              >
                <Flag className="h-3.5 w-3.5" />
              </IconTip>
            )}
          </IconSlot>
          <IconSlot>
            {project.hasGit && (
              <IconTip tip="Git repository">
                <GitBranch className="h-3.5 w-3.5" />
              </IconTip>
            )}
          </IconSlot>
          <IconSlot>
            {project.hasPackageJson && (
              <IconTip tip="npm package">
                <Package className="h-3.5 w-3.5" />
              </IconTip>
            )}
          </IconSlot>
          <IconSlot>
            {project.hasClaude && (
              <IconTip tip="Has Claude settings (.claude folder)" className="text-emerald-600 dark:text-emerald-400">
                <Sparkles className="h-3.5 w-3.5" />
              </IconTip>
            )}
          </IconSlot>
        </span>

        <span className={`hidden lg:block ${CELL.age} text-right shrink-0 text-xs text-muted font-mono`}>
          {timeAgo(project.modifiedMs)}
        </span>
      </Link>

      <Tooltip content={`Move, archive or hide ${project.name}`}>
        <button
          type="button"
          onClick={onActions}
          aria-label={`Actions for ${project.name}: move to a group, archive, hide`}
          aria-haspopup="dialog"
          className={`shrink-0 ${ACTIONS_BTN} flex items-center justify-center text-muted hover:text-foreground transition-opacity opacity-70 sm:opacity-40 sm:group-hover:opacity-100 focus-visible:opacity-100`}
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </Tooltip>
    </div>
  );
}

/** Drag payload type for moving a row onto a group (desktop only). */
export const DRAG_TYPE = "application/x-aiteam-project";

function StageCell({
  name,
  value,
  onSet,
}: {
  name: string;
  value: number | null;
  onSet: (v: number | null) => void;
}) {
  return (
    <div className={`${CELL.stage} shrink-0 flex items-center`}>
      <StageBar barOnly value={value} onSet={onSet} label={name} />
    </div>
  );
}

const LABEL = "text-[10px] font-mono uppercase tracking-wider text-muted/70";

/** Column labels. Mirrors a row exactly (same pieces, padding, gap and cell
 *  widths, plus a spacer for the actions button) so labels sit over values. */
export function ProjectRowsHeader({ sinceLabel }: { sinceLabel: string | null }) {
  return (
    <div className={`hidden lg:flex items-stretch border-b border-border bg-cards-bg sticky top-0 z-10 ${LABEL}`}>
      <div className={`flex-1 min-w-0 ${NAME_PAD[0]} py-2 flex items-center`}>Project</div>
      <Tooltip content="How far along each project is, set by you: Idea, Prototype, Building, Live, Mature. Hover a bar for its number.">
        <div className={`${CELL.stage} shrink-0 py-2 flex items-center`}>Stage</div>
      </Tooltip>
      <div className={`flex ${DATA} py-2`}>
        <Tooltip content="Which teammate is working on this right now">
          <span className={`${CELL.agent} shrink-0`}>Agent</span>
        </Tooltip>
        <span className={`${CELL.tasks} text-right shrink-0`}>Tasks</span>
        <Tooltip content="Your engaged time. Each row's tooltip also breaks out agent time.">
          <span className={`${CELL.time} text-right shrink-0`}>Time</span>
        </Tooltip>
        <Tooltip
          content={
            sinceLabel
              ? `Total recorded spend since ${sinceLabel}, and growing. Claude Code deletes raw transcripts after 30 days, so these totals are stored separately to survive that.`
              : "Total recorded spend"
          }
        >
          <span className={`${CELL.cost} text-right shrink-0`}>Cost</span>
        </Tooltip>
        <span className={`hidden xl:block ${CELL.git} text-right shrink-0`}>Git</span>
        <Tooltip content="Daily spend, last 14 days">
          <span className={`hidden xl:block ${CELL.spark} text-right shrink-0`}>14d</span>
        </Tooltip>
        <span className={`hidden min-[1400px]:block ${CELL.icons} shrink-0`} aria-hidden />
        <span className={`${CELL.age} text-right shrink-0`}>Active</span>
      </div>
      <div className={`${ACTIONS_BTN} shrink-0`} aria-hidden />
    </div>
  );
}

export type { RowStats };

export const EMPTY_SIGNALS: RowSignals = {
  agents: { running: [], recentFailures: 0, recentDone: 0 },
  tasks: { total: 0, done: 0, blocked: 0, inProgress: 0 },
  git: null,
  needsYou: false,
};

/** Spend and time come from the store in a separate fetch: the very first store
 *  build parses the whole transcript archive and can take a minute, and the
 *  rows are useful before it lands. */
export function useProjectStats() {
  const [stats, setStats] = useState<Record<string, RowStats> | null>(null);
  const [since, setSince] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/projects/stats")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d) return;
        setStats(d.projects ?? {});
        setSince(d.since ?? null);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sinceLabel = since
    ? new Date(`${since}T12:00:00`).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return { stats, loading, sinceLabel };
}
