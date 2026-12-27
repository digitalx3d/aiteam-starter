import os from "node:os";
import path from "node:path";
import { getOwnerName } from "./config";
import { addActionNoticeHook } from "./cvb-hooks";
import {
  buildSavedNotice,
  claimSavedForAutoTurn,
  claimSavedForTurn,
  settleTurnNotice,
  type AutoTurn,
  type TurnNotice,
} from "./action-notify-store";

/**
 * The one piece of the Action Item notices every CVB chat turn needs: hand the
 * chat's saved messages to the turn about to start, and settle them when it ends.
 * Used by the chat route (the owner's turns) and vb-notifier (notify turns). Kept apart
 * from lib/action-notify.ts so vb-notifier can use it without an import loop.
 */

/** Shared by every dashboard process on this machine, like the rest of ~/.aiteam. */
export function actionNotifyDir(): string {
  return path.join(os.homedir(), ".aiteam", "action-notify");
}

/**
 * If this chat has saved messages, claim them for this turn and add the hook that
 * delivers them to `settings`. Never throws: a chat turn must not fail over this.
 *
 * `turn` is "owner" for a turn the owner typed (the chat route). An automatic turn
 * passes what it can do; one that could start work gets nothing (see
 * autoTurnMayCarrySaved) and the messages wait for the owner's next turn.
 */
export async function attachSavedNotices(
  scope: string,
  settings: Record<string, unknown>,
  turn: "owner" | AutoTurn
): Promise<TurnNotice | null> {
  try {
    const owner = getOwnerName().first;
    const render = (b: Parameters<typeof buildSavedNotice>[0]) => buildSavedNotice(b, owner);
    const notice =
      turn === "owner"
        ? await claimSavedForTurn(actionNotifyDir(), scope, render)
        : await claimSavedForAutoTurn(actionNotifyDir(), scope, render, turn);
    if (notice) addActionNoticeHook(settings, notice.file);
    return notice;
  } catch (err) {
    console.error("[action-notify] could not attach saved notices:", (err as Error).message);
    return null;
  }
}

/** After the turn: delivered if the hook took the file, otherwise saved again. */
export async function settleSavedNotices(notice: TurnNotice | null): Promise<void> {
  if (!notice) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await settleTurnNotice(actionNotifyDir(), notice);
      return;
    } catch (err) {
      console.error("[action-notify] could not settle saved notices:", (err as Error).message);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  // Left as "delivering" under this process; the next dashboard start settles it.
}
