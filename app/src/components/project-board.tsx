"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Loader2,
  MoreVertical,
} from "lucide-react";
import type { DeleteOutcome, ProjectGroup, ProjectGroupsState } from "@/lib/project-groups";
import {
  DRAG_TYPE,
  EMPTY_SIGNALS,
  ProjectRow,
  ProjectRowsHeader,
  useProjectStats,
  type RowDepth,
  type RowProject,
  type RowSignals,
} from "@/components/project-rows";
import {
  DeleteGroupDialog,
  GroupActionsDialog,
  NameDialog,
  ProjectActionsDialog,
} from "@/components/project-group-dialogs";
import { Tooltip } from "@/components/tooltip";

/**
 * The Projects page list: the owner's groups in their order, then Ungrouped, then a
 * collapsed Archived section. Rows keep the page's own sort inside each
 * section. Group data lives in ~/.aiteam/project-groups.json (see
 * lib/project-groups.ts); every change goes to the server and the page
 * redraws from the state it answers with, so nothing waits on a reload.
 *
 * One level of nesting: inside a group, its own projects come first, then its
 * sub-groups. Loose projects first so they read as the parent's own; after
 * the last sub-group they would look like part of it. A group's count
 * includes its sub-groups' projects, and collapsing it hides all of it.
 *
 * Which sections are collapsed is per browser (localStorage).
 */

const UNGROUPED = "__ungrouped";
const ARCHIVED = "__archived";
const COLLAPSE_KEY = "aiteam:projects:collapsed";

type DialogState =
  | { kind: "rename"; id: string }
  | { kind: "delete"; id: string }
  | { kind: "group"; id: string }
  | { kind: "newsub"; id: string }
  | { kind: "actions"; slug: string }
  | null;

interface GroupSection {
  group: ProjectGroup;
  rows: RowProject[];
}

interface ParentSection extends GroupSection {
  subs: GroupSection[];
  /** Own rows plus every sub-group's rows. */
  total: number;
}

function useCollapsed() {
  // Archived starts closed; everything else starts open.
  const [closed, setClosed] = useState<Record<string, boolean>>({ [ARCHIVED]: true });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? "null");
      // Reading the browser's saved choice has to wait until after hydration,
      // or the server and client markup would disagree.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved && typeof saved === "object") setClosed({ [ARCHIVED]: true, ...saved });
    } catch {
      /* unreadable: keep the defaults */
    }
  }, []);
  const toggle = useCallback((id: string) => {
    setClosed((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify(next));
      } catch {
        /* private mode: still works for this visit */
      }
      return next;
    });
  }, []);
  return { closed, toggle };
}

export function ProjectBoard({
  projects,
  signals,
  initialGroups,
}: {
  /** Every project on the page, archived ones included. */
  projects: RowProject[];
  signals: Record<string, RowSignals>;
  initialGroups: ProjectGroupsState;
}) {
  const router = useRouter();
  const { stats, loading, sinceLabel } = useProjectStats();
  const { closed, toggle } = useCollapsed();

  // Adopt fresh server state whenever the page re-renders (New group, hide).
  const [state, setState] = useState(initialGroups);
  const [seen, setSeen] = useState(initialGroups);
  if (seen !== initialGroups) {
    setSeen(initialGroups);
    setState(initialGroups);
  }

  const [dialog, setDialog] = useState<DialogState>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const closeDialog = useCallback(() => {
    setDialog(null);
    setError(null);
  }, []);
  const openDialog = useCallback((d: DialogState) => {
    setError(null);
    setDialog(d);
  }, []);

  /** Send one change. Returns true when it saved. */
  const send = useCallback(
    async (action: Record<string, unknown>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/projects/groups", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          setError(data?.error ?? "That did not save.");
          return false;
        }
        setState(data.state as ProjectGroupsState);
        // Hidden projects live in another file; the page has to re-read it.
        if (Array.isArray(data.hidden) && data.hidden.length > 0) router.refresh();
        return true;
      } catch {
        setError("Could not reach the dashboard.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [router]
  );

  const sections = useMemo(() => {
    const archived = new Set(state.archived);
    const groupOf = new Map<string, string>();
    for (const g of state.groups) for (const p of g.projects) groupOf.set(p, g.id);
    const active = projects.filter((p) => !archived.has(p.slug));
    const rowsOf = (g: ProjectGroup) => active.filter((p) => groupOf.get(p.slug) === g.id);
    const groups: ParentSection[] = state.groups
      .filter((g) => !g.parent)
      .map((g) => {
        const subs = state.groups.filter((x) => x.parent === g.id).map((x) => ({ group: x, rows: rowsOf(x) }));
        const rows = rowsOf(g);
        return { group: g, rows, subs, total: rows.length + subs.reduce((t, x) => t + x.rows.length, 0) };
      });
    return {
      groupOf,
      groups,
      ungrouped: active.filter((p) => !groupOf.has(p.slug)),
      archived: projects.filter((p) => archived.has(p.slug)),
    };
  }, [projects, state]);

  function setStage(slug: string, value: number | null) {
    // Optimistic: the bar moves at once, the server answer settles it.
    setState((s) => {
      const stage = { ...s.stage };
      if (value === null) delete stage[slug];
      else stage[slug] = value;
      return { ...s, stage };
    });
    void send({ action: "stage", project: slug, value }).then((ok) => {
      if (!ok) router.refresh();
    });
  }

  async function hideProject(slug: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/projects/hidden", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: slug, hidden: true }),
      });
      if (!res.ok) throw new Error("failed");
      closeDialog();
      router.refresh();
    } catch {
      setError("Could not hide it.");
    } finally {
      setBusy(false);
    }
  }

  function dropProps(target: string, onDropSlug: (slug: string) => void) {
    // Sub-groups sit inside their parent's drop zone; stopPropagation keeps
    // the innermost one as the target.
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        if (dropTarget !== target) setDropTarget(target);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
      },
      onDrop: (e: React.DragEvent) => {
        const slug = e.dataTransfer.getData(DRAG_TYPE);
        setDropTarget(null);
        if (!slug) return;
        e.preventDefault();
        e.stopPropagation();
        onDropSlug(slug);
      },
    };
  }

  const hasGroups = state.groups.length > 0;

  const renderRows = (rows: RowProject[], depth: RowDepth) =>
    rows.map((p) => (
      <ProjectRow
        key={p.slug}
        project={p}
        signals={signals[p.slug] ?? EMPTY_SIGNALS}
        stats={stats?.[p.slug]}
        loading={loading}
        stage={state.stage[p.slug] ?? null}
        onStage={(v) => setStage(p.slug, v)}
        onActions={() => {
          setError(null);
          setDialog({ kind: "actions", slug: p.slug });
        }}
        draggable={hasGroups}
        depth={depth}
      />
    ));

  const groupDrop = (id: string) =>
    dropProps(id, (slug) => {
      if (sections.groupOf.get(slug) !== id) void send({ action: "assign", project: slug, group: id });
    });

  const groupTools = (g: ProjectGroup, first: boolean, last: boolean) => (
    <GroupTools
      name={g.name}
      sub={!!g.parent}
      first={first}
      last={last}
      disabled={busy}
      onUp={() => void send({ action: "reorder", id: g.id, direction: "up" })}
      onDown={() => void send({ action: "reorder", id: g.id, direction: "down" })}
      onMenu={() => {
        setError(null);
        setDialog({ kind: "group", id: g.id });
      }}
    />
  );

  const dialogGroup =
    dialog && dialog.kind !== "actions" ? state.groups.find((g) => g.id === dialog.id) : undefined;
  const dialogTotal = (() => {
    if (!dialogGroup) return 0;
    for (const p of sections.groups) {
      if (p.group.id === dialogGroup.id) return p.total;
      const sub = p.subs.find((x) => x.group.id === dialogGroup.id);
      if (sub) return sub.rows.length;
    }
    return 0;
  })();
  const dialogProject =
    dialog?.kind === "actions" ? projects.find((p) => p.slug === dialog.slug) : undefined;

  return (
    <div>
      <ProjectRowsHeader sinceLabel={sinceLabel} />

      {error && !dialog && (
        <div role="alert" className="px-4 sm:px-5 py-2 text-xs text-error bg-error-bg/40 border-b border-border">
          {error}
        </div>
      )}

      {sections.groups.map(({ group, rows, subs, total }, i) => (
        <Section
          key={group.id}
          title={group.name}
          count={total}
          open={!closed[group.id]}
          onToggle={() => toggle(group.id)}
          dropActive={dropTarget === group.id}
          dropProps={groupDrop(group.id)}
          tools={groupTools(group, i === 0, i === sections.groups.length - 1)}
        >
          {rows.length === 0 && subs.length === 0 ? (
            <EmptyHint depth={1}>
              Nothing here yet. Use a project&apos;s menu to move it in
              <span className="hidden sm:inline">, or drag a row onto this group</span>.
            </EmptyHint>
          ) : (
            renderRows(rows, 1)
          )}
          {subs.map((sub, j) => (
            <Section
              key={sub.group.id}
              sub
              title={sub.group.name}
              count={sub.rows.length}
              open={!closed[sub.group.id]}
              onToggle={() => toggle(sub.group.id)}
              dropActive={dropTarget === sub.group.id}
              dropProps={groupDrop(sub.group.id)}
              tools={groupTools(sub.group, j === 0, j === subs.length - 1)}
            >
              {sub.rows.length > 0 ? (
                renderRows(sub.rows, 2)
              ) : (
                <EmptyHint depth={2}>
                  Nothing here yet. Use a project&apos;s menu to move it in
                  <span className="hidden sm:inline">, or drag a row onto this sub-group</span>.
                </EmptyHint>
              )}
            </Section>
          ))}
        </Section>
      ))}

      {hasGroups ? (
        <Section
          title="Ungrouped"
          count={sections.ungrouped.length}
          open={!closed[UNGROUPED]}
          onToggle={() => toggle(UNGROUPED)}
          dropActive={dropTarget === UNGROUPED}
          dropProps={dropProps(UNGROUPED, (slug) => {
            if (sections.groupOf.has(slug)) void send({ action: "assign", project: slug, group: null });
          })}
        >
          {sections.ungrouped.length > 0 ? (
            renderRows(sections.ungrouped, 1)
          ) : (
            <EmptyHint depth={1}>Every project is in a group.</EmptyHint>
          )}
        </Section>
      ) : (
        renderRows(sections.ungrouped, 0)
      )}

      {sections.archived.length > 0 && (
        <Section
          title="Archived"
          muted
          icon={<Archive className="h-3.5 w-3.5" />}
          count={sections.archived.length}
          open={!closed[ARCHIVED]}
          onToggle={() => toggle(ARCHIVED)}
          dropActive={dropTarget === ARCHIVED}
          dropProps={dropProps(ARCHIVED, (slug) => void send({ action: "archive", project: slug }))}
        >
          {sections.archived.map((p) => (
            <ArchivedRow
              key={p.slug}
              project={p}
              disabled={busy}
              onRestore={() => void send({ action: "restore", project: p.slug })}
            />
          ))}
        </Section>
      )}

      {dialog?.kind === "group" && dialogGroup && (
        <GroupActionsDialog
          group={dialogGroup}
          groups={state.groups}
          busy={busy}
          error={error}
          onRename={() => openDialog({ kind: "rename", id: dialogGroup.id })}
          onNewSub={() => openDialog({ kind: "newsub", id: dialogGroup.id })}
          onDelete={() => openDialog({ kind: "delete", id: dialogGroup.id })}
          onNest={async (parent) => {
            if (await send({ action: "nest", id: dialogGroup.id, parent })) closeDialog();
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "rename" && dialogGroup && (
        <NameDialog
          title={dialogGroup.parent ? "Rename sub-group" : "Rename group"}
          initial={dialogGroup.name}
          submitLabel="Save"
          busy={busy}
          error={error}
          onSubmit={async (name) => {
            if (await send({ action: "rename", id: dialogGroup.id, name })) closeDialog();
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "newsub" && dialogGroup && (
        <NameDialog
          title={`New sub-group in "${dialogGroup.name}"`}
          label="Sub-group name"
          placeholder="Arch Viz, Video, Clients..."
          submitLabel="Create"
          busy={busy}
          error={error}
          onSubmit={async (name) => {
            if (await send({ action: "create", name, parent: dialogGroup.id })) closeDialog();
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "delete" && dialogGroup && (
        <DeleteGroupDialog
          group={dialogGroup}
          groups={state.groups}
          count={dialogTotal}
          busy={busy}
          error={error}
          onConfirm={async (outcome: DeleteOutcome | undefined) => {
            if (await send({ action: "delete", id: dialogGroup.id, outcome })) closeDialog();
          }}
          onClose={closeDialog}
        />
      )}

      {dialog?.kind === "actions" && dialogProject && (
        <ProjectActionsDialog
          name={dialogProject.name}
          groups={state.groups}
          currentGroup={sections.groupOf.get(dialogProject.slug) ?? null}
          busy={busy}
          error={error}
          onMove={async (groupId) => {
            if (await send({ action: "assign", project: dialogProject.slug, group: groupId })) closeDialog();
          }}
          onArchive={async () => {
            if (await send({ action: "archive", project: dialogProject.slug })) closeDialog();
          }}
          onHide={() => void hideProject(dialogProject.slug)}
          onClose={closeDialog}
        />
      )}
    </div>
  );
}

function Section({
  title,
  count,
  open,
  onToggle,
  tools,
  muted = false,
  sub = false,
  icon,
  dropActive,
  dropProps,
  children,
}: {
  /** A sub-group inside a group: one step in, lighter header. */
  sub?: boolean;
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  tools?: ReactNode;
  muted?: boolean;
  icon?: ReactNode;
  dropActive: boolean;
  dropProps: Record<string, (e: React.DragEvent) => void>;
  children: ReactNode;
}) {
  return (
    <section
      {...dropProps}
      className={`transition-colors ${sub ? "mt-1" : "mt-6 first-of-type:mt-0"} ${
        dropActive ? "bg-accent/10 outline outline-2 -outline-offset-2 outline-accent/60" : ""
      }`}
    >
      {/* Group header: solid band, full width. Sub-group header: fainter band
          that starts just right of the parent's guide line, so the line runs
          past it and the nesting shows without reading anything. */}
      <div
        className={`flex items-stretch group/head ${
          sub ? "ml-6 sm:ml-7 rounded-l bg-muted-bg/45" : "bg-muted-bg"
        }`}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className={`flex-1 min-w-0 flex items-center gap-2 text-left ${
            sub ? "min-h-11 sm:min-h-9 pl-1 pr-3 sm:pr-4" : "min-h-11 sm:min-h-10 px-3 sm:px-4"
          }`}
        >
          {open ? (
            <ChevronDown className={`h-4 w-4 shrink-0 ${sub ? "text-muted" : "text-foreground/80"}`} />
          ) : (
            <ChevronRight className={`h-4 w-4 shrink-0 ${sub ? "text-muted" : "text-foreground/80"}`} />
          )}
          {icon && <span className="text-muted shrink-0">{icon}</span>}
          <span
            className={`truncate ${
              sub
                ? "text-sm font-semibold"
                : "text-[13px] font-bold uppercase tracking-[0.07em]"
            } ${muted ? "text-muted" : sub ? "text-foreground/90" : "text-foreground"}`}
          >
            {title}
          </span>
          <span className="shrink-0 text-[11px] font-mono text-muted bg-black/20 rounded-full px-1.5 min-w-5 text-center">
            {count}
          </span>
        </button>
        {tools}
      </div>
      {open && (
        <div className="relative">
          {/* Tree guide: a faint line from this header's chevron down past
              everything it holds, stopping short of the next sibling. */}
          <span
            aria-hidden
            className={`pointer-events-none absolute top-0 bottom-1.5 w-px bg-muted/45 ${GUIDE_LEFT[sub ? 1 : 0]}`}
          />
          {children}
        </div>
      )}
    </section>
  );
}

/** Guide line x: the chevron's centre. Group chevron sits at 12/16 (phone /
 *  sm and up), a sub-group's at 28/32; each is 16px wide. */
const GUIDE_LEFT = { 0: "left-5 sm:left-6", 1: "left-9 sm:left-10" } as const;

function GroupTools({
  name,
  sub,
  first,
  last,
  disabled,
  onUp,
  onDown,
  onMenu,
}: {
  name: string;
  sub: boolean;
  first: boolean;
  last: boolean;
  disabled: boolean;
  onUp: () => void;
  onDown: () => void;
  onMenu: () => void;
}) {
  const btn =
    "h-11 w-10 sm:h-9 sm:w-8 flex items-center justify-center text-muted hover:text-foreground disabled:opacity-25 disabled:hover:text-muted";
  const what = sub ? "sub-group" : "group";
  return (
    <div className="flex items-center shrink-0 pr-1 opacity-70 sm:opacity-40 sm:group-hover/head:opacity-100 focus-within:opacity-100 transition-opacity">
      <Tooltip content={`Move ${what} up`}>
        <button type="button" className={btn} onClick={onUp} disabled={disabled || first} aria-label={`Move ${name} up`}>
          <ChevronUp className="h-4 w-4" />
        </button>
      </Tooltip>
      <Tooltip content={`Move ${what} down`}>
        <button type="button" className={btn} onClick={onDown} disabled={disabled || last} aria-label={`Move ${name} down`}>
          <ChevronDown className="h-4 w-4" />
        </button>
      </Tooltip>
      <Tooltip content={sub ? "Rename, move or delete" : "Rename, add a sub-group, move or delete"}>
        <button
          type="button"
          className={btn}
          onClick={onMenu}
          disabled={disabled}
          aria-label={`${name}: more actions`}
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </Tooltip>
    </div>
  );
}

// The italic text starts where that level's project names start (see
// NAME_PAD in project-rows.tsx): 16/20 with no groups at all, 52/56, then 68/72.
const HINT_PAD = { 0: "pl-4 sm:pl-5", 1: "pl-13 sm:pl-14", 2: "pl-17 sm:pl-18" } as const;

function EmptyHint({ children, depth }: { children: ReactNode; depth: RowDepth }) {
  return (
    <div className={`pr-4 sm:pr-5 py-3 text-xs text-muted/80 italic ${HINT_PAD[depth]}`}>
      {children}
    </div>
  );
}

function ArchivedRow({
  project,
  disabled,
  onRestore,
}: {
  project: RowProject;
  disabled: boolean;
  onRestore: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex items-center hover:bg-muted-bg/40 transition-colors">
      <Tooltip content={<span className="font-mono text-[11px] break-all">{project.path}</span>}>
        <Link
          href={`/projects/${encodeURIComponent(project.slug)}`}
          className="flex-1 min-w-0 flex items-center pl-13 sm:pl-14 pr-3 py-2.5 text-sm text-muted hover:text-foreground/90"
        >
          <span className="truncate">{project.name}</span>
        </Link>
      </Tooltip>
      <Tooltip content={`Bring ${project.name} back to Ungrouped`}>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setBusy(true);
            onRestore();
          }}
          aria-label={`Restore ${project.name} to Ungrouped`}
          className="shrink-0 mr-2 sm:mr-3 inline-flex items-center gap-1.5 px-2.5 min-h-9 rounded border border-border bg-muted-bg/50 hover:bg-muted-bg text-xs text-foreground/90 disabled:opacity-50"
        >
          {busy && disabled ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArchiveRestore className="h-3.5 w-3.5" />
          )}
          Restore
        </button>
      </Tooltip>
    </div>
  );
}

