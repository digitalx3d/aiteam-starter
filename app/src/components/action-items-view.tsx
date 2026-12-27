"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { Markdown } from "./markdown";
import { useOwner } from "./owner-context";
import type { ActionItem } from "@/lib/action-items";
import { ACTION_ITEMS_CHANGED_EVENT } from "./action-items-badge";

const POLL_MS = 30_000;
const BRIDGE = "aiTeam";
const DONE_WINDOW_DAYS = 14;

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;
/** How long a tick stays in the "Just ticked" list. */
const RECENT_TICK_MS = 10 * 60_000;
/** Poll this fast while a tick is still on its way to CVB. */
const FAST_POLL_MS = 3000;
/** The server refuses a longer note; typing stops well before that. */
const NOTE_MAX = 2000;

/** Map key for an item, matching the server's (project/taskId). */
function itemKey(item: { project: string; id: string }): string {
  return `${item.project}/${item.id}`;
}

/** What "Just ticked" and a row say about telling CVB. */
function NotifyLabel({ item, error }: { item: ActionItem; error?: string }) {
  if (error) return <span className="text-error">Couldn&apos;t tell CVB: {error}</span>;
  const s = item.notify?.status;
  if (s === "held" || s === "sending") return <span className="text-muted">Telling CVB…</span>;
  if (s === "sent") return <span className="text-accent">CVB told</span>;
  if (s === "saved") {
    return (
      <span>
        <span className="text-accent">CVB told</span>{" "}
        <span className="text-muted">(he reads it the next time that chat runs)</span>
      </span>
    );
  }
  return null;
}

function projectLabel(slug: string): string {
  return slug === BRIDGE ? "The Bridge (aiTeam)" : slug;
}

function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function dueLabel(due: string | null): { text: string; overdue: boolean } | null {
  if (!due) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round(
    (new Date(`${due}T00:00:00`).getTime() - today.getTime()) / 86_400_000
  );
  if (days < 0) return { text: `${-days}d overdue`, overdue: true };
  if (days === 0) return { text: "due today", overdue: true };
  if (days === 1) return { text: "due tomorrow", overdue: false };
  return { text: `due ${shortDate(`${due}T12:00:00`)}`, overdue: false };
}

function ItemRow({
  item,
  onToggle,
  busy,
  notifyError,
}: {
  item: ActionItem;
  onToggle: (item: ActionItem, note?: string) => void;
  busy: boolean;
  notifyError?: string;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const done = item.status === "done";
  const due = dueLabel(item.due);
  const noteId = `note-${item.project}-${item.id}`;
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-start gap-3">
        {/* The label widens the tap area to about 44px on a phone. */}
        <label className="shrink-0 cursor-pointer max-md:p-3 max-md:-m-3">
          <input
            type="checkbox"
            checked={done}
            disabled={busy}
            onChange={() => onToggle(item)}
            aria-label={done ? `Reopen ${item.title}` : `Mark ${item.title} done`}
            className="mt-1 h-4 w-4 accent-[var(--accent)] cursor-pointer max-md:h-5 max-md:w-5"
          />
        </label>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className={
              "text-left text-sm leading-snug hover:text-accent " +
              (done ? "line-through text-muted" : "")
            }
          >
            {item.title}
          </button>
          <div className="mt-0.5 flex items-center gap-2 flex-wrap text-[11px] text-muted">
            {item.num !== null && <span className="font-mono">#{String(item.num).padStart(4, "0")}</span>}
            {item.status === "in-progress" && <span className="text-accent">in progress</span>}
            {item.status === "blocked" && <span className="text-error">blocked</span>}
            {item.priority === "high" && !done && (
              <span className="rounded border border-accent-2/60 bg-accent-2/10 px-1 text-accent-2">high</span>
            )}
            {due && !done && (
              <span className={due.overdue ? "text-error" : ""}>{due.text}</span>
            )}
            <span>{done ? `done ${shortDate(item.completed)}` : `added ${shortDate(item.created)}`}</span>
            {item.alsoIn.length > 0 && <span>also on {item.alsoIn.join(", ")}</span>}
            {done && <NotifyLabel item={item} error={notifyError} />}
          </div>
          {open && (
            <div className="mt-2 text-sm rounded border border-border bg-background/30 px-3 py-2">
              {item.description ? (
                <Markdown>{item.description}</Markdown>
              ) : (
                <p className="text-xs text-muted">No details on this one.</p>
              )}
            </div>
          )}
          {open && !done && (
            <form
              className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                onToggle(item, note);
              }}
            >
              <div className="flex-1 min-w-0">
                <label htmlFor={noteId} className="block text-xs text-muted mb-1">
                  Anything CVB should know?
                </label>
                <textarea
                  id={noteId}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={NOTE_MAX}
                  rows={2}
                  placeholder="Optional"
                  className="w-full rounded-md border border-border bg-card-bg px-3 py-2 text-sm max-md:text-base placeholder:text-muted focus:outline-none focus:border-accent"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="shrink-0 rounded-md bg-accent text-accent-fg px-3 py-2 text-sm font-medium disabled:opacity-50 max-md:min-h-11"
              >
                Done, tell CVB
              </button>
            </form>
          )}
        </div>
      </div>
    </li>
  );
}

export function ActionItemsView() {
  const owner = useOwner();
  const [items, setItems] = useState<ActionItem[] | null>(null);
  // When the list was last read; the "recently done" window is measured from it.
  const [readAt, setReadAt] = useState(0);
  const [projects, setProjects] = useState<string[]>([BRIDGE]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftProject, setDraftProject] = useState(BRIDGE);
  const [adding, setAdding] = useState(false);
  // A tick the server couldn't record, by item; shown until the page reloads.
  const [notifyErrors, setNotifyErrors] = useState<Record<string, string>>({});

  const refresh = useCallback(async (fresh = false) => {
    try {
      const res = await fetch(`/api/action-items${fresh ? "?fresh=1" : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { items: ActionItem[] };
      setItems(data.items);
      setReadAt(Date.now());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    const run = async () => {
      await refresh();
      try {
        const res = await fetch("/api/projects", { cache: "no-store" });
        const data = (await res.json()) as { projects: { slug: string }[] };
        setProjects([BRIDGE, ...data.projects.map((p) => p.slug).sort((a, b) => a.localeCompare(b))]);
      } catch {
        /* the Bridge alone still works for quick adds */
      }
    };
    void run();
    const interval = window.setInterval(() => void refresh(), POLL_MS);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  // While a tick is still on its way to CVB, re-read every few seconds so the
  // page shows "CVB told" soon after the hold ends.
  const pending = items?.some((i) => i.notify?.status === "held" || i.notify?.status === "sending");
  useEffect(() => {
    if (!pending) return;
    const t = window.setTimeout(() => void refresh(), FAST_POLL_MS);
    return () => window.clearTimeout(t);
  }, [pending, items, refresh]);

  const announce = () => window.dispatchEvent(new Event(ACTION_ITEMS_CHANGED_EVENT));

  const toggle = async (item: ActionItem, note?: string) => {
    const next = item.status === "done" ? "todo" : "done";
    const key = itemKey(item);
    setNotifyErrors((m) => {
      const rest = { ...m };
      delete rest[key];
      return rest;
    });
    setBusyId(item.id);
    // Optimistic: flip it now, then trust whatever the board says on re-read.
    setItems((list) =>
      list?.map((i) =>
        i.id === item.id && i.project === item.project
          ? { ...i, status: next, completed: next === "done" ? new Date().toISOString() : null }
          : i
      ) ?? null
    );
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(item.project)}/tasks/${encodeURIComponent(item.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          // notifyCvb: this tick is the owner's, so CVB hears about it in that
          // project's chat (lib/action-notify.ts). The note goes word for word.
          body: JSON.stringify({ status: next, notifyCvb: true, ...(note?.trim() ? { note } : {}) }),
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { notify?: { status: string; error?: string } };
      if (data.notify?.status === "error") {
        setNotifyErrors((m) => ({ ...m, [key]: data.notify?.error || "unknown error" }));
      }
    } catch (err) {
      setError(`Couldn't update "${item.title}": ${(err as Error).message}`);
    } finally {
      setBusyId(null);
      await refresh(true);
      announce();
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setAdding(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(draftProject)}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, assignee: owner.first, status: "todo", priority: "medium" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setDraft("");
      await refresh(true);
      announce();
    } catch (err) {
      setError(`Couldn't add it: ${(err as Error).message}`);
    } finally {
      setAdding(false);
    }
  };

  const recentTicks = useMemo(
    () =>
      (items ?? [])
        .filter(
          (i) =>
            notifyErrors[itemKey(i)] ||
            (i.notify &&
              i.notify.status !== "cancelled" &&
              readAt - i.notify.at < RECENT_TICK_MS &&
              // Changed again since without a tick (an agent, say): the line would be stale.
              (i.notify.state === "done") === (i.status === "done"))
        )
        .sort((a, b) => (b.notify?.at ?? readAt) - (a.notify?.at ?? readAt)),
    [items, readAt, notifyErrors]
  );

  const { groups, recentDone, openCount } = useMemo(() => {
    const list = items ?? [];
    const open = list.filter((i) => i.status !== "done");
    const cutoff = readAt - DONE_WINDOW_DAYS * 86_400_000;
    const done = list
      .filter((i) => i.status === "done" && new Date(i.completed ?? i.updated).getTime() >= cutoff)
      .sort((a, b) => (b.completed ?? b.updated).localeCompare(a.completed ?? a.updated));
    const byProject = new Map<string, ActionItem[]>();
    for (const i of open) {
      const g = byProject.get(i.project) ?? [];
      g.push(i);
      byProject.set(i.project, g);
    }
    const grouped = [...byProject.entries()].map(([project, list]) => ({
      project,
      items: list.sort(
        (a, b) =>
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
          b.created.localeCompare(a.created)
      ),
      newest: list.reduce((m, i) => (i.created > m ? i.created : m), ""),
    }));
    // Projects with the freshest asks float to the top.
    grouped.sort((a, b) => b.newest.localeCompare(a.newest));
    return { groups: grouped, recentDone: done, openCount: open.length };
  }, [items, readAt]);

  return (
    <div className="flex flex-col h-full">
      <header className="px-4 sm:px-6 py-4 border-b border-border bg-cards-bg">
        <h1 className="text-lg font-semibold tracking-tight">Action Items</h1>
        <p className="text-xs text-muted mt-0.5">
          Everything on any project board assigned to {owner.first}
          {items ? `: ${openCount} open` : ""}. Ticking one off here marks it done
          on that board too and tells CVB in that project&apos;s chat.
        </p>
      </header>
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 flex flex-col gap-4 max-w-4xl w-full [&>*]:shrink-0">
        <form onSubmit={add} className="flex flex-col sm:flex-row gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add an action item…"
            className="flex-1 min-w-0 rounded-md border border-border bg-card-bg px-3 py-2 text-sm placeholder:text-muted focus:outline-none focus:border-accent"
          />
          <div className="flex gap-2">
            <select
              value={draftProject}
              onChange={(e) => setDraftProject(e.target.value)}
              aria-label="Project"
              className="flex-1 sm:flex-none sm:w-48 min-w-0 rounded-md border border-border bg-card-bg px-2 py-2 text-sm"
            >
              {projects.map((p) => (
                <option key={p} value={p}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={adding || !draft.trim()}
              className="inline-flex items-center gap-1 rounded-md bg-accent text-accent-fg px-3 py-2 text-sm font-medium disabled:opacity-50"
            >
              <Plus className="h-4 w-4" /> Add
            </button>
          </div>
        </form>

        {error && <p className="text-xs text-error">{error}</p>}

        {recentTicks.length > 0 && (
          <section aria-live="polite" className="rounded-lg border border-border bg-card-bg px-4 py-2.5">
            <h2 className="text-xs font-semibold text-muted mb-1">Just ticked</h2>
            <ul className="flex flex-col gap-1">
              {recentTicks.map((i) => (
                <li key={itemKey(i)} className="text-sm flex flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0">
                    {i.notify?.state === "open" ? "Reopened:" : "Done:"} {i.title}
                  </span>
                  <span className="text-xs">
                    <NotifyLabel item={i} error={notifyErrors[itemKey(i)]} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!items && !error && <p className="text-xs text-muted">Loading…</p>}
        {items && groups.length === 0 && (
          <p className="text-sm text-muted py-6 text-center">Nothing waiting on you.</p>
        )}

        {groups.map((g) => (
          <section key={g.project} className="rounded-lg border border-border bg-card-bg overflow-hidden">
            <header className="px-4 py-2.5 border-b border-border flex items-center gap-2">
              <h2 className="text-sm font-semibold">{projectLabel(g.project)}</h2>
              <span className="text-xs text-muted">({g.items.length})</span>
              <Link
                href={`/projects/${encodeURIComponent(g.project)}/tasks`}
                className="ml-auto text-[11px] text-muted hover:text-accent max-md:py-3 max-md:-my-3 max-md:px-2 max-md:-mr-2"
              >
                Open board
              </Link>
            </header>
            <ul className="divide-y divide-border">
              {g.items.map((i) => (
                <ItemRow
                    key={`${i.project}:${i.id}`}
                    item={i}
                    onToggle={toggle}
                    busy={busyId === i.id}
                    notifyError={notifyErrors[itemKey(i)]}
                  />
              ))}
            </ul>
          </section>
        ))}

        {recentDone.length > 0 && (
          <section className="rounded-lg border border-border bg-card-bg overflow-hidden">
            <button
              type="button"
              onClick={() => setShowDone((v) => !v)}
              className="w-full px-4 py-2.5 flex items-center gap-2 text-left hover:bg-background/30"
            >
              {showDone ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              <span className="text-sm font-semibold">
                Done in the last {DONE_WINDOW_DAYS} days{" "}
                <span className="text-muted font-normal">({recentDone.length})</span>
              </span>
            </button>
            {showDone && (
              <ul className="divide-y divide-border border-t border-border">
                {recentDone.map((i) => (
                  <ItemRow
                    key={`${i.project}:${i.id}`}
                    item={i}
                    onToggle={toggle}
                    busy={busyId === i.id}
                    notifyError={notifyErrors[itemKey(i)]}
                  />
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
