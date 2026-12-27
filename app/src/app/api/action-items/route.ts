import { listActionItems, invalidateActionItems } from "@/lib/action-items";
import { actionNotifyStatuses, ensureActionNotifier } from "@/lib/action-notify";
import { taskKey } from "@/lib/action-notify-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/action-items — every task assigned to the owner, across all
 * project boards. `?fresh=1` skips the short cache, for the page's own
 * re-read right after it changes a task.
 */
export async function GET(request: Request) {
  if (new URL(request.url).searchParams.get("fresh") === "1") {
    invalidateActionItems();
  }
  ensureActionNotifier();
  // Whether CVB has been told about each tick. Read fresh, not cached: the page
  // polls it for a few seconds after a tick to show "CVB told".
  const [list, statuses] = await Promise.all([listActionItems(), actionNotifyStatuses()]);
  const items = list.map((i) => {
    const notify = statuses[taskKey(i.project, i.id)];
    return notify ? { ...i, notify } : i;
  });
  return new Response(JSON.stringify({ items }), {
    headers: { "Content-Type": "application/json" },
  });
}
