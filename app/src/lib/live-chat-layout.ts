// Grouping for the live chat, the same rule as the archived-conversation view:
// back-to-back messages from one speaker within ten minutes sit under one name
// and avatar, and a local-time date divider marks each new day. Worked out only
// from messages that actually render, so tool-only turns and [Auto-notify]
// pokes neither break a group nor start one.
// Pure: no DOM, safe under `node --test`.

import { parseWorkerReportLine, localDayKey } from "./archive-parse";
import { teamSlug } from "./team-members";
import type { ChatMessage } from "./types";

export const GROUP_WINDOW_MS = 10 * 60_000;

/** All of a message's prose, joined the way the bubble shows it. */
export function messageText(m: ChatMessage): string {
  return m.blocks
    .map((b) => (b.kind === "text" ? b.text : ""))
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

export function hasApprovalBlocks(m: ChatMessage): boolean {
  return m.blocks.some((b) => b.kind === "tool_use" && b.needsApproval === true);
}

/** Whether the message renders anything in the main chat. */
export function isMessageShown(m: ChatMessage): boolean {
  const text = messageText(m);
  if (m.role === "system") return text.length > 0;
  // Tool-only turns live in the Activity panel; a pending turn with no text yet
  // stays hidden so the bubble doesn't flicker on and off between tool calls.
  if (!text && !hasApprovalBlocks(m)) return false;
  // The internal poke vb-notifier sends CVB is plumbing, not the owner talking.
  if (m.role === "user" && text.startsWith("[Auto-notify]")) return false;
  return true;
}

/** "owner" for the owner, "system" for notices, else the teammate's slug. */
export function speakerOf(m: ChatMessage): string {
  if (m.role === "system") return "system";
  if (m.role === "user") return "owner";
  const name = m.personaName ?? "claude";
  return teamSlug(name) ?? name.toLowerCase();
}

export interface LiveWorkerReport {
  project?: string;
  status?: string;
  /** The text to show, with the "[Worker report] ..." marker line removed. */
  body: string;
}

const DISPATCH_STATUSES = new Set(["done", "failed", "cancelled"]);

/** A worker's report relayed into the chat, or null. Two shapes reach the live
 *  chat: the "[Worker report] devin . project . finished" entry from the session
 *  log, and the "dispatch-<ticket>-<status>" bubble the dispatch stream injects. */
export function workerReportOf(m: ChatMessage, text: string = messageText(m)): LiveWorkerReport | null {
  if (m.role !== "assistant") return null;
  if (text.startsWith("[Worker report]")) {
    const nl = text.indexOf("\n");
    const head = nl >= 0 ? text.slice(0, nl) : text;
    const parsed = parseWorkerReportLine(head);
    if (parsed) {
      return {
        project: parsed.project,
        status: parsed.status,
        body: nl >= 0 ? text.slice(nl + 1).trim() : "",
      };
    }
  }
  if (m.id.startsWith("dispatch-")) {
    const status = m.id.slice(m.id.lastIndexOf("-") + 1);
    return { status: DISPATCH_STATUSES.has(status) ? status : undefined, body: text };
  }
  return null;
}

export interface LiveRowLayout {
  /** Sits under the previous message's name and avatar. */
  continued: boolean;
  /** Draw a date divider above this message (first shown message of a local day). */
  dayStart: boolean;
  /** The time the row stands for; a message with no stamp borrows the one before it. */
  at?: number;
}

/**
 * Layout for each shown message, keyed by id. Hidden messages get no entry.
 * Each row depends only on the rows before it, so appending or streaming into
 * the last message never changes an earlier row's layout (no reflow above).
 */
export function layoutLiveChat(messages: ChatMessage[]): Map<string, LiveRowLayout> {
  const out = new Map<string, LiveRowLayout>();
  let day = "";
  let lastAt: number | undefined;
  let prev: { who: string; at?: number } | null = null;
  for (const m of messages) {
    if (!isMessageShown(m)) continue;
    const at = m.createdAt ?? lastAt;
    lastAt = at;
    let dayStart = false;
    if (at !== undefined) {
      const key = localDayKey(at);
      if (key !== day) {
        dayStart = true;
        day = key;
        prev = null;
      }
    }
    const who = speakerOf(m);
    if (who === "system") {
      out.set(m.id, { continued: false, dayStart, at });
      prev = null;
      continue;
    }
    const continued =
      prev !== null &&
      prev.who === who &&
      workerReportOf(m) === null &&
      at !== undefined &&
      prev.at !== undefined &&
      at - prev.at < GROUP_WINDOW_MS;
    out.set(m.id, { continued, dayStart, at });
    prev = { who, at };
  }
  return out;
}
