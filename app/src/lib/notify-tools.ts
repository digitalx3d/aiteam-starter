/**
 * What the Action Item notice turn may not use, kept apart from vb-notifier.ts
 * so the tests can import it directly (no Next, no config).
 */

/**
 * The turn that tells CVB an Action Item was ticked. Its note is text anyone on
 * this machine could have written, so the turn gets nothing it could act with:
 * no shell, no file change, no dispatch path, in any project. notice-guard.mjs
 * refuses all of these too, and anything else it doesn't know; this list keeps
 * them out of the turn's context to begin with.
 */
export const TICK_BLOCKED_TOOLS: readonly string[] = [
  "Task",
  "AskUserQuestion",
  "Bash",
  "PowerShell",
  "Monitor",
  "Write",
  "Edit",
  "MultiEdit",
  "NotebookEdit",
  "TodoWrite",
  "RemoteTrigger",
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "Workflow",
  "SendMessage",
  "PushNotification",
  "Skill",
  "ToolSearch",
  "WebFetch",
  "WebSearch",
  "EnterWorktree",
  "ExitWorktree",
  "DesignSync",
  "mcp__*",
];

/** Tools that change something or start something. None may reach a tick turn. */
export const ACTION_TOOLS: readonly string[] = ["Bash", "PowerShell", "Write", "Edit", "MultiEdit", "NotebookEdit", "Task", "mcp__*"];
