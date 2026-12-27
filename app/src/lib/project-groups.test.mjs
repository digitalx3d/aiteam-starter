// Tests for project groups, archive and stage (lib/project-groups.ts).
// Run from the app folder:
//   node --test src/lib/project-groups.test.mjs
// Every file write goes to a temp folder, never ~/.aiteam.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register(new URL("./test-support/ts-resolve.mjs", import.meta.url));
const { applyAction, normalizeState, emptyState, readProjectGroups, updateProjectGroups, readArchivedProjects } =
  await import("./project-groups.ts");
const { clampStage, stageBand } = await import("./project-stage.ts");

let n = 0;
const ids = () => `g${++n}`;
const ok = (r) => {
  assert.equal(r.ok, true, r.error);
  return r;
};
function apply(state, action) {
  return ok(applyAction(state, action, ids)).state;
}

/** Apps (CakeShop, podcastLaunch), Clients (AtelierClient), Internal (empty). */
function seed() {
  n = 0;
  let s = emptyState();
  s = apply(s, { action: "create", name: "Apps" }); // g1
  s = apply(s, { action: "create", name: "Clients" }); // g2
  s = apply(s, { action: "create", name: "Internal" }); // g3
  s = apply(s, { action: "assign", project: "CakeShop", group: "g1" });
  s = apply(s, { action: "assign", project: "podcastLaunch", group: "g1" });
  s = apply(s, { action: "assign", project: "AtelierClient", group: "g2" });
  return s;
}
const names = (s) => s.groups.map((g) => g.name);
const members = (s, id) => s.groups.find((g) => g.id === id)?.projects;

test("create names groups, trims and folds whitespace, refuses blanks and duplicates", () => {
  const s = seed();
  assert.deepEqual(names(s), ["Apps", "Clients", "Internal"]);
  const r = ok(applyAction(s, { action: "create", name: "  Side \n projects " }, () => "gx"));
  assert.equal(r.created, "gx");
  assert.equal(r.state.groups.at(-1).name, "Side projects");
  for (const name of ["", "   ", 5, null, undefined]) {
    assert.equal(applyAction(s, { action: "create", name }).ok, false, String(name));
  }
  assert.equal(applyAction(s, { action: "create", name: "apps" }).ok, false, "case-insensitive duplicate");
  assert.equal(applyAction(s, { action: "create", name: "x".repeat(200) }, () => "gy").state.groups.at(-1).name.length, 60);
});

test("the input state is never mutated", () => {
  const s = seed();
  const before = JSON.stringify(s);
  applyAction(s, { action: "delete", id: "g1", outcome: { kind: "archive" } });
  applyAction(s, { action: "stage", project: "CakeShop", value: 50 });
  assert.equal(JSON.stringify(s), before);
});

test("rename changes the name only, and refuses another group's name", () => {
  const s = seed();
  const r = apply(s, { action: "rename", id: "g2", name: "Client work" });
  assert.deepEqual(names(r), ["Apps", "Client work", "Internal"]);
  assert.deepEqual(members(r, "g2"), ["AtelierClient"]);
  assert.equal(applyAction(s, { action: "rename", id: "g2", name: "APPS" }).ok, false);
  assert.equal(ok(applyAction(s, { action: "rename", id: "g2", name: "CLIENTS" })).state.groups[1].name, "CLIENTS");
  assert.equal(applyAction(s, { action: "rename", id: "nope", name: "X" }).ok, false);
});

test("reorder moves a group up or down and stops at the ends", () => {
  const s = seed();
  assert.deepEqual(names(apply(s, { action: "reorder", id: "g3", direction: "up" })), ["Apps", "Internal", "Clients"]);
  assert.deepEqual(names(apply(s, { action: "reorder", id: "g1", direction: "down" })), ["Clients", "Apps", "Internal"]);
  assert.deepEqual(names(apply(s, { action: "reorder", id: "g1", direction: "up" })), names(s));
  assert.deepEqual(names(apply(s, { action: "reorder", id: "g3", direction: "down" })), names(s));
  assert.equal(applyAction(s, { action: "reorder", id: "g1", direction: "sideways" }).ok, false);
});

test("a project sits in at most one group; assigning moves it, null ungroups it", () => {
  const s = seed();
  const moved = apply(s, { action: "assign", project: "CakeShop", group: "g3" });
  assert.deepEqual(members(moved, "g1"), ["podcastLaunch"]);
  assert.deepEqual(members(moved, "g3"), ["CakeShop"]);
  const ungrouped = apply(moved, { action: "assign", project: "CakeShop", group: null });
  assert.ok(ungrouped.groups.every((g) => !g.projects.includes("CakeShop")));
  assert.equal(applyAction(s, { action: "assign", project: "CakeShop", group: "nope" }).ok, false);
});

test("delete: an empty group just goes", () => {
  const r = ok(applyAction(seed(), { action: "delete", id: "g3" }));
  assert.deepEqual(names(r.state), ["Apps", "Clients"]);
  assert.deepEqual(r.hide, []);
});

test("delete: a group with projects refuses without a choice", () => {
  for (const outcome of [undefined, {}, { kind: "burn" }, "ungroup"]) {
    assert.equal(applyAction(seed(), { action: "delete", id: "g1", outcome }).ok, false, JSON.stringify(outcome));
  }
});

test("delete outcome 1: move them to another group", () => {
  const r = ok(applyAction(seed(), { action: "delete", id: "g1", outcome: { kind: "move", to: "g2" } }));
  assert.deepEqual(names(r.state), ["Clients", "Internal"]);
  assert.deepEqual(members(r.state, "g2"), ["AtelierClient", "CakeShop", "podcastLaunch"]);
  assert.deepEqual(r.hide, []);
  assert.equal(applyAction(seed(), { action: "delete", id: "g1", outcome: { kind: "move", to: "g1" } }).ok, false);
  assert.equal(applyAction(seed(), { action: "delete", id: "g1", outcome: { kind: "move", to: "gone" } }).ok, false);
});

test("delete outcome 2: ungroup them", () => {
  const r = ok(applyAction(seed(), { action: "delete", id: "g1", outcome: { kind: "ungroup" } }));
  assert.deepEqual(names(r.state), ["Clients", "Internal"]);
  assert.ok(r.state.groups.every((g) => !g.projects.includes("CakeShop")));
  assert.deepEqual(r.state.archived, []);
  assert.deepEqual(r.hide, []);
});

test("delete outcome 3: ungroup and hide them (the caller hides the returned names)", () => {
  const r = ok(applyAction(seed(), { action: "delete", id: "g1", outcome: { kind: "hide" } }));
  assert.deepEqual(names(r.state), ["Clients", "Internal"]);
  assert.deepEqual(r.hide, ["CakeShop", "podcastLaunch"]);
  assert.deepEqual(r.state.archived, []);
});

test("delete outcome 4: archive them", () => {
  const r = ok(applyAction(seed(), { action: "delete", id: "g1", outcome: { kind: "archive" } }));
  assert.deepEqual(names(r.state), ["Clients", "Internal"]);
  assert.deepEqual(r.state.archived, ["CakeShop", "podcastLaunch"]);
  assert.deepEqual(r.hide, []);
});

test("archive takes a project out of its group; restore brings it back Ungrouped", () => {
  const archived = apply(seed(), { action: "archive", project: "AtelierClient" });
  assert.deepEqual(archived.archived, ["AtelierClient"]);
  assert.deepEqual(members(archived, "g2"), []);
  const again = apply(archived, { action: "archive", project: "AtelierClient" });
  assert.deepEqual(again.archived, ["AtelierClient"], "archiving twice does not duplicate");
  const restored = apply(archived, { action: "restore", project: "AtelierClient" });
  assert.deepEqual(restored.archived, []);
  assert.ok(restored.groups.every((g) => !g.projects.includes("AtelierClient")));
  // Moving an archived project into a group restores it too.
  const placed = apply(archived, { action: "assign", project: "AtelierClient", group: "g3" });
  assert.deepEqual(placed.archived, []);
  assert.deepEqual(members(placed, "g3"), ["AtelierClient"]);
});

test("stage clamps to whole numbers 0 to 100, and null clears it", () => {
  let s = seed();
  const set = (value) => (s = apply(s, { action: "stage", project: "CakeShop", value }));
  set(65);
  assert.equal(s.stage.CakeShop, 65);
  set(150);
  assert.equal(s.stage.CakeShop, 100);
  set(-20);
  assert.equal(s.stage.CakeShop, 0);
  set(42.6);
  assert.equal(s.stage.CakeShop, 43);
  set("70");
  assert.equal(s.stage.CakeShop, 70);
  set(null);
  assert.equal("CakeShop" in s.stage, false);
  for (const value of ["abc", NaN, Infinity, undefined, {}, ""]) {
    assert.equal(applyAction(s, { action: "stage", project: "CakeShop", value }).ok, false, String(value));
  }
});

test("stage words follow the bands", () => {
  const word = (v) => stageBand(v)?.name ?? null;
  assert.equal(word(null), null);
  assert.equal(word(undefined), null);
  assert.deepEqual([0, 19, 20, 39, 40, 59, 60, 79, 80, 100].map(word), [
    "Idea", "Idea", "Prototype", "Prototype", "Building", "Building", "Live", "Live", "Mature", "Mature",
  ]);
  assert.equal(clampStage(250), 100);
  assert.equal(clampStage("x"), null);
});

test("unknown or malformed actions are refused, not thrown", () => {
  for (const body of [null, undefined, "create", 7, [], {}, { action: "explode" }, { action: "archive" }, { action: "archive", project: "  " }]) {
    assert.equal(applyAction(seed(), body).ok, false, JSON.stringify(body));
  }
});

test("normalizeState repairs a hand-edited file", () => {
  const s = normalizeState({
    groups: [
      { id: "a", name: " Apps ", projects: ["X", "X", "Y", 3, ""] },
      { id: "a", name: "Duplicate id", projects: ["Z"] },
      { id: "b", name: "", projects: ["Z"] },
      { id: "c", name: "Clients", projects: ["Y", "Arch"] },
      "junk",
      null,
    ],
    archived: ["Arch", "Arch", 9],
    stage: { X: 140, Y: "abc", Z: -3, W: 33.3 },
  });
  assert.deepEqual(s.groups, [
    { id: "a", name: "Apps", projects: ["X", "Y"] },
    { id: "c", name: "Clients", projects: [] }, // Y already placed, Arch archived
  ]);
  assert.deepEqual(s.archived, ["Arch"]);
  assert.deepEqual(s.stage, { X: 100, Z: 0, W: 33 });
  for (const raw of [null, "text", 42, [], { groups: "nope", archived: {}, stage: [] }]) {
    assert.deepEqual(normalizeState(raw), emptyState(), JSON.stringify(raw));
  }
});

function tempFile() {
  const dir = mkdtempSync(path.join(tmpdir(), "project-groups-test-"));
  return { dir, file: path.join(dir, "project-groups.json") };
}

test("file: missing file reads as empty, writes land and leave no temp files", async () => {
  const { dir, file } = tempFile();
  assert.deepEqual(await readProjectGroups(file), emptyState());
  ok(await updateProjectGroups({ action: "create", name: "Apps" }, file, () => "g1"));
  ok(await updateProjectGroups({ action: "assign", project: "CakeShop", group: "g1" }, file));
  ok(await updateProjectGroups({ action: "archive", project: "AtelierClient" }, file));
  ok(await updateProjectGroups({ action: "stage", project: "CakeShop", value: 65 }, file));
  const back = await readProjectGroups(file);
  assert.deepEqual(back.groups, [{ id: "g1", name: "Apps", projects: ["CakeShop"] }]);
  assert.deepEqual(back.stage, { CakeShop: 65 });
  assert.deepEqual(await readArchivedProjects(file), ["AtelierClient"]);
  assert.deepEqual(readdirSync(dir), ["project-groups.json"]);
});

test("file: a refused action does not touch the file", async () => {
  const { file } = tempFile();
  ok(await updateProjectGroups({ action: "create", name: "Apps" }, file, () => "g1"));
  const before = readFileSync(file, "utf8");
  const r = await updateProjectGroups({ action: "create", name: "apps" }, file);
  assert.equal(r.ok, false);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("file: malformed JSON reads as empty, and the bad file is kept aside on the next write", async () => {
  const { dir, file } = tempFile();
  writeFileSync(file, "{ this is not json", "utf8");
  assert.deepEqual(await readProjectGroups(file), emptyState());
  assert.deepEqual(await readArchivedProjects(file), []);
  ok(await updateProjectGroups({ action: "create", name: "Apps" }, file, () => "g1"));
  assert.equal((await readProjectGroups(file)).groups.length, 1);
  const kept = readdirSync(dir).filter((f) => f.includes(".bad-"));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(path.join(dir, kept[0]), "utf8"), "{ this is not json");
});

test("file: quick back-to-back changes are all kept", async () => {
  const { file } = tempFile();
  ok(await updateProjectGroups({ action: "create", name: "Apps" }, file, () => "g1"));
  const projects = Array.from({ length: 12 }, (_, i) => `P${i}`);
  const results = await Promise.all(
    projects.map((project) => updateProjectGroups({ action: "assign", project, group: "g1" }, file))
  );
  results.forEach(ok);
  assert.deepEqual([...(await readProjectGroups(file)).groups[0].projects].sort(), [...projects].sort());
  assert.ok(existsSync(file));
});

// ------------------------------------------------------------- sub-groups

/**
 * Business (g1: Website) holds Design (g2: AtelierClient) and Video (g3: Reels);
 * Income (g4: CakeShop) holds Apps (g5: podcastLaunch); Personal (g6) is empty.
 */
function nested() {
  n = 0;
  let s = emptyState();
  s = apply(s, { action: "create", name: "Business" }); // g1
  s = apply(s, { action: "create", name: "Design", parent: "g1" }); // g2
  s = apply(s, { action: "create", name: "Video", parent: "g1" }); // g3
  s = apply(s, { action: "create", name: "Income" }); // g4
  s = apply(s, { action: "create", name: "Apps", parent: "g4" }); // g5
  s = apply(s, { action: "create", name: "Personal" }); // g6
  s = apply(s, { action: "assign", project: "Website", group: "g1" });
  s = apply(s, { action: "assign", project: "AtelierClient", group: "g2" });
  s = apply(s, { action: "assign", project: "Reels", group: "g3" });
  s = apply(s, { action: "assign", project: "CakeShop", group: "g4" });
  s = apply(s, { action: "assign", project: "podcastLaunch", group: "g5" });
  return s;
}
const parentOf = (s, id) => s.groups.find((g) => g.id === id)?.parent ?? null;
const childNames = (s, id) => s.groups.filter((g) => g.parent === id).map((g) => g.name);
const topNames = (s) => s.groups.filter((g) => !g.parent).map((g) => g.name);

test("sub-groups: created under a top-level group; never under a sub-group", () => {
  const s = nested();
  assert.deepEqual(topNames(s), ["Business", "Income", "Personal"]);
  assert.deepEqual(childNames(s, "g1"), ["Design", "Video"]);
  assert.equal(parentOf(s, "g2"), "g1");
  assert.equal("parent" in s.groups[0], false, "top-level groups carry no parent key");
  const r = applyAction(s, { action: "create", name: "Deep", parent: "g2" }, () => "gz");
  assert.equal(r.ok, false, "third level refused");
  assert.match(r.error, /sub-group cannot hold/);
  assert.equal(applyAction(s, { action: "create", name: "X", parent: "nope" }).ok, false);
  // Empty parent means top level.
  assert.equal(parentOf(apply(s, { action: "create", name: "Loose", parent: "" }), "g7"), null);
});

test("sub-groups: duplicate names refused within one parent, fine under two parents", () => {
  const s = nested();
  assert.equal(applyAction(s, { action: "create", name: "video", parent: "g1" }).ok, false);
  const twin = apply(s, { action: "create", name: "Video", parent: "g4" });
  assert.deepEqual(childNames(twin, "g4"), ["Apps", "Video"]);
  // A sub-group may share a top-level group's name; top-level names stay unique.
  assert.equal(ok(applyAction(s, { action: "create", name: "Personal", parent: "g1" }, () => "gp")).ok, true);
  assert.equal(applyAction(s, { action: "create", name: "income" }).ok, false);
  // Rename follows the same rule.
  assert.equal(applyAction(s, { action: "rename", id: "g3", name: "DESIGN" }).ok, false);
  assert.equal(apply(s, { action: "rename", id: "g5", name: "Video" }).groups.find((g) => g.id === "g5").name, "Video");
});

test("sub-groups: reorder swaps only with siblings", () => {
  const s = nested();
  const down = apply(s, { action: "reorder", id: "g2", direction: "down" });
  assert.deepEqual(childNames(down, "g1"), ["Video", "Design"]);
  assert.deepEqual(childNames(apply(s, { action: "reorder", id: "g3", direction: "down" }), "g1"), ["Design", "Video"], "last stays last");
  // Top-level reorder skips over the sub-groups in between.
  const up = apply(s, { action: "reorder", id: "g4", direction: "up" });
  assert.deepEqual(topNames(up), ["Income", "Business", "Personal"]);
  assert.deepEqual(childNames(up, "g1"), ["Design", "Video"]);
  assert.deepEqual(childNames(up, "g4"), ["Apps"]);
});

test("sub-groups: projects move into a sub-group, out of it, and stay in one place", () => {
  const s = nested();
  const moved = apply(s, { action: "assign", project: "Website", group: "g3" });
  assert.deepEqual(members(moved, "g1"), []);
  assert.deepEqual(members(moved, "g3"), ["Reels", "Website"]);
  const back = apply(moved, { action: "assign", project: "Reels", group: "g1" });
  assert.deepEqual(members(back, "g1"), ["Reels"]);
  assert.deepEqual(members(back, "g3"), ["Website"]);
});

test("nest: move a sub-group to another parent, promote one, demote a plain group", () => {
  const s = nested();
  const moved = apply(s, { action: "nest", id: "g3", parent: "g4" });
  assert.deepEqual(childNames(moved, "g1"), ["Design"]);
  assert.deepEqual(childNames(moved, "g4"), ["Apps", "Video"], "lands last among new siblings");
  assert.deepEqual(members(moved, "g3"), ["Reels"], "its projects come along");

  const promoted = apply(s, { action: "nest", id: "g2", parent: null });
  assert.deepEqual(topNames(promoted), ["Business", "Design", "Income", "Personal"], "lands right after its old parent");
  assert.deepEqual(childNames(promoted, "g1"), ["Video"]);
  assert.equal("parent" in promoted.groups.find((g) => g.id === "g2"), false);

  const demoted = apply(s, { action: "nest", id: "g6", parent: "g1" });
  assert.deepEqual(childNames(demoted, "g1"), ["Design", "Video", "Personal"]);

  // Unchanged parent is a no-op, not an error.
  assert.deepEqual(apply(s, { action: "nest", id: "g2", parent: "g1" }), s);
});

test("nest: refuses a third level, a loop, and a name clash", () => {
  const s = nested();
  const r1 = applyAction(s, { action: "nest", id: "g4", parent: "g1" });
  assert.equal(r1.ok, false, "a group with sub-groups cannot become one");
  assert.match(r1.error, /has sub-groups of its own/);
  assert.equal(applyAction(s, { action: "nest", id: "g6", parent: "g2" }).ok, false, "not under a sub-group");
  assert.equal(applyAction(s, { action: "nest", id: "g6", parent: "g6" }).ok, false, "not under itself");
  assert.equal(applyAction(s, { action: "nest", id: "g6", parent: "nope" }).ok, false);
  assert.equal(applyAction(s, { action: "nest", id: "nope", parent: null }).ok, false);
  const clash = apply(s, { action: "create", name: "Video", parent: "g4" });
  assert.equal(applyAction(clash, { action: "nest", id: "g3", parent: "g4" }).ok, false, "Income already has a Video");
  const topClash = apply(s, { action: "create", name: "Video" });
  assert.equal(applyAction(topClash, { action: "nest", id: "g3", parent: null }).ok, false, "a top-level Video exists");
});

test("delete a sub-group: same four choices; move can target its parent, a sibling or another sub-group", () => {
  for (const to of ["g1", "g3", "g5", "g6"]) {
    const r = ok(applyAction(nested(), { action: "delete", id: "g2", outcome: { kind: "move", to } }));
    assert.ok(members(r.state, to).includes("AtelierClient"), to);
    assert.equal(r.state.groups.some((g) => g.id === "g2"), false);
  }
  const ug = ok(applyAction(nested(), { action: "delete", id: "g2", outcome: { kind: "ungroup" } }));
  assert.ok(ug.state.groups.every((g) => !g.projects.includes("AtelierClient")));
  assert.deepEqual(ok(applyAction(nested(), { action: "delete", id: "g2", outcome: { kind: "hide" } })).hide, ["AtelierClient"]);
  assert.deepEqual(ok(applyAction(nested(), { action: "delete", id: "g2", outcome: { kind: "archive" } })).state.archived, ["AtelierClient"]);
  assert.equal(applyAction(nested(), { action: "delete", id: "g2" }).ok, false, "still needs a choice");
  // The parent keeps its other sub-group and its own project.
  assert.deepEqual(childNames(ug.state, "g1"), ["Video"]);
  assert.deepEqual(members(ug.state, "g1"), ["Website"]);
});

test("delete a parent: refuses without a choice, even when no project is filed", () => {
  let s = emptyState();
  n = 0;
  s = apply(s, { action: "create", name: "Business" });
  s = apply(s, { action: "create", name: "Empty sub", parent: "g1" });
  for (const outcome of [undefined, {}, { kind: "burn" }]) {
    assert.equal(applyAction(s, { action: "delete", id: "g1", outcome }).ok, false, JSON.stringify(outcome));
  }
  assert.equal(applyAction(nested(), { action: "delete", id: "g1" }).ok, false);
});

test("delete a parent, outcome 1: everything moves into another top-level group", () => {
  const r = ok(applyAction(nested(), { action: "delete", id: "g1", outcome: { kind: "move", to: "g4" } }));
  assert.deepEqual(topNames(r.state), ["Income", "Personal"]);
  assert.deepEqual(childNames(r.state, "g4"), ["Apps", "Design", "Video"]);
  assert.deepEqual(members(r.state, "g4"), ["CakeShop", "Website"]);
  assert.deepEqual(members(r.state, "g2"), ["AtelierClient"]);
  assert.deepEqual(r.hide, []);
  // Not into a sub-group, not into itself or its own child.
  for (const to of ["g5", "g1", "g2", "gone"]) {
    assert.equal(applyAction(nested(), { action: "delete", id: "g1", outcome: { kind: "move", to } }).ok, false, to);
  }
  // A clash with the target's own sub-group refuses the whole delete.
  const clash = apply(nested(), { action: "create", name: "Video", parent: "g4" });
  const c = applyAction(clash, { action: "delete", id: "g1", outcome: { kind: "move", to: "g4" } });
  assert.equal(c.ok, false);
  assert.match(c.error, /rename one of them first/);
});

test("delete a parent, outcome 2: sub-groups become top-level where it was; loose projects ungrouped", () => {
  const r = ok(applyAction(nested(), { action: "delete", id: "g1", outcome: { kind: "ungroup" } }));
  assert.deepEqual(topNames(r.state), ["Design", "Video", "Income", "Personal"]);
  assert.equal(parentOf(r.state, "g2"), null);
  assert.deepEqual(members(r.state, "g2"), ["AtelierClient"]);
  assert.ok(r.state.groups.every((g) => !g.projects.includes("Website")));
  assert.deepEqual(r.hide, []);
  // A sub-group named like the departing parent is fine; like another top-level group is not.
  const same = apply(nested(), { action: "create", name: "Business", parent: "g1" });
  assert.equal(applyAction(same, { action: "delete", id: "g1", outcome: { kind: "ungroup" } }).ok, true);
  const clash = apply(nested(), { action: "create", name: "Income", parent: "g1" });
  assert.equal(applyAction(clash, { action: "delete", id: "g1", outcome: { kind: "ungroup" } }).ok, false);
});

test("delete a parent, outcome 3: every project inside is returned for hiding; sub-groups removed", () => {
  const r = ok(applyAction(nested(), { action: "delete", id: "g1", outcome: { kind: "hide" } }));
  assert.deepEqual(topNames(r.state), ["Income", "Personal"]);
  assert.equal(r.state.groups.some((g) => ["g2", "g3"].includes(g.id)), false);
  assert.deepEqual([...r.hide].sort(), ["AtelierClient", "Reels", "Website"]);
  assert.deepEqual(r.state.archived, []);
});

test("delete a parent, outcome 4: every project inside is archived; sub-groups removed", () => {
  const r = ok(applyAction(nested(), { action: "delete", id: "g1", outcome: { kind: "archive" } }));
  assert.deepEqual(r.state.groups.map((g) => g.id), ["g4", "g5", "g6"]);
  assert.deepEqual(r.state.archived, ["AtelierClient", "Reels", "Website"]);
  assert.deepEqual(r.hide, []);
});

test("old file: groups with no parent load unchanged", () => {
  const old = {
    groups: [
      { id: "g1", name: "Apps", projects: ["CakeShop"] },
      { id: "g2", name: "Clients", projects: [] },
    ],
    archived: [],
    stage: { CakeShop: 40 },
  };
  assert.deepEqual(normalizeState(old), old);
});

test("bad nested file is repaired on read: the offender becomes top-level", () => {
  const s = normalizeState({
    groups: [
      { id: "a", name: "Business", projects: ["W"] },
      { id: "b", name: "Design", parent: "a", projects: ["X"] }, // fine
      { id: "c", name: "Too deep", parent: "b", projects: ["Y"] }, // third level
      { id: "d", name: "Orphan", parent: "gone", projects: [] }, // missing parent
      { id: "e", name: "Loop 1", parent: "f", projects: ["Z"] }, // loop
      { id: "f", name: "Loop 2", parent: "e", projects: [] },
      { id: "g", name: "Self", parent: "g", projects: [] }, // points at itself
      { id: "h", name: "Junk parent", parent: 42, projects: [] },
    ],
  });
  assert.deepEqual(
    s.groups.map((g) => [g.id, g.parent ?? null]),
    [["a", null], ["b", "a"], ["c", null], ["d", null], ["e", null], ["f", null], ["g", null], ["h", null]]
  );
  assert.deepEqual(members(s, "c"), ["Y"], "projects survive the repair");
  assert.deepEqual(members(s, "e"), ["Z"]);
  // Normalizing the repaired state again changes nothing.
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(s))), s);
});

test("file: sub-groups survive a write and a reload", async () => {
  const { file } = tempFile();
  ok(await updateProjectGroups({ action: "create", name: "Business" }, file, () => "g1"));
  ok(await updateProjectGroups({ action: "create", name: "Video", parent: "g1" }, file, () => "g2"));
  ok(await updateProjectGroups({ action: "assign", project: "Reels", group: "g2" }, file));
  const back = await readProjectGroups(file);
  assert.deepEqual(back.groups, [
    { id: "g1", name: "Business", projects: [] },
    { id: "g2", name: "Video", projects: ["Reels"], parent: "g1" },
  ]);
  ok(await updateProjectGroups({ action: "nest", id: "g2", parent: null }, file));
  assert.equal("parent" in (await readProjectGroups(file)).groups[1], false);
});
