import { isExactProjectSlug } from "@/lib/projects";
import { setProjectHidden } from "@/lib/hidden-projects";
import {
  actionProject,
  readProjectGroups,
  updateProjectGroups,
} from "@/lib/project-groups";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Project groups, archive and stage (lib/project-groups.ts). List state only:
 * nothing here touches a project folder. Cross-site posts are already refused
 * by the front-door check in src/proxy.ts (Origin and JSON-only bodies).
 */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function GET() {
  return json({ ok: true, state: await readProjectGroups() });
}

/**
 * One change per request:
 *   { action: "create", name, parent?: id | null }   (parent: a top-level group)
 *   { action: "rename", id, name }
 *   { action: "reorder", id, direction: "up" | "down" }   (among siblings)
 *   { action: "delete", id, outcome?: { kind: "move", to } | { kind: "ungroup" | "hide" | "archive" } }
 *   { action: "nest", id, parent: id | null }   (move under a top-level group, or make top-level)
 *   { action: "assign", project, group: id | null }   (any group, sub-groups included)
 * One level of nesting only; lib/project-groups.ts enforces it.
 *   { action: "archive" | "restore", project }
 *   { action: "stage", project, value: 0..100 | null }
 * Answers with the whole new state so the page can redraw from it.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "invalid json" }, 400);
  }

  // Only real project folders get filed, archived or staged, so the file
  // cannot fill up with made-up names. Restore is left open on purpose: it
  // must still work for a project whose folder has since gone.
  const project = actionProject(body);
  if (project !== null && !(await isExactProjectSlug(project))) {
    return json({ ok: false, error: "no such project" }, 404);
  }

  const result = await updateProjectGroups(body);
  if (!result.ok) return json(result, 400);

  // "Ungroup and hide" on a group delete: the hidden list is its own file.
  for (const name of result.hide) await setProjectHidden(name, true);

  return json({ ok: true, state: result.state, created: result.created ?? null, hidden: result.hide });
}
