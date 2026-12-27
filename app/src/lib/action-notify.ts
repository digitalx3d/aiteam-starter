import { promises as fs } from "node:fs";
import { getOwnerName, isMainDashboard } from "./config";
import { healSessionStateForCwd, readChatState } from "./chat-state";
import { sessionLogPath } from "./session-log";
import { claimLogExclusive, waitForLogIdle } from "./session-log-lock";
import { enqueueNotify, notifyCwd, runNotifyTurn, tickNotifyOptions } from "./vb-notifier";
import { actionNotifyDir } from "./action-notify-turn";
import {
  ANY_SWEEPER,
  buildTickMessage,
  claimDue,
  markSaved,
  markSent,
  readStatuses,
  recordTick,
  type Batch,
  type NotifyStatus,
  type NotifyView,
  type TickInput,
} from "./action-notify-store";

/**
 * Ticking an Action Item tells CVB: the part that runs.
 *
 * The PATCH route records a tick (recordActionTick). A sweeper in the main
 * dashboard checks the store every couple of seconds, claims each chat
 * whose hold is over, and sends that chat one [Auto-notify] message through
 * vb-notifier's shared turn, in the chat's own notify queue. A chat with no
 * running session, a chat that stays busy, or a send that fails leaves the
 * message saved; it then rides along with that chat's next turn
 * (lib/action-notify-turn.ts). No session is ever created just to deliver one.
 *
 * The sweeper starts at server boot (instrumentation.ts) as well as on the first
 * tick, so a tick held when the dashboard restarted still goes out.
 *
 * Only the main dashboard sweeps (the one on settings.json appPort). A second
 * copy on another port runs this build too, and the check that a send waits out
 * the owner's own turn sees only turns in its own process; CVB's chats run in
 * the main one. A tick recorded on
 * the other dashboard is marked for any sweeper, so the main one takes it as soon
 * as the hold ends.
 */

const SWEEP_MS = 2000;
/** How long a send waits out a turn already running in that chat (usually the owner's). */
const IDLE_WAIT_MS = 10 * 60_000;

interface SweeperState {
  timer: ReturnType<typeof setInterval> | null;
  sweeping: boolean;
  /** Batches this process is sending right now. The sweep keeps them fresh in the
   *  store so the other dashboard never takes a slow send as abandoned. */
  inFlight: Set<string>;
}
const KEY = Symbol.for("aiteam.action-notify");

function sweeper(): SweeperState {
  const g = globalThis as unknown as Record<symbol, SweeperState | undefined>;
  let s = g[KEY];
  if (!s) {
    s = { timer: null, sweeping: false, inFlight: new Set() };
    g[KEY] = s;
  }
  return s;
}

/** Idempotent. Starts this process's sweeper. */
export function ensureActionNotifier(): void {
  const s = sweeper();
  if (s.timer) return;
  s.timer = setInterval(() => void sweepOnce(), SWEEP_MS);
  s.timer.unref?.();
  void sweepOnce();
}

export async function recordActionTick(input: TickInput): Promise<NotifyStatus> {
  ensureActionNotifier();
  return recordTick(actionNotifyDir(), input, Date.now(), isMainDashboard() ? process.pid : ANY_SWEEPER);
}

export async function actionNotifyStatuses(): Promise<Record<string, NotifyView>> {
  try {
    return await readStatuses(actionNotifyDir());
  } catch {
    return {};
  }
}

export async function sweepOnce(): Promise<void> {
  const s = sweeper();
  if (s.sweeping || !isMainDashboard()) return;
  s.sweeping = true;
  try {
    const { claimed, orphaned } = await claimDue(actionNotifyDir(), Date.now(), process.pid, undefined, s.inFlight);
    const run = (b: Batch, fn: (b: Batch) => Promise<void>) => {
      s.inFlight.add(b.id);
      void enqueueNotify(b.scope, () => fn(b)).finally(() => s.inFlight.delete(b.id));
    };
    for (const b of orphaned) run(b, recoverOrphan);
    for (const b of claimed) run(b, deliverBatch);
  } catch (err) {
    console.error("[action-notify] sweep failed:", (err as Error).message);
  } finally {
    s.sweeping = false;
  }
}

/** True when this chat's log already holds the message (it got there, whatever the exit code said). */
async function logHasNotice(logPath: string, batchId: string): Promise<boolean> {
  try {
    return (await fs.readFile(logPath, "utf8")).includes(`(action notice ${batchId})`);
  } catch {
    return false;
  }
}

async function save(b: Batch, reason: string): Promise<void> {
  console.log(`[action-notify] ${b.id} for ${b.scope} saved for the chat's next turn: ${reason}`);
  await markSaved(actionNotifyDir(), b.id, reason);
}

/** Send one claimed batch now, or save it. Never throws, never drops it. */
export async function deliverBatch(b: Batch): Promise<void> {
  const dir = actionNotifyDir();
  try {
    const cwd = notifyCwd(b.slug);
    const raw = await readChatState(b.slug);
    const state = raw ? await healSessionStateForCwd(raw, cwd, b.slug) : null;
    if (!state?.started) return await save(b, "no chat session running");

    // The owner's own turn in this chat goes first. Two turns resuming one session at
    // once each write their own branch of it, and one of them drops out of CVB's
    // memory. A turn that runs past the wait leaves the message for the next one.
    const logPath = sessionLogPath(cwd, state.sessionId);
    await waitForLogIdle(logPath, IDLE_WAIT_MS);
    // Mark the chat busy first, then check: nothing can start in
    // this chat between the check and the send.
    const releaseLive = await claimLogExclusive(logPath);
    if (!releaseLive) return await save(b, "chat stayed busy");

    const replyId = `action-${b.id}`;
    let code: number | null = null;
    try {
      const current = await readChatState(b.slug);
      if (!current?.started || current.sessionId !== state.sessionId) {
        releaseLive();
        return await save(b, "chat session changed");
      }
      ({ code } = await runNotifyTurn({
        ...tickNotifyOptions(cwd),
        scope: b.scope,
        cwd,
        sessionId: state.sessionId,
        message: buildTickMessage(b, getOwnerName().first),
        replyId,
        releaseLive,
      }));
    } catch (err) {
      console.error(`[action-notify] ${b.id} send failed:`, (err as Error).message);
    } finally {
      releaseLive();
    }
    if (code === 0 || (await logHasNotice(logPath, b.id))) {
      await markSent(dir, b.id);
      return;
    }
    await save(b, `send failed (exit code ${code})`);
  } catch (err) {
    await save(b, (err as Error).message).catch((e) =>
      console.error(`[action-notify] ${b.id} could not be saved:`, (e as Error).message)
    );
  }
}

/** A batch whose dashboard died mid-send: done if the chat has it, otherwise send it again. */
async function recoverOrphan(b: Batch): Promise<void> {
  try {
    const state = await readChatState(b.slug);
    if (state && (await logHasNotice(sessionLogPath(notifyCwd(b.slug), state.sessionId), b.id))) {
      await markSent(actionNotifyDir(), b.id);
      return;
    }
  } catch {
    /* fall through to a fresh attempt */
  }
  await deliverBatch(b);
}
