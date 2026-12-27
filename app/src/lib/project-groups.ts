import path from "node:path";
import { randomUUID } from "node:crypto";
import { promises as fsp } from "node:fs";
import { SETTINGS_FILE } from "./config";
import { clampStage } from "./project-stage";

/**
 * Project groups, archive and stage, for the Projects page.
 *
 * One JSON file next to hidden-projects.json (~/.aiteam/project-groups.json),
 * so every dashboard process on this machine reads the same list.
 *
 * Everything here is LIST state, keyed by project slug (the folder name).
 * Nothing in this module moves, renames or deletes a project folder; archive
 * only takes a name off the main list. Hide stays in hidden-projects.ts.
 *
 * Invariants, enforced by normalizeState() on every read and every write:
 *  - a project is in at most one group (first one wins on a bad file);
 *  - an archived project is in no group, so restoring it lands in Ungrouped;
 *  - stage values are whole numbers 0 to 100;
 *  - exactly one level of nesting: a group is top-level (no `parent`) or a
 *    sub-group whose parent is a top-level group. A sub-group never holds
 *    another sub-group. A bad file (missing parent, a loop, a third level)
 *    is repaired on read by making the offender top-level.
 *
 * Groups stay one flat array. Display order among siblings (top-level groups,
 * or the sub-groups of one parent) is their order in that array, so a file
 * from before sub-groups existed loads unchanged.
 */

export interface ProjectGroup {
  id: string;
  name: string;
  /** Member slugs. Display order is the page's own sort, not this order. */
  projects: string[];
  /** Id of the top-level group this sub-group sits in. Absent on top-level groups. */
  parent?: string;
}

export interface ProjectGroupsState {
  /** Array order is the display order. */
  groups: ProjectGroup[];
  archived: string[];
  stage: Record<string, number>;
}

export type DeleteOutcome =
  | { kind: "move"; to: string }
  | { kind: "ungroup" }
  | { kind: "hide" }
  | { kind: "archive" };

export type GroupAction =
  | { action: "create"; name: string; parent?: string | null }
  | { action: "rename"; id: string; name: string }
  | { action: "reorder"; id: string; direction: "up" | "down" }
  | { action: "delete"; id: string; outcome?: DeleteOutcome }
  | { action: "assign"; project: string; group: string | null }
  | { action: "nest"; id: string; parent: string | null }
  | { action: "archive"; project: string }
  | { action: "restore"; project: string }
  | { action: "stage"; project: string; value: number | null };

export type ActionResult =
  | {
      ok: true;
      state: ProjectGroupsState;
      /** Projects the caller must add to the hidden list (delete + "hide"). */
      hide: string[];
      /** Id of a group this action created. */
      created?: string;
    }
  | { ok: false; error: string };

export const MAX_GROUP_NAME = 60;
export const MAX_GROUPS = 100;
const MAX_KEY = 200;

export function emptyState(): ProjectGroupsState {
  return { groups: [], archived: [], stage: {} };
}

function cleanKey(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s || s.length > MAX_KEY) return null;
  return s;
}

/** Trim, fold runs of whitespace (newlines included) to one space, cap length. */
export function cleanGroupName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().slice(0, MAX_GROUP_NAME).trim();
  return s || null;
}

/** Repair anything a hand edit or an old version could leave in the file. */
export function normalizeState(raw: unknown): ProjectGroupsState {
  const out = emptyState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;

  const archived = new Set<string>();
  if (Array.isArray(r.archived)) {
    for (const a of r.archived) {
      const k = cleanKey(a);
      if (k) archived.add(k);
    }
  }
  out.archived = [...archived].sort((a, b) => a.localeCompare(b));

  const seenIds = new Set<string>();
  const placed = new Set<string>();
  const rawParent = new Map<string, string | null>();
  if (Array.isArray(r.groups)) {
    for (const g of r.groups) {
      if (out.groups.length >= MAX_GROUPS) break;
      if (!g || typeof g !== "object") continue;
      const gr = g as Record<string, unknown>;
      const id = cleanKey(gr.id);
      const name = cleanGroupName(gr.name);
      if (!id || !name || seenIds.has(id)) continue;
      seenIds.add(id);
      const projects: string[] = [];
      if (Array.isArray(gr.projects)) {
        for (const p of gr.projects) {
          const k = cleanKey(p);
          if (!k || placed.has(k) || archived.has(k)) continue;
          placed.add(k);
          projects.push(k);
        }
      }
      rawParent.set(id, cleanKey(gr.parent));
      out.groups.push({ id, name, projects });
    }
  }

  // One level only. A parent counts if it exists, is not the group itself,
  // and claims no parent of its own. Anything else (missing parent, a loop,
  // a third level) leaves the group top-level, its projects untouched.
  for (const g of out.groups) {
    const p = rawParent.get(g.id) ?? null;
    if (p && p !== g.id && seenIds.has(p) && !rawParent.get(p)) g.parent = p;
  }

  if (r.stage && typeof r.stage === "object" && !Array.isArray(r.stage)) {
    for (const [k, v] of Object.entries(r.stage as Record<string, unknown>)) {
      const key = cleanKey(k);
      const val = clampStage(v);
      if (key && val !== null) out.stage[key] = val;
    }
  }
  return out;
}

function clone(s: ProjectGroupsState): ProjectGroupsState {
  return {
    groups: s.groups.map((g) => ({ ...g, projects: [...g.projects] })),
    archived: [...s.archived],
    stage: { ...s.stage },
  };
}

/** Top-level groups compare with top-level groups; sub-groups with their siblings. */
function nameTaken(
  s: ProjectGroupsState,
  name: string,
  parent: string | null,
  exceptId?: string
): boolean {
  const n = name.toLocaleLowerCase();
  return s.groups.some(
    (g) => g.id !== exceptId && (g.parent ?? null) === parent && g.name.toLocaleLowerCase() === n
  );
}

function takenMessage(s: ProjectGroupsState, name: string, parent: string | null): string {
  if (!parent) return `a group called "${name}" already exists`;
  const p = s.groups.find((g) => g.id === parent);
  return `"${p?.name ?? "that group"}" already has a sub-group called "${name}"`;
}

export function subGroupsOf(s: ProjectGroupsState, id: string): ProjectGroup[] {
  return s.groups.filter((g) => g.parent === id);
}

/** Set or clear a parent without leaving `parent: undefined` in the file. */
function setParent(g: ProjectGroup, parent: string | null): void {
  if (parent) g.parent = parent;
  else delete g.parent;
}

function removeFromGroups(s: ProjectGroupsState, project: string): void {
  for (const g of s.groups) g.projects = g.projects.filter((p) => p !== project);
}

function newGroupId(): string {
  return `g-${randomUUID().slice(0, 8)}`;
}

const fail = (error: string): ActionResult => ({ ok: false, error });

/**
 * Delete a top-level group that has sub-groups. Always needs a choice, since
 * the sub-groups need somewhere to go even when no project is filed:
 *  - move:    everything goes into another top-level group; the sub-groups
 *             come along as sub-groups there, its loose projects as loose.
 *  - ungroup: the sub-groups become top-level groups where the parent was;
 *             its loose projects go to Ungrouped.
 *  - hide:    every project inside is ungrouped and returned for hiding; the
 *             sub-groups are removed.
 *  - archive: every project inside is archived; the sub-groups are removed.
 * A name clash with a group already at the destination refuses the whole
 * delete rather than renaming anything behind the owner's back.
 */
function deleteParent(
  s: ProjectGroupsState,
  g: ProjectGroup,
  subs: ProjectGroup[],
  kind: unknown,
  o: Record<string, unknown> | undefined
): ActionResult {
  const subIds = new Set(subs.map((x) => x.id));
  const everything = [...g.projects, ...subs.flatMap((x) => x.projects)];

  /** First sub-group whose name is already used among its new siblings. */
  const clashUnder = (parent: string | null): ActionResult | null => {
    for (const sub of subs) {
      const n = sub.name.toLocaleLowerCase();
      const taken = s.groups.some(
        (x) =>
          x.id !== g.id &&
          !subIds.has(x.id) &&
          (x.parent ?? null) === parent &&
          x.name.toLocaleLowerCase() === n
      );
      if (taken) return fail(`${takenMessage(s, sub.name, parent)}; rename one of them first`);
    }
    return null;
  };

  if (kind === "move") {
    const to = s.groups.find((x) => x.id === o?.to);
    if (!to || to.id === g.id || subIds.has(to.id)) return fail("pick another group to move them to");
    if (to.parent) return fail("move them into a top-level group; a sub-group cannot hold sub-groups");
    const err = clashUnder(to.id);
    if (err) return err;
    to.projects.push(...g.projects.filter((p) => !to.projects.includes(p)));
    for (const sub of subs) setParent(sub, to.id);
    // Arrivals land last among the target's sub-groups, in their old order.
    s.groups = [...s.groups.filter((x) => x.id !== g.id && !subIds.has(x.id)), ...subs];
    return { ok: true, state: s, hide: [] };
  }

  if (kind === "ungroup") {
    // The parent's own name leaves with it, so a sub-group may share it.
    const err = clashUnder(null);
    if (err) return err;
    for (const sub of subs) setParent(sub, null);
    // The promoted sub-groups take the parent's place in the list.
    const rest = s.groups.filter((x) => !subIds.has(x.id));
    rest.splice(rest.findIndex((x) => x.id === g.id), 1, ...subs);
    s.groups = rest;
    return { ok: true, state: s, hide: [] };
  }

  if (kind === "hide" || kind === "archive") {
    if (kind === "archive") {
      for (const p of everything) if (!s.archived.includes(p)) s.archived.push(p);
      s.archived.sort((x, y) => x.localeCompare(y));
    }
    s.groups = s.groups.filter((x) => x.id !== g.id && !subIds.has(x.id));
    return { ok: true, state: s, hide: kind === "hide" ? everything : [] };
  }

  return fail("this group still has sub-groups; choose what happens to them");
}

/**
 * Apply one action to a state. Pure apart from the id generator: takes the
 * request body as `unknown` and validates it, so the route can hand it over
 * as is. Never mutates `state`.
 */
export function applyAction(
  state: ProjectGroupsState,
  input: unknown,
  makeId: () => string = newGroupId
): ActionResult {
  if (!input || typeof input !== "object") return fail("body must be an object");
  const a = input as Record<string, unknown>;
  const s = clone(normalizeState(state));
  const group = (id: unknown) => s.groups.find((g) => g.id === id);

  switch (a.action) {
    case "create": {
      const name = cleanGroupName(a.name);
      if (!name) return fail("group name required");
      let parent: string | null = null;
      if (a.parent !== null && a.parent !== undefined && a.parent !== "") {
        const p = group(a.parent);
        if (!p) return fail("no such group");
        if (p.parent) return fail("a sub-group cannot hold another sub-group");
        parent = p.id;
      }
      if (nameTaken(s, name, parent)) return fail(takenMessage(s, name, parent));
      if (s.groups.length >= MAX_GROUPS) return fail("too many groups");
      let id = makeId();
      while (group(id)) id = makeId();
      const g: ProjectGroup = { id, name, projects: [] };
      setParent(g, parent);
      s.groups.push(g);
      return { ok: true, state: s, hide: [], created: id };
    }

    case "rename": {
      const g = group(a.id);
      if (!g) return fail("no such group");
      const name = cleanGroupName(a.name);
      if (!name) return fail("group name required");
      const parent = g.parent ?? null;
      if (nameTaken(s, name, parent, g.id)) return fail(takenMessage(s, name, parent));
      g.name = name;
      return { ok: true, state: s, hide: [] };
    }

    case "reorder": {
      // Swap with the nearest sibling (same parent) above or below; groups
      // under other parents sit in between in the array and stay put.
      const i = s.groups.findIndex((g) => g.id === a.id);
      if (i < 0) return fail("no such group");
      if (a.direction !== "up" && a.direction !== "down") return fail("direction must be up or down");
      const parent = s.groups[i].parent ?? null;
      const step = a.direction === "up" ? -1 : 1;
      let j = i + step;
      while (j >= 0 && j < s.groups.length && (s.groups[j].parent ?? null) !== parent) j += step;
      if (j >= 0 && j < s.groups.length) {
        [s.groups[i], s.groups[j]] = [s.groups[j], s.groups[i]];
      }
      return { ok: true, state: s, hide: [] };
    }

    case "delete": {
      const g = group(a.id);
      if (!g) return fail("no such group");
      const o = a.outcome as Record<string, unknown> | undefined;
      const kind = o && typeof o === "object" ? o.kind : undefined;
      const subs = subGroupsOf(s, g.id);

      if (subs.length > 0) return deleteParent(s, g, subs, kind, o);

      const members = [...g.projects];
      let hide: string[] = [];
      if (members.length > 0) {
        if (kind === "move") {
          // Any other group: its own parent, a sibling, another top-level
          // group or another group's sub-group.
          const to = group(o!.to);
          if (!to || to.id === g.id) return fail("pick another group to move them to");
          to.projects.push(...members.filter((p) => !to.projects.includes(p)));
        } else if (kind === "archive") {
          for (const p of members) if (!s.archived.includes(p)) s.archived.push(p);
          s.archived.sort((x, y) => x.localeCompare(y));
        } else if (kind === "hide") {
          hide = members;
        } else if (kind !== "ungroup") {
          return fail("this group still has projects; choose what happens to them");
        }
      }
      s.groups = s.groups.filter((x) => x.id !== g.id);
      return { ok: true, state: s, hide };
    }

    case "nest": {
      // Move a group under another top-level group, or (parent null) make it
      // top-level. A group with sub-groups of its own cannot go under another:
      // that would be a third level.
      const g = group(a.id);
      if (!g) return fail("no such group");
      let parent: string | null = null;
      if (a.parent !== null && a.parent !== undefined && a.parent !== "") {
        const p = group(a.parent);
        if (!p) return fail("no such group");
        if (p.id === g.id) return fail("a group cannot go inside itself");
        if (p.parent) return fail("a sub-group cannot hold another sub-group");
        if (subGroupsOf(s, g.id).length > 0) {
          return fail(`"${g.name}" has sub-groups of its own, so it cannot go inside another group`);
        }
        parent = p.id;
      }
      const from = g.parent ?? null;
      if (from === parent) return { ok: true, state: s, hide: [] };
      if (nameTaken(s, g.name, parent, g.id)) return fail(takenMessage(s, g.name, parent));
      setParent(g, parent);
      // Land last among its new siblings; a promoted group lands right after
      // the parent it came out of, so it stays where the owner was looking.
      s.groups = s.groups.filter((x) => x.id !== g.id);
      const at = parent === null && from ? s.groups.findIndex((x) => x.id === from) + 1 : s.groups.length;
      s.groups.splice(at, 0, g);
      return { ok: true, state: s, hide: [] };
    }

    case "assign": {
      const project = cleanKey(a.project);
      if (!project) return fail("project required");
      if (a.group !== null && a.group !== undefined && a.group !== "") {
        const g = group(a.group);
        if (!g) return fail("no such group");
        removeFromGroups(s, project);
        g.projects.push(project);
      } else {
        removeFromGroups(s, project);
      }
      // Putting an archived project somewhere brings it back to the list.
      s.archived = s.archived.filter((p) => p !== project);
      return { ok: true, state: s, hide: [] };
    }

    case "archive": {
      const project = cleanKey(a.project);
      if (!project) return fail("project required");
      removeFromGroups(s, project);
      if (!s.archived.includes(project)) s.archived.push(project);
      s.archived.sort((x, y) => x.localeCompare(y));
      return { ok: true, state: s, hide: [] };
    }

    case "restore": {
      const project = cleanKey(a.project);
      if (!project) return fail("project required");
      // Already in no group (archive removed it), so it comes back Ungrouped.
      s.archived = s.archived.filter((p) => p !== project);
      return { ok: true, state: s, hide: [] };
    }

    case "stage": {
      const project = cleanKey(a.project);
      if (!project) return fail("project required");
      if (a.value === null) {
        delete s.stage[project];
      } else {
        const v = clampStage(a.value);
        if (v === null) return fail("stage must be a number from 0 to 100");
        s.stage[project] = v;
      }
      return { ok: true, state: s, hide: [] };
    }

    default:
      return fail("unknown action");
  }
}

/** Projects an action would act on, so the route can check they exist. */
export function actionProject(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const a = input as Record<string, unknown>;
  if (a.action === "assign" || a.action === "archive" || a.action === "stage") {
    return cleanKey(a.project);
  }
  return null;
}

// ---------------------------------------------------------------- file I/O

export function groupsFile(): string {
  return path.join(path.dirname(SETTINGS_FILE), "project-groups.json");
}

interface ReadResult {
  state: ProjectGroupsState;
  /** The file exists but is not JSON. Kept aside before the next write. */
  malformed: boolean;
}

async function readFileState(file: string): Promise<ReadResult> {
  let raw: string;
  try {
    raw = await fsp.readFile(file, "utf8");
  } catch {
    return { state: emptyState(), malformed: false };
  }
  try {
    return { state: normalizeState(JSON.parse(raw)), malformed: false };
  } catch {
    return { state: emptyState(), malformed: true };
  }
}

export async function readProjectGroups(file: string = groupsFile()): Promise<ProjectGroupsState> {
  return (await readFileState(file)).state;
}

/** Archived slugs only; what discoverProjects() needs. */
export async function readArchivedProjects(file: string = groupsFile()): Promise<string[]> {
  return (await readProjectGroups(file)).archived;
}

/** Temp file then rename, so a reader never sees half a file. */
async function writeAtomic(file: string, state: ProjectGroupsState): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  // Windows refuses the rename for a moment if another process has the file
  // open (the second pm2 app reading it). Retry briefly before giving up.
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
}

// One write at a time in this process, so two quick clicks cannot read the
// same old state and drop each other's change.
let queue: Promise<unknown> = Promise.resolve();

export function updateProjectGroups(
  input: unknown,
  file: string = groupsFile(),
  makeId?: () => string
): Promise<ActionResult> {
  const run = queue.then(async () => {
    const { state, malformed } = await readFileState(file);
    const result = applyAction(state, input, makeId);
    if (!result.ok) return result;
    if (malformed) {
      // Keep the unreadable file rather than silently overwriting it.
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      await fsp.copyFile(file, `${file}.bad-${stamp}`).catch(() => {});
    }
    await writeAtomic(file, result.state);
    return result;
  });
  queue = run.catch(() => {});
  return run;
}
