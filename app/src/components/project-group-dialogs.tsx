"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  Check,
  CornerDownRight,
  EyeOff,
  FolderInput,
  FolderPlus,
  Loader2,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import type { DeleteOutcome, ProjectGroup } from "@/lib/project-groups";

/**
 * Dialogs for the Projects page groups: one shell, plus the name prompt (new
 * group or sub-group, rename), a group's own menu (rename, new sub-group,
 * move, delete), the delete-group choice, and a project's own actions (move
 * to a group, archive, hide). On a phone they rise from the bottom of the
 * screen.
 */

/** Top-level groups in order, each followed by its sub-groups. */
export function treeOrder(groups: ProjectGroup[]): { group: ProjectGroup; depth: 0 | 1 }[] {
  const out: { group: ProjectGroup; depth: 0 | 1 }[] = [];
  for (const g of groups) {
    if (g.parent) continue;
    out.push({ group: g, depth: 0 });
    for (const sub of groups) if (sub.parent === g.id) out.push({ group: sub, depth: 1 });
  }
  return out;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    // Start keyboard focus inside the dialog unless a field already took it.
    const box = boxRef.current;
    if (box && !box.contains(document.activeElement)) {
      box.querySelector<HTMLElement>("input, button:not([data-close])")?.focus();
    }
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full sm:max-w-md bg-cards-bg border border-border rounded-t-xl sm:rounded-lg shadow-xl flex flex-col max-h-[85vh] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border shrink-0">
          <h2 className="text-sm font-semibold tracking-tight truncate">{title}</h2>
          <button
            type="button"
            data-close
            onClick={onClose}
            className="h-9 w-9 -mr-2 flex items-center justify-center rounded hover:bg-muted-bg text-muted hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-4 py-3 overflow-y-auto">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2 px-4 py-3 border-t border-border shrink-0">{footer}</div>
        )}
      </div>
    </div>
  );
}

export const BTN =
  "inline-flex items-center justify-center gap-1.5 px-3 min-h-9 text-xs rounded font-medium transition-colors disabled:opacity-50";
export const BTN_PRIMARY = `${BTN} bg-accent text-accent-fg hover:opacity-90`;
export const BTN_PLAIN = `${BTN} border border-border bg-muted-bg/50 hover:bg-muted-bg text-foreground/90`;
const BTN_DANGER = `${BTN} bg-error text-white hover:opacity-90`;

export function NameDialog({
  title,
  initial = "",
  label = "Group name",
  placeholder = "Apps, Clients, Internal...",
  submitLabel,
  busy,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: string;
  label?: string;
  placeholder?: string;
  submitLabel: string;
  busy: boolean;
  error: string | null;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);
  const valid = name.trim().length > 0;
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={BTN_PLAIN} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="group-name-form"
            className={BTN_PRIMARY}
            disabled={!valid || busy}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {submitLabel}
          </button>
        </>
      }
    >
      <form
        id="group-name-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) onSubmit(name);
        }}
      >
        <label className="block text-[11px] text-muted mb-1.5" htmlFor="group-name-input">
          {label}
        </label>
        <input
          id="group-name-input"
          autoFocus
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={placeholder}
          className="w-full px-3 py-2 text-base sm:text-sm rounded border border-border bg-background/40 outline-none focus:border-accent"
        />
        {error && (
          <p className="mt-2 text-xs text-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

type DeleteChoice = DeleteOutcome["kind"];

export function DeleteGroupDialog({
  group,
  groups,
  count,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  group: ProjectGroup;
  /** Every group, for the move targets and the sub-group count. */
  groups: ProjectGroup[];
  /** Projects inside it (sub-groups included) that are on the page. */
  count: number;
  busy: boolean;
  error: string | null;
  onConfirm: (outcome: DeleteOutcome | undefined) => void;
  onClose: () => void;
}) {
  const subs = groups.filter((g) => g.parent === group.id);
  const hasSubs = subs.length > 0;
  // The stored member lists decide, not the visible count: a group holding
  // only hidden projects still needs a choice, or the server refuses.
  const stored = group.projects.length + subs.reduce((t, g) => t + g.projects.length, 0);
  const needsChoice = hasSubs || group.projects.length > 0;

  // With sub-groups, everything can only move into another top-level group
  // (the sub-groups come along). Without, any other group or sub-group will do.
  const targets = hasSubs
    ? groups.filter((g) => !g.parent && g.id !== group.id).map((g) => ({ group: g, depth: 0 as const }))
    : treeOrder(groups).filter((t) => t.group.id !== group.id);
  const [choice, setChoice] = useState<DeleteChoice>(targets.length > 0 ? "move" : "ungroup");
  // A sub-group's own parent is the natural place for its projects.
  const [to, setTo] = useState(
    (group.parent && targets.some((t) => t.group.id === group.parent) ? group.parent : targets[0]?.group.id) ?? ""
  );

  function confirm() {
    if (!needsChoice) return onConfirm(undefined);
    if (choice === "move") return onConfirm({ kind: "move", to });
    onConfirm({ kind: choice });
  }

  const n = Math.max(count, stored);
  const them = n === 1 ? "it" : "them";
  const noTarget = hasSubs ? "There is no other top-level group yet." : "There is no other group yet.";
  const options: { kind: DeleteChoice; label: string; hint: string; disabled?: boolean }[] = hasSubs
    ? [
        {
          kind: "move",
          label: "Move everything into another group",
          hint: targets.length > 0 ? "Its sub-groups come along as sub-groups there." : noTarget,
          disabled: targets.length === 0,
        },
        {
          kind: "ungroup",
          label: "Ungroup",
          hint: `Its sub-groups become groups of their own${
            group.projects.length > 0 ? "; its other projects go to Ungrouped" : ""
          }.`,
        },
        {
          kind: "hide",
          label: "Ungroup and hide every project inside",
          hint: "The sub-groups are removed too. Manage brings the projects back.",
        },
        {
          kind: "archive",
          label: "Archive every project inside",
          hint: "The sub-groups are removed too. Folders are not touched.",
        },
      ]
    : [
        {
          kind: "move",
          label: "Move to another group",
          hint: targets.length > 0 ? "" : noTarget,
          disabled: targets.length === 0,
        },
        { kind: "ungroup", label: `Ungroup ${them}`, hint: "They go to Ungrouped." },
        { kind: "hide", label: `Ungroup and hide ${them}`, hint: "Same as the hide button; Manage brings them back." },
        { kind: "archive", label: `Archive ${them}`, hint: "They move to the Archived section. Folders are not touched." },
      ];

  const what = group.parent ? "sub-group" : "group";
  const question = hasSubs
    ? `It holds ${plural(subs.length, "sub-group")} and ${plural(n, "project")}. What should happen to them?`
    : `It still has ${plural(n, "project")}. What should happen to ${them}?`;

  return (
    <Dialog
      title={`Delete "${group.name}"?`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={BTN_PLAIN} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={BTN_DANGER}
            onClick={confirm}
            disabled={busy || (needsChoice && choice === "move" && !to)}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Delete {what}
          </button>
        </>
      }
    >
      {!needsChoice ? (
        <p className="text-sm text-foreground/90">This {what} is empty. Delete it?</p>
      ) : (
        <fieldset>
          <legend className="text-sm text-foreground/90 mb-3">{question}</legend>
          <div className="space-y-1">
            {options.map((o) => (
              <label
                key={o.kind}
                className={`flex items-start gap-3 px-2 py-2 rounded ${
                  o.disabled ? "opacity-50" : "cursor-pointer hover:bg-muted-bg/40"
                } ${choice === o.kind ? "bg-muted-bg/50" : ""}`}
              >
                <input
                  type="radio"
                  name="delete-choice"
                  value={o.kind}
                  checked={choice === o.kind}
                  disabled={o.disabled}
                  onChange={() => setChoice(o.kind)}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{o.label}</span>
                  {o.hint && <span className="block text-[11px] text-muted mt-0.5">{o.hint}</span>}
                  {o.kind === "move" && choice === "move" && targets.length > 0 && (
                    <select
                      aria-label="Group to move them to"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                      className="mt-2 w-full px-2 py-1.5 text-sm rounded border border-border bg-background/40 outline-none focus:border-accent"
                    >
                      {targets.map((t) => (
                        <option key={t.group.id} value={t.group.id}>
                          {t.depth === 1 ? `\u00a0\u00a0\u00a0\u00a0${t.group.name}` : t.group.name}
                        </option>
                      ))}
                    </select>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {error && (
        <p className="mt-3 text-xs text-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

/** A group header's menu: rename, new sub-group, move it, delete it. */
export function GroupActionsDialog({
  group,
  groups,
  busy,
  error,
  onRename,
  onNewSub,
  onNest,
  onDelete,
  onClose,
}: {
  group: ProjectGroup;
  groups: ProjectGroup[];
  busy: boolean;
  error: string | null;
  onRename: () => void;
  onNewSub: () => void;
  onNest: (parent: string | null) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const isSub = !!group.parent;
  const subCount = groups.filter((g) => g.parent === group.id).length;
  const parentName = isSub ? groups.find((g) => g.id === group.parent)?.name : undefined;
  // Where it can go: top level, or inside any other top-level group. A group
  // with sub-groups of its own stays top-level (no third level).
  const homes: { id: string | null; name: string }[] = [
    { id: null, name: "Top level, as its own group" },
    ...groups.filter((g) => !g.parent && g.id !== group.id).map((g) => ({ id: g.id as string | null, name: g.name })),
  ];
  const here = group.parent ?? null;

  return (
    <Dialog title={group.name} onClose={onClose}>
      {parentName && <p className="text-[11px] text-muted -mt-1 mb-3">Sub-group in {parentName}</p>}
      <div className="flex flex-wrap gap-2 mb-4">
        <button type="button" className={BTN_PLAIN} disabled={busy} onClick={onRename}>
          <Pencil className="h-3.5 w-3.5" /> Rename
        </button>
        {!isSub && (
          <button type="button" className={BTN_PLAIN} disabled={busy} onClick={onNewSub}>
            <FolderPlus className="h-3.5 w-3.5" /> New sub-group
          </button>
        )}
        <button type="button" className={`${BTN_PLAIN} hover:text-error`} disabled={busy} onClick={onDelete}>
          <Trash2 className="h-3.5 w-3.5" /> Delete
        </button>
      </div>

      <div className="text-[10px] uppercase tracking-wider text-muted/70 font-semibold mb-1.5 flex items-center gap-1.5">
        <FolderInput className="h-3 w-3" /> {isSub ? "Move sub-group" : "Put inside another group"}
      </div>
      {subCount > 0 ? (
        <p className="text-[11px] text-muted leading-relaxed">
          It holds {plural(subCount, "sub-group")}, so it stays at the top level. A sub-group cannot hold
          sub-groups of its own.
        </p>
      ) : homes.length === 1 ? (
        <p className="text-[11px] text-muted leading-relaxed">There is no other group to put it in yet.</p>
      ) : (
        <ul className="space-y-0.5">
          {homes.map((h) => {
            const now = h.id === here;
            return (
              <li key={h.id ?? "__top"}>
                <button
                  type="button"
                  disabled={busy || now}
                  onClick={() => onNest(h.id)}
                  className={`w-full flex items-center gap-2 px-2 min-h-10 rounded text-sm text-left ${
                    now ? "text-muted" : "hover:bg-muted-bg/50 text-foreground/90"
                  } ${h.id === null ? "italic" : ""}`}
                >
                  <span className="w-4 shrink-0">{now && <Check className="h-4 w-4 text-accent" />}</span>
                  <span className="truncate">{h.id === null ? h.name : `Inside ${h.name}`}</span>
                  {now && <span className="ml-auto text-[11px] not-italic">here now</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {busy && <Loader2 className="h-4 w-4 animate-spin text-muted mt-2" />}
      {error && (
        <p className="mt-2 text-xs text-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

export function ProjectActionsDialog({
  name,
  groups,
  currentGroup,
  busy,
  error,
  onMove,
  onArchive,
  onHide,
  onClose,
}: {
  name: string;
  groups: ProjectGroup[];
  currentGroup: string | null;
  busy: boolean;
  error: string | null;
  onMove: (groupId: string | null) => void;
  onArchive: () => void;
  onHide: () => void;
  onClose: () => void;
}) {
  const targets: { id: string | null; name: string; depth: 0 | 1 }[] = [
    ...treeOrder(groups).map((t) => ({ id: t.group.id as string | null, name: t.group.name, depth: t.depth })),
    { id: null, name: "Ungrouped", depth: 0 },
  ];
  return (
    <Dialog title={name} onClose={onClose}>
      <div className="text-[10px] uppercase tracking-wider text-muted/70 font-semibold mb-1.5 flex items-center gap-1.5">
        <FolderInput className="h-3 w-3" /> Move to group
      </div>
      {groups.length === 0 && (
        <p className="text-[11px] text-muted mb-2">
          No groups yet. Make one with New group at the top of the page.
        </p>
      )}
      <ul className="space-y-0.5 mb-4">
        {targets.map((t) => {
          const here = t.id === currentGroup;
          return (
            <li key={t.id ?? "__ungrouped"}>
              <button
                type="button"
                disabled={busy || here}
                onClick={() => onMove(t.id)}
                className={`w-full flex items-center gap-2 pr-2 min-h-10 rounded text-sm text-left ${
                  t.depth === 1 ? "pl-7" : "pl-2"
                } ${here ? "text-muted" : "hover:bg-muted-bg/50 text-foreground/90"} ${t.id === null ? "italic" : ""}`}
              >
                <span className="w-4 shrink-0">{here && <Check className="h-4 w-4 text-accent" />}</span>
                {t.depth === 1 && <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-muted/70 -ml-1" aria-hidden />}
                <span className="truncate">{t.name}</span>
                {here && <span className="ml-auto text-[11px] not-italic">here now</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
        <button type="button" className={BTN_PLAIN} disabled={busy} onClick={onArchive}>
          <Archive className="h-3.5 w-3.5" /> Archive
        </button>
        <button type="button" className={BTN_PLAIN} disabled={busy} onClick={onHide}>
          <EyeOff className="h-3.5 w-3.5" /> Hide
        </button>
        {busy && <Loader2 className="h-4 w-4 animate-spin self-center text-muted" />}
      </div>
      <p className="text-[11px] text-muted mt-2 leading-relaxed">
        Archive is for finished or shelved work; it has its own section at the bottom of the
        list. Hide takes it off the list until you bring it back with Manage. Neither one moves
        or changes the project folder.
      </p>
      {error && (
        <p className="mt-2 text-xs text-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
