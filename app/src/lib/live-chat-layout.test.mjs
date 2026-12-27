// Tests for the live chat's grouping and date dividers. Run from the app folder:
//   node --test src/lib/live-chat-layout.test.mjs
// Day breaks follow the viewer's own time zone, so pin one for the test (set
// before anything formats a date). Denver is UTC-7 in November.
process.env.TZ = "America/Denver";
import { register } from "node:module";
register(new URL("./test-support/ts-resolve.mjs", import.meta.url));

const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { layoutLiveChat, isMessageShown, workerReportOf, speakerOf } = await import(
  "./live-chat-layout.ts"
);

// 2026-11-24 09:00 in Denver.
const T0 = Date.parse("2026-11-24T16:00:00Z");
const MIN = 60_000;

let n = 0;
const text = (role, t, at, extra = {}) => ({
  id: `m${n++}`,
  role,
  blocks: [{ kind: "text", text: t }],
  createdAt: at,
  ...extra,
});
const toolOnly = (at, extra = {}) => ({
  id: `m${n++}`,
  role: "assistant",
  blocks: [{ kind: "tool_use", id: "t", name: "Read", input: {} }],
  createdAt: at,
  ...extra,
});
const rows = (msgs) => msgs.map((m) => layoutLiveChat(msgs).get(m.id));

test("same speaker within ten minutes groups; a new speaker breaks the group", () => {
  const msgs = [
    text("user", "hi", T0),
    text("user", "and another thing", T0 + 2 * MIN),
    text("assistant", "on it", T0 + 3 * MIN, { personaName: "claude" }),
    text("assistant", "done", T0 + 5 * MIN, { personaName: "claude" }),
    text("user", "thanks", T0 + 6 * MIN),
  ];
  assert.deepEqual(
    rows(msgs).map((r) => r.continued),
    [false, true, false, true, false]
  );
});

test("ten minutes or more apart starts a new group", () => {
  const msgs = [text("user", "a", T0), text("user", "b", T0 + 10 * MIN), text("user", "c", T0 + 19 * MIN)];
  assert.deepEqual(rows(msgs).map((r) => r.continued), [false, false, true]);
});

test("tool-only turns and [Auto-notify] pokes neither break nor start a group", () => {
  const msgs = [
    text("assistant", "first", T0, { personaName: "claude" }),
    toolOnly(T0 + MIN, { personaName: "claude" }),
    text("user", "[Auto-notify] devin finished", T0 + 2 * MIN),
    text("assistant", "second", T0 + 3 * MIN, { personaName: "claude" }),
  ];
  const layout = layoutLiveChat(msgs);
  assert.equal(layout.has(msgs[1].id), false);
  assert.equal(layout.has(msgs[2].id), false);
  assert.equal(layout.get(msgs[3].id).continued, true);
});

test("a pending turn with no text yet is hidden; an approval-only turn shows", () => {
  const pending = { id: "p", role: "assistant", blocks: [], pending: true, createdAt: T0 };
  assert.equal(isMessageShown(pending), false);
  const approval = {
    id: "a",
    role: "assistant",
    blocks: [{ kind: "tool_use", id: "t", name: "Bash", input: {}, needsApproval: true }],
    createdAt: T0,
  };
  assert.equal(isMessageShown(approval), true);
});

test("a system notice breaks the group and never continues", () => {
  const msgs = [
    text("assistant", "a", T0, { personaName: "claude" }),
    text("system", "Our conversation is getting large", T0 + MIN),
    text("assistant", "b", T0 + 2 * MIN, { personaName: "claude" }),
  ];
  assert.deepEqual(rows(msgs).map((r) => r.continued), [false, false, false]);
});

test("a worker report never continues a group but can start one", () => {
  const msgs = [
    text("assistant", "[Worker report] devin · aiTeam · finished\nbody one", T0, { personaName: "devin" }),
    text("assistant", "[Worker report] devin · aiTeam · finished\nbody two", T0 + MIN, { personaName: "devin" }),
    text("assistant", "a follow-up", T0 + 2 * MIN, { personaName: "devin" }),
  ];
  assert.deepEqual(rows(msgs).map((r) => r.continued), [false, false, true]);
  assert.deepEqual(workerReportOf(msgs[0]), { project: "aiTeam", status: "finished", body: "body one" });
});

test("dispatch bubbles count as reports and take their status from the id", () => {
  const m = text("assistant", "\u{1F4E8} report text", T0, { id: "dispatch-abc123-done", personaName: "casey" });
  assert.deepEqual(workerReportOf(m), { status: "done", body: "\u{1F4E8} report text" });
  assert.equal(speakerOf(m), "casey");
});

test("date dividers fall on local days and reset grouping", () => {
  const late = Date.parse("2026-11-25T06:55:00Z"); // Nov 24, 11:55 PM in Denver
  const msgs = [
    text("user", "a", late),
    text("user", "b", late + 3 * MIN), // Nov 24 still (11:58 PM)
    text("user", "c", late + 6 * MIN), // Nov 25, 12:01 AM
  ];
  assert.deepEqual(
    rows(msgs).map((r) => [r.dayStart, r.continued]),
    [
      [true, false],
      [false, true],
      [true, false],
    ]
  );
});

test("a message with no time borrows the one before it", () => {
  const msgs = [text("user", "a", T0), text("user", "b", undefined)];
  const r = rows(msgs);
  assert.equal(r[1].at, T0);
  assert.equal(r[1].continued, true);
});

test("appending a message never changes an earlier row", () => {
  const base = [
    text("user", "a", T0),
    text("assistant", "b", T0 + MIN, { personaName: "claude" }),
  ];
  const before = rows(base);
  const after = rows([...base, text("assistant", "c", T0 + 2 * MIN, { personaName: "claude" })]);
  assert.deepEqual(after.slice(0, 2), before);
});
