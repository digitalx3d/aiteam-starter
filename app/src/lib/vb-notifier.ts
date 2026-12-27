import { EventEmitter } from "node:events";
import path from "node:path";
import { getConfig, getOwnerName } from "./config";
import { spawnClaude } from "./claude-spawn";
import { buildCvbHookSettings, buildNoticeTurnHookSettings } from "./cvb-hooks";
import { TICK_BLOCKED_TOOLS } from "./notify-tools";
import { readChatState } from "./chat-state";
import { resolveProjectCwd } from "./projects";
import { sessionLogPath } from "./session-log";
import { markLogLive } from "./session-log-lock";
import { subscribe as subscribeDispatch, type DispatchTicket } from "./dispatch-store";
import { attachSavedNotices, settleSavedNotices } from "./action-notify-turn";

// VB Notifier — server-side subscriber to dispatch completions that auto-pokes
// Von Braun's dashboard session with an [Auto-notify] message so VB stays
// aware between the owner's manual turns. Uses Haiku for the auto-ack to keep
// running cost low; VB's persona limits him to a one-line acknowledgment
// unless action is genuinely needed. Action Item ticks (lib/action-notify.ts)
// go through the same turn, with a tighter guard.

const NOTIFY_MODEL = "haiku";

export interface VbReplyEvent {
  scope: string;
  ticketId: string;
  text: string;
  /** epoch ms when VB finished replying. */
  ts: number;
}

/**
 * On globalThis, not in module scope: the notifier is used from more than one
 * route (and from startup, for Action Items), Next can load a server module once
 * per route bundle, and two copies would mean a reply emitted where no chat is
 * listening, or two notifies per report (see lib/session-log-lock.ts for the
 * same reasoning).
 */
interface NotifierState {
  replyEmitter: EventEmitter;
  // Serialize auto-notifies per scope so two concurrent dispatches don't try to
  // resume the same VB session at the same time (which would race on the .jsonl).
  queueByScope: Map<string, Promise<void>>;
  subscribed: boolean;
}

const STATE_KEY = Symbol.for("aiteam.vb-notifier");

function notifierState(): NotifierState {
  const g = globalThis as unknown as Record<symbol, NotifierState | undefined>;
  let s = g[STATE_KEY];
  if (!s) {
    s = { replyEmitter: new EventEmitter(), queueByScope: new Map(), subscribed: false };
    g[STATE_KEY] = s;
  }
  return s;
}

/** Subscribe to VB auto-reply events. Returns an unsubscribe function. */
export function subscribeVbReply(
  handler: (evt: VbReplyEvent) => void
): () => void {
  const { replyEmitter } = notifierState();
  replyEmitter.on("reply", handler);
  return () => replyEmitter.off("reply", handler);
}

/** Idempotent. Subscribes the notifier to the dispatch store on first call. */
export function ensureVbNotifier(): void {
  const s = notifierState();
  if (s.subscribed) return;
  s.subscribed = true;
  subscribeDispatch(handleDispatchEvent);
}

function handleDispatchEvent(ticket: DispatchTicket): void {
  if (
    ticket.status !== "done" &&
    ticket.status !== "failed" &&
    ticket.status !== "cancelled"
  ) {
    return;
  }
  const scope = ticket.project ? `project:${ticket.project}` : "default";
  void enqueueNotify(scope, () => sendAutoNotify(ticket, scope)).catch((err) => {
    console.error("[vb-notifier] sendAutoNotify failed:", err);
  });
}

async function sendAutoNotify(
  ticket: DispatchTicket,
  scope: string
): Promise<void> {
  // Only auto-poke a session that the owner has already started. If there's no
  // active VB session for this scope yet, skip — there's nothing to inject
  // into and we shouldn't auto-create a session.
  const slug = ticket.project ?? null;
  const state = await readChatState(slug);
  if (!state || !state.started) return;

  const cwd = notifyCwd(slug);
  await runNotifyTurn({
    scope,
    cwd,
    sessionId: state.sessionId,
    message: buildAutoNotifyMessage(ticket),
    replyId: ticket.id,
    model: NOTIFY_MODEL,
    // A report ack runs with CVB's usual tools, so saved Action Item notes do
    // not ride along with it; they wait for the owner's own next turn.
    dispatchBlocked: false,
    settings: buildCvbHookSettings(),
  });
}

/**
 * Where a chat's turns run. Default scope's cwd must match the chat route's
 * default, app/, not the project root, so the auto-notify resumes the same
 * .jsonl that CVB writes to via /api/chat.
 */
export function notifyCwd(slug: string | null): string {
  const aiteamDir = getConfig().aiteamDir;
  return slug ? resolveProjectCwd(slug) ?? aiteamDir : path.join(aiteamDir, "app");
}

/**
 * Model, tools and guard for the turn that tells CVB an Action Item was ticked,
 * the same in every project and The Bridge. The note in it is text anyone on
 * this machine could have written, and nobody is watching the turn, so it gets
 * nothing it could act with: no shell, no file change, no dispatch path. The
 * fail-closed notice guard refuses every tool but reads inside .aiteam/, the
 * action tools are out of the turn's context, and the "default" permission
 * mode approves nothing on its own. A one-line acknowledgment needs none of it.
 */
export function tickNotifyOptions(
  cwd: string
): Pick<NotifyTurnOptions, "model" | "settings" | "disallowedTools" | "dispatchBlocked" | "permissionMode"> {
  return {
    model: NOTIFY_MODEL,
    dispatchBlocked: true,
    permissionMode: "default",
    settings: buildNoticeTurnHookSettings({ cwd }),
    disallowedTools: [...TICK_BLOCKED_TOOLS],
  };
}

/** Run `fn` after every notify already queued for this chat, one at a time. */
export function enqueueNotify(scope: string, fn: () => Promise<void>): Promise<void> {
  const { queueByScope } = notifierState();
  const prev = queueByScope.get(scope) ?? Promise.resolve();
  const next = prev.then(fn);
  queueByScope.set(scope, next.catch(() => {}));
  return next;
}

export interface NotifyTurnOptions {
  scope: string;
  cwd: string;
  /** The chat's running session; a notify turn always resumes it. */
  sessionId: string;
  message: string;
  /** Carried on the reply event; the chat uses it to key the reply bubble. */
  replyId: string;
  model: string;
  settings: Record<string, unknown>;
  disallowedTools?: string[];
  /** True only when the hooks refuse every dispatch in code (the notice guard).
   *  Decides whether saved Action Item messages may ride along: a turn that
   *  could start work never gets them. */
  dispatchBlocked: boolean;
  /** Default acceptEdits. A tick turn runs "default": nothing approved by the mode. */
  permissionMode?: "acceptEdits" | "default";
  /** The caller already marked the log live (claimLogExclusive) and hands that
   *  mark over; released when the turn ends, as if this function had taken it. */
  releaseLive?: () => void;
}

/**
 * One [Auto-notify] turn in a CVB chat: the shared path for dispatch reports and
 * Action Item ticks. Resumes VB's session (no append-system-prompt; resume
 * inherits), registers the turn as live (so a move, delete or report post to
 * the chat waits instead of rewriting the log underneath it), carries any saved
 * Action Item messages for the chat along with it when the turn can't act on
 * them (see dispatchBlocked), and emits the reply event.
 */
export async function runNotifyTurn(
  o: NotifyTurnOptions
): Promise<{ code: number | null; reply: string | null }> {
  const notice = await attachSavedNotices(o.scope, o.settings, { dispatchBlocked: o.dispatchBlocked });

  const releaseLive = o.releaseLive ?? (await markLogLive(sessionLogPath(o.cwd, o.sessionId)));
  let spawned: ReturnType<typeof spawnClaude>;
  try {
    spawned = spawnClaude({
      cwd: o.cwd,
      sessionId: o.sessionId,
      resume: true,
      message: o.message,
      model: o.model,
      permissionMode: o.permissionMode ?? "acceptEdits",
      // Still carries the guard + clock hooks: this is CVB acting, so the same
      // deliverable/governance write-block applies during an auto-notify.
      settings: o.settings,
      ...(o.disallowedTools ? { disallowedTools: o.disallowedTools } : {}),
    });
  } catch (err) {
    releaseLive();
    await settleSavedNotices(notice);
    throw err;
  }
  const { child, exitPromise } = spawned;

  let buffer = "";
  let lastAssistantText: string | null = null;
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const text = extractAssistantText(line);
      if (text) lastAssistantText = text;
    }
  });

  let code: number | null;
  try {
    ({ code } = await exitPromise);
  } finally {
    releaseLive();
    await settleSavedNotices(notice);
  }
  if (buffer.trim()) {
    const text = extractAssistantText(buffer.trim());
    if (text) lastAssistantText = text;
  }

  if (code === 0 && lastAssistantText) {
    notifierState().replyEmitter.emit("reply", {
      scope: o.scope,
      ticketId: o.replyId,
      text: lastAssistantText,
      ts: Date.now(),
    } as VbReplyEvent);
  }
  return { code, reply: code === 0 ? lastAssistantText : null };
}

/** Ceiling on the report text inlined into CVB's notify. Generous on purpose:
 *  this runs on Haiku, so a few extra KB is negligible next to CVB acting on a
 *  half-read report. Anything longer is pointed at rather than pasted. */
const INLINE_REPORT_MAX = 4000;

function buildAutoNotifyMessage(ticket: DispatchTicket): string {
  const agent = capitalize(ticket.agent);
  const projectTag = ticket.project ? ` (${ticket.project})` : "";
  const statusLine =
    ticket.status === "done"
      ? `finished and reported:`
      : ticket.status === "failed"
      ? `failed:`
      : `was cancelled:`;

  // Prefer the unabridged report. `summary` is capped at 600 chars for the Live
  // Feed and the chat bubble; handing CVB that version meant he routinely acted
  // on a report cut off mid-sentence, with no ticket id and no path, so he could
  // not go and read the rest even when he noticed it was clipped.
  let body: string;
  if (ticket.status === "done") {
    const full = ticket.report?.trim() || "";
    if (full.length > INLINE_REPORT_MAX) {
      body = `${full.slice(0, INLINE_REPORT_MAX)}\n\n[Report continues. Full text: .dispatches/${ticket.id}.json -> "report"]`;
    } else {
      body = full || ticket.summary?.trim() || "(no summary)";
    }
  } else if (ticket.status === "failed") {
    body = ticket.errorMessage ?? "unknown error";
  } else {
    body = "cancelled.";
  }

  return [
    `[Auto-notify] ${agent}${projectTag} ${statusLine}`,
    "",
    body,
    "",
    `(ticket ${ticket.id} — full report at .dispatches/${ticket.id}.json)`,
    "",
    `Acknowledge tersely (one line). If this update suggests follow-on work, name it plainly but do NOT dispatch — wait for ${getOwnerName().first}'s next manual turn.`,
  ].join("\n");
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Pull the latest assistant-message text out of a stream-json line, if any. */
function extractAssistantText(line: string): string | null {
  try {
    const obj = JSON.parse(line);
    if (!obj || typeof obj !== "object") return null;
    if (obj.type !== "assistant" || !obj.message) return null;
    const content = obj.message.content;
    if (!Array.isArray(content)) return null;
    const texts: string[] = [];
    for (const c of content) {
      if (c && c.type === "text" && typeof c.text === "string") {
        texts.push(c.text);
      }
    }
    const joined = texts.join("\n").trim();
    return joined || null;
  } catch {
    return null;
  }
}
