// Tests for the archived-conversation parser. Run from the app folder:
//   node --test src/lib/archive-parse.test.mjs
// The fixture is a made-up transcript in the real format, including the
// owner-labelled system entries and a body full of "##" headings.
import { register } from "node:module";
register(new URL("./test-support/ts-resolve.mjs", import.meta.url));

const { test } = await import("node:test");
const assert = (await import("node:assert/strict")).default;
const { readFileSync } = await import("node:fs");
const {
  parseArchive,
  ownerOnly,
  classifyOwnerText,
  parseWorkerReportLine,
  localDayKey,
  formatLocalStamp,
  formatLocalDay,
} = await import("./archive-parse.ts");

const FIXTURE = readFileSync(new URL("./archive-parse.fixture.md", import.meta.url), "utf8");
const EM = String.fromCharCode(0x2014);
const DOT = String.fromCharCode(0xb7);

const items = parseArchive(FIXTURE);
const kinds = items.map((i) => `${i.kind}:${i.who ?? "-"}`);

test("frontmatter, title and preamble never become messages", () => {
  assert.ok(!items.some((i) => i.kind === "message" && /Archived by/.test(i.text)));
  assert.equal(items[0].kind, "message");
  assert.equal(items[0].who, "owner");
  assert.match(items[0].text, /weekly menu/);
});

test("consecutive tool-only entries fold into one steps item", () => {
  const steps = items[1];
  assert.equal(steps.kind, "steps");
  assert.equal(steps.who, "claude");
  assert.equal(steps.steps.length, 3);
  assert.equal(steps.steps[0].tool, "Bash");
  assert.match(steps.steps[0].result, /^total 28/);
  assert.equal(steps.steps[2].isError, true);
  assert.equal(steps.at, Date.parse("2026-11-24T16:03:29.990Z"));
  assert.equal(steps.endAt, Date.parse("2026-11-24T16:03:49.515Z"));
});

test("## headings inside a body do not split the message", () => {
  const prose = items[2];
  assert.equal(prose.kind, "message");
  assert.equal(prose.who, "claude");
  assert.match(prose.text, /## What I found/);
  assert.match(prose.text, /## Questions/);
  assert.match(prose.text, /2\. Is PDF scanning/);
  // A plain blockquote stays in the prose; only "> **[tool:" lines are steps.
  assert.match(prose.text, /> A quoted line from the brief/);
});

test("an entry with a tool call then prose yields steps then a message, in order", () => {
  assert.equal(items[3].kind, "steps");
  assert.equal(items[3].steps[0].tool, "Write");
  assert.equal(items[4].kind, "message");
  assert.equal(items[4].text, "Context file written.");
});

test("owner-labelled system entries become system rows, not the owner", () => {
  const sys = items.filter((i) => i.kind === "system");
  const labels = sys.map((s) => s.label);
  assert.ok(labels.some((l) => l.startsWith("Background task: Background command")), labels.join(" | "));
  assert.ok(labels.includes("Skill loaded: google-workspace"));
  assert.ok(labels.includes("Image shown to the assistant"));
  assert.ok(labels.includes("Command: /model opus"));
  const notice = sys.find((s) => s.label.startsWith("Notice:"));
  assert.ok(notice);
  assert.equal(notice.who, "devin");
  assert.match(notice.label, /Devin \(BakerySite\) finished/);
  // The skill text with its own "##" headings stays one row, raw text kept for expand.
  const skill = sys.find((s) => s.label.startsWith("Skill loaded"));
  assert.match(skill.detail, /## 1\. Check the connectors/);
});

test("assistant housekeeping notes are system rows", () => {
  const note = items.find((i) => i.kind === "system" && i.label === "No response requested.");
  assert.ok(note);
  assert.equal(note.who, "claude");
});

test("real owner messages survive, including ones with an attached image", () => {
  const mine = ownerOnly(items);
  assert.equal(mine.length, 3, kinds.join(", "));
  assert.match(mine[1].text, /croissant/);
  assert.match(mine[1].text, /!\[image\.png\]/);
  assert.equal(mine[2].text, "yes, dispatch to Devin.");
});

test("a worker report is attributed to the worker, with project and status", () => {
  const md = [
    "## Claude Von Braun  (2026-10-30T17:49:40.992Z)",
    "",
    `[Worker report] devin ${DOT} BakerySite ${EM} finished`,
    "",
    "- The menu page is live on the preview link.",
    "",
    "Full write-up: C:/Projects/BakerySite/docs/menu-page.md",
    "",
  ].join("\n");
  const [r] = parseArchive(md);
  assert.equal(r.kind, "message");
  assert.equal(r.who, "devin");
  assert.deepEqual(r.report, { project: "BakerySite", status: "finished" });
  assert.match(r.text, /^- The menu page/);
  assert.ok(!r.text.includes("[Worker report]"));
});

test("worker report line: old format, mojibake and unknown names", () => {
  assert.deepEqual(parseWorkerReportLine(`[Worker report] casey ${EM} finished`), {
    who: "casey",
    project: undefined,
    status: "finished",
  });
  // The UTF-8 bytes of the separators misread as Windows-1252.
  const mojibake = `[Worker report] maya \u00c2\u00b7 BakerySite \u00e2\u20ac\u201d blocked`;
  assert.deepEqual(parseWorkerReportLine(mojibake), { who: "maya", project: "BakerySite", status: "blocked" });
  assert.equal(parseWorkerReportLine(`[Worker report] someone-new ${DOT} aiTeam ${EM} finished`).who, "someone-new");
  assert.equal(parseWorkerReportLine("not a report"), null);
});

test("classifyOwnerText leaves ordinary messages alone", () => {
  assert.equal(classifyOwnerText("yes, grill me."), null);
  assert.equal(classifyOwnerText("[Image #1] look at the header"), null);
  assert.deepEqual(
    classifyOwnerText("what about this?\n[Image: source: C:\\Projects\\x.png]"),
    { strippedText: "what about this?" }
  );
  assert.equal(classifyOwnerText("[Request interrupted by user]").label, "Request interrupted");
});

test("a header-looking line without the timestamp is body text", () => {
  const md = "## Sam Rivera  (2026-11-24T16:00:00.000Z)\n\n## Sam Rivera\n\nstill me\n";
  const out = parseArchive(md);
  assert.equal(out.length, 1);
  assert.match(out[0].text, /## Sam Rivera\n\nstill me/);
});

test("empty input and CRLF line endings", () => {
  assert.deepEqual(parseArchive(""), []);
  // The checkout may already be CRLF (core.autocrlf), so normalise first.
  const crlf = FIXTURE.replace(/\r?\n/g, "\r\n");
  assert.deepEqual(
    parseArchive(crlf).map((i) => i.kind),
    items.map((i) => i.kind)
  );
});

test("times render in the given time zone (the viewer's own when none is given)", () => {
  // A fixed zone keeps the test the same on every machine. Denver is UTC-7 in
  // November and UTC-6 in July.
  const TZ = "America/Denver";
  const t = Date.parse("2026-11-24T16:03:18.494Z");
  assert.equal(formatLocalStamp(t, TZ), "Nov 24, 9:03 AM");
  assert.equal(formatLocalDay(t, TZ), "Tuesday, Nov 24, 2026");
  // 06:30 UTC on the 25th is still the evening of the 24th there.
  assert.equal(localDayKey(Date.parse("2026-11-25T06:30:00Z"), TZ), "2026-11-24");
  assert.equal(localDayKey(Date.parse("2026-11-25T07:30:00Z"), TZ), "2026-11-25");
  assert.equal(formatLocalStamp(Date.parse("2026-07-01T19:00:00Z"), TZ), "Jul 1, 1:00 PM");
  // With no zone it uses this machine's, whatever that is.
  assert.match(localDayKey(t), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(formatLocalStamp(t), /^[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M$/);
});
