import path from "node:path";
import { getConfig } from "./config";

/**
 * Build the per-session Claude Code settings that wire CVB's guard + clock hooks.
 *
 * Passed via `--settings` on EVERY dashboard chat spawn (see api/chat/route.ts),
 * so the enforcement re-asserts every turn and survives session resumes — unlike
 * the persona, which only loads at session creation. Applies ONLY to CVB's chat
 * sessions; dispatched workers and terminal/Cursor Claudes never receive it.
 *
 *  - PreToolUse (cvb-guard.mjs): hard-blocks Edit/Write/Bash to deliverable or
 *    governance files; CVB may only write coordination artifacts.
 *  - PreToolUse (feed-guard.mjs): validates CVB's own Live Feed posts (now.md)
 *    against the team posting contract. `--project any` because CVB works
 *    across projects — a [project] tag is still required, its value is free.
 *  - UserPromptSubmit (cvb-clock.mjs): injects the owner's local time each turn.
 *
 * Part of the agent-governance-lockdown project.
 */
export function buildCvbHookSettings(): Record<string, unknown> {
  const cfg = getConfig();
  const hooksDir = path.join(cfg.aiteamDir, "scripts", "hooks");
  // Forward slashes so the path needs no escaping inside the shell command string.
  const guard = path.join(hooksDir, "cvb-guard.mjs").replace(/\\/g, "/");
  const clock = path.join(hooksDir, "cvb-clock.mjs").replace(/\\/g, "/");
  const feedGuard = path.join(hooksDir, "feed-guard.mjs").replace(/\\/g, "/");
  const rulesGuard = path.join(hooksDir, "rules-guard.mjs").replace(/\\/g, "/");
  const agentsDir = cfg.agentsDir.replace(/\\/g, "/");
  return {
    hooks: {
      PreToolUse: [
        {
          matcher: "Edit|Write|MultiEdit|NotebookEdit|Bash",
          hooks: [
            { type: "command", command: `node "${guard}"` },
            {
              type: "command",
              command: `node "${feedGuard}" --agent "claude" --project "any" --agents-dir "${agentsDir}"`,
            },
            // Team rules that are code, not prose: reserved ports, persona
            // location, no em dashes. Same guard the dispatched workers get.
            { type: "command", command: `node "${rulesGuard}"` },
          ],
        },
      ],
      UserPromptSubmit: [
        {
          hooks: [{ type: "command", command: `node "${clock}"` }],
        },
      ],
    },
  };
}

/** A path going into a hook's shell command, with forward slashes so it needs no
 *  escaping, or a throw if it can't go in safely. */
export function shellSafePath(p: string): string {
  const out = p.replace(/\\/g, "/");
  if (/["$`\r\n]/.test(out)) throw new Error(`can't put this path in a hook command: ${p}`);
  return out;
}

/**
 * CVB's usual hooks plus notice-guard.mjs on EVERY tool, for the turn that tells
 * CVB an Action Item was ticked, in any project or The Bridge. The guard lets
 * Read, Glob and Grep inside .aiteam/ through and refuses the rest, and fails
 * closed: `|| exit 2` means a guard that can't run at all refuses the call too.
 */
export function buildNoticeTurnHookSettings(opts: { cwd: string }): Record<string, unknown> {
  const guard = shellSafePath(path.join(getConfig().aiteamDir, "scripts", "hooks", "notice-guard.mjs"));
  const settings = buildCvbHookSettings() as { hooks: { PreToolUse: Record<string, unknown>[] } };
  settings.hooks.PreToolUse.unshift({
    hooks: [{ type: "command", command: `node "${guard}" --project-dir "${shellSafePath(opts.cwd)}" || exit 2` }],
  });
  return settings;
}

/**
 * Add the saved-Action-Item hook to a turn's settings: it prints the messages in
 * `noticeFile` as context and deletes the file (scripts/hooks/action-notice.mjs,
 * lib/action-notify-store.ts). Returns the same object, changed.
 */
export function addActionNoticeHook(
  settings: Record<string, unknown>,
  noticeFile: string
): Record<string, unknown> {
  const hook = path.join(getConfig().aiteamDir, "scripts", "hooks", "action-notice.mjs").replace(/\\/g, "/");
  const s = settings as { hooks?: { UserPromptSubmit?: Record<string, unknown>[] } };
  s.hooks ??= {};
  s.hooks.UserPromptSubmit ??= [];
  s.hooks.UserPromptSubmit.push({
    hooks: [{ type: "command", command: `node "${hook}" --file "${noticeFile.replace(/\\/g, "/")}"` }],
  });
  return settings;
}
