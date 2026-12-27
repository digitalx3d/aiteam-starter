// Turns an archived vault transcript (lib/vault.ts renderMessage format) into a
// list of chat items the archive view can render as a real conversation.
//
// Transcript shape, one entry per logged message:
//   ## <Speaker>  (<UTC ISO time>)
//   <blank>
//   <text block>                         prose, any markdown (may hold "##" headings)
//   > **[tool: `Name`]** <input summary>  a tool call
//   > *result:* <summary>                 or > *error:* <summary>
//
// The writer only ever logs two speakers: the owner (role user) and
// "Claude Von Braun" (role assistant). Much of what sits under the owner is
// plumbing, and worker reports sit under Claude, so this module re-labels them.
// Pure: no DOM, no fs, safe in the browser and under `node --test`.

import { teamSlug } from "./team-members";

export interface ToolStep {
  tool: string;
  input: string;
  result?: string;
  isError?: boolean;
}

export type ArchiveItem =
  | {
      kind: "message";
      id: string;
      /** Persona slug; "owner" for the owner. */
      who: string;
      at: number;
      text: string;
      /** Set when this is a worker report relayed into the chat. */
      report?: { project?: string; status?: string };
    }
  | {
      kind: "system";
      id: string;
      at: number;
      /** The teammate the notice is about, when it names one. */
      who?: string;
      /** One plain line for the collapsed row. */
      label: string;
      /** The raw text, shown when the row is expanded. */
      detail: string;
    }
  | {
      kind: "steps";
      id: string;
      who: string;
      at: number;
      /** Last step's time. */
      endAt: number;
      steps: ToolStep[];
    };

// A message header: "## Name  (2026-11-24T16:03:18.494Z)". Only a header with
// the trailing ISO timestamp counts, so "## Heading" inside a body never splits.
const HEADER_RE = /^## (.+?)\s+\((\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\)\s*$/;
const TOOL_RE = /^> \*\*\[tool: `([^`]*)`\]\*\*\s?(.*)$/;
const RESULT_RE = /^> \*(result|error):\*\s?(.*)$/;
const IMAGE_NOTE_RE = /^\[Image: (?:original|source)[^\]]*\]$/;

interface RawEntry {
  speaker: string;
  at: number;
  lines: string[];
}

type Segment = { kind: "text"; text: string } | { kind: "tool"; step: ToolStep };

function splitEntries(markdown: string): RawEntry[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const entries: RawEntry[] = [];
  let cur: RawEntry | null = null;
  for (const line of lines) {
    const m = HEADER_RE.exec(line);
    if (m) {
      const at = Date.parse(m[2]);
      cur = { speaker: m[1].trim(), at: Number.isNaN(at) ? 0 : at, lines: [] };
      entries.push(cur);
      continue;
    }
    // Everything before the first header (frontmatter, title, preamble) is skipped.
    if (cur) cur.lines.push(line);
  }
  return entries;
}

function segmentBody(lines: string[]): Segment[] {
  const segs: Segment[] = [];
  let text: string[] = [];
  const flush = () => {
    const t = text.join("\n").trim();
    if (t) segs.push({ kind: "text", text: t });
    text = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const tm = TOOL_RE.exec(lines[i]);
    if (!tm) {
      text.push(lines[i]);
      continue;
    }
    flush();
    const step: ToolStep = { tool: tm[1], input: tm[2] };
    const rm = i + 1 < lines.length ? RESULT_RE.exec(lines[i + 1]) : null;
    if (rm) {
      step.result = rm[2];
      if (rm[1] === "error") step.isError = true;
      i++;
    }
    segs.push({ kind: "tool", step });
  }
  flush();
  return segs;
}

function firstLine(s: string): string {
  return s.split("\n", 1)[0].trim();
}

function clip(s: string, max = 140): string {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 3) + "..." : one;
}

function tagText(s: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(s);
  return m ? m[1].trim() : null;
}

/** For text logged under the owner: a system notice ({label}), the owner's
 *  text with Read-tool image notes removed ({strippedText}), or null when it is
 *  plainly the owner talking. Exported for tests. */
export function classifyOwnerText(
  text: string
): { label: string; who?: string } | { strippedText: string } | null {
  const t = text.trimStart();
  if (t.startsWith("<task-notification>")) {
    const summary = tagText(t, "summary");
    const status = tagText(t, "status");
    return {
      label: summary
        ? `Background task: ${clip(summary, 120)}`
        : `Background task ${status ?? "update"}`,
    };
  }
  if (t.startsWith("[Auto-notify]")) {
    const line = firstLine(t).replace(/^\[Auto-notify\]\s*/, "");
    const name = /^([A-Za-z][A-Za-z-]*)/.exec(line)?.[1] ?? "";
    const who = teamSlug(name) ?? undefined;
    return { label: `Notice: ${clip(line, 120)}`, who };
  }
  if (t.startsWith("Base directory for this skill:")) {
    const dir = firstLine(t).replace(/^Base directory for this skill:\s*/, "");
    const name = dir.split(/[\\/]/).filter(Boolean).pop() ?? "skill";
    return { label: `Skill loaded: ${name}` };
  }
  if (t.startsWith("<command-name>") || t.startsWith("<command-message>")) {
    const cmd = tagText(t, "command-name") ?? tagText(t, "command-message") ?? "";
    const args = tagText(t, "command-args");
    return { label: `Command: ${clip(cmd + (args ? ` ${args}` : ""), 100)}` };
  }
  if (t.startsWith("<local-command-stdout>")) {
    return { label: `Command output: ${clip(tagText(t, "local-command-stdout") ?? "", 100)}` };
  }
  if (t.startsWith("<local-command-caveat>")) {
    return { label: "Command note" };
  }
  if (t.startsWith("[Request interrupted")) {
    return { label: "Request interrupted" };
  }
  if (t.startsWith("[Your previous response")) {
    return { label: "Nudge: the previous reply had no visible text" };
  }
  // Image notes: the Read tool's "[Image: original WxH ...]" lines. Drop them;
  // if nothing else is left, the whole entry was a note.
  const lines = t.split("\n");
  if (lines.some((l) => IMAGE_NOTE_RE.test(l.trim()))) {
    const rest = lines
      .filter((l) => !IMAGE_NOTE_RE.test(l.trim()))
      .join("\n")
      .trim();
    if (!rest) return { label: "Image shown to the assistant" };
    return { strippedText: rest };
  }
  return null;
}

/** First line of a relayed worker report ("[Worker report] devin, middle dot,
 *  BakerySite, a dash, finished") to who, project and status. Only ASCII
 *  letters are trusted, so mojibake'd separators do not matter. Exported for tests. */
export function parseWorkerReportLine(
  line: string
): { who: string; project?: string; status?: string } | null {
  const m = /^\[Worker report\]\s+([A-Za-z][A-Za-z-]*)(.*)$/.exec(line.trim());
  if (!m) return null;
  const who = teamSlug(m[1]) ?? m[1].toLowerCase();
  const words = m[2]
    .replace(/[^A-Za-z0-9_.-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w));
  // "devin . BakerySite . finished" leaves [BakerySite, finished]; the old
  // format "devin . finished" leaves [finished].
  const status = words.length > 0 ? words[words.length - 1].toLowerCase() : undefined;
  const project = words.length > 1 ? words[0] : undefined;
  return { who, project, status };
}

/** Short bracketed housekeeping notes the assistant logs. */
const ASSISTANT_NOTE_RE = /^\[(?:No response|End of session|Goal )[^\]]*\]$|^No response requested\.?$/;

export function parseArchive(markdown: string): ArchiveItem[] {
  const out: ArchiveItem[] = [];
  let n = 0;
  const nextId = () => `a${n++}`;

  const pushStep = (who: string, at: number, step: ToolStep) => {
    const last = out[out.length - 1];
    if (last && last.kind === "steps" && last.who === who) {
      last.steps.push(step);
      last.endAt = at;
      return;
    }
    out.push({ kind: "steps", id: nextId(), who, at, endAt: at, steps: [step] });
  };

  for (const entry of splitEntries(markdown)) {
    const speakerSlug = teamSlug(entry.speaker) ?? "owner";
    for (const seg of segmentBody(entry.lines)) {
      if (seg.kind === "tool") {
        pushStep(speakerSlug, entry.at, seg.step);
        continue;
      }
      const text = seg.text;
      if (speakerSlug === "owner") {
        const c = classifyOwnerText(text);
        if (c && "label" in c) {
          out.push({ kind: "system", id: nextId(), at: entry.at, who: c.who, label: c.label, detail: text });
          continue;
        }
        const body = c && "strippedText" in c ? c.strippedText : text;
        out.push({ kind: "message", id: nextId(), who: "owner", at: entry.at, text: body });
        continue;
      }
      const head = firstLine(text);
      const report = head.startsWith("[Worker report]") ? parseWorkerReportLine(head) : null;
      if (report) {
        const nl = text.indexOf("\n");
        const rest = nl >= 0 ? text.slice(nl + 1).trim() : "";
        out.push({
          kind: "message",
          id: nextId(),
          who: report.who,
          at: entry.at,
          text: rest,
          report: { project: report.project, status: report.status },
        });
        continue;
      }
      if (ASSISTANT_NOTE_RE.test(text.trim())) {
        out.push({
          kind: "system",
          id: nextId(),
          at: entry.at,
          who: speakerSlug,
          label: text.trim().replace(/^\[|\]$/g, ""),
          detail: text,
        });
        continue;
      }
      out.push({ kind: "message", id: nextId(), who: speakerSlug, at: entry.at, text });
    }
  }
  return out;
}

/** Keep only what the owner actually said (the "Only <owner>'s messages" view). */
export function ownerOnly(items: ArchiveItem[]): ArchiveItem[] {
  return items.filter((i) => i.kind === "message" && i.who === "owner");
}

// ---------------- Local time helpers ----------------
// Times show in the viewer's own time zone. The tests pass a fixed zone so they
// read the same on every machine.

type Fmts = { dayKey: Intl.DateTimeFormat; stamp: Intl.DateTimeFormat; day: Intl.DateTimeFormat };
const fmtCache = new Map<string, Fmts>();

function fmts(timeZone?: string): Fmts {
  const key = timeZone ?? "";
  let f = fmtCache.get(key);
  if (!f) {
    f = {
      dayKey: new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
      stamp: new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
      day: new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "short", day: "numeric", year: "numeric" }),
    };
    fmtCache.set(key, f);
  }
  return f;
}

// Newer ICU puts a narrow no-break space before AM/PM; normalise to a plain space.
const tidy = (s: string) => s.replace(/\s/g, " ");

/** "2026-11-24" in local time; a change marks a date divider. */
export function localDayKey(ts: number, timeZone?: string): string {
  return fmts(timeZone).dayKey.format(ts);
}

/** "Nov 24, 9:03 AM" in local time. */
export function formatLocalStamp(ts: number, timeZone?: string): string {
  return tidy(fmts(timeZone).stamp.format(ts));
}

/** "Monday, Nov 24, 2026" in local time, for date dividers. */
export function formatLocalDay(ts: number, timeZone?: string): string {
  return tidy(fmts(timeZone).day.format(ts));
}
