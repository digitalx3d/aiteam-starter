"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FolderPlus } from "lucide-react";
import { NameDialog } from "@/components/project-group-dialogs";
import { Tooltip } from "@/components/tooltip";

/** Projects page header: make a new (empty) group. */
export function NewGroupButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(name: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/projects/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", name }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? "Could not save the group.");
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError("Could not reach the dashboard.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Tooltip content="Make a group to file projects in">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 max-md:min-h-10 rounded-md border border-border bg-muted-bg/50 hover:bg-muted-bg text-xs font-medium text-foreground/90 transition-colors"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">New group</span>
          <span className="sm:hidden">Group</span>
        </button>
      </Tooltip>
      {open && (
        <NameDialog
          title="New group"
          submitLabel="Create"
          busy={busy}
          error={error}
          onSubmit={create}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
