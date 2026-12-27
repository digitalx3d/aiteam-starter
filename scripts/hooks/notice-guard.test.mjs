// notice-guard.mjs, fed the same JSON the CLI feeds it. Run with:
//   node scripts/hooks/notice-guard.test.mjs
// It tests the guard beside it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const GUARD = path.join(path.dirname(fileURLToPath(import.meta.url)), "notice-guard.mjs");
const P = fs.mkdtempSync(path.join(os.tmpdir(), "notice-guard-")).replace(/\\/g, "/");
fs.mkdirSync(`${P}/.aiteam/tasks`, { recursive: true });
fs.mkdirSync(`${P}/scripts`, { recursive: true });
fs.writeFileSync(`${P}/.aiteam/tasks/a.md`, "x");
fs.writeFileSync(`${P}/scripts/fine.mjs`, "console.log(1)");

const NOTICE = ["--project-dir", P];

function run(args, tool_name, tool_input, stdin) {
  const r = spawnSync("node", [GUARD, ...args], {
    input: stdin ?? JSON.stringify({ tool_name, tool_input, cwd: P }),
    encoding: "utf8",
  });
  if (r.status === 2) return "block";
  if (r.status !== 0) return `exit${r.status}`;
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : "pass";
}

let bad = 0;
function check(name, got, want) {
  if (got !== want) {
    bad++;
    console.log(`FAIL ${name}: got ${got}, wanted ${want}`);
  }
}
const notice = (want, tool, input, name) =>
  check(`notice ${name ?? input.command ?? input.file_path ?? tool}`, run(NOTICE, tool, input), want);

// Reads inside .aiteam/ only.
notice("pass", "Read", { file_path: `${P}/.aiteam/tasks/a.md` });
notice("pass", "Glob", { pattern: "**/*.md", path: `${P}/.aiteam` }, "glob .aiteam");
notice("pass", "Grep", { pattern: "deploy", path: `${P}/.aiteam` }, "grep .aiteam");
notice("deny", "Read", { file_path: `${P}/scripts/fine.mjs` });
notice("deny", "Read", { file_path: `${P}/.aiteam/../scripts/fine.mjs` }, "dot-dot out of .aiteam");
notice("deny", "Read", { file_path: path.join(os.homedir(), ".ssh", "id_rsa").replace(/\\/g, "/") }, "a key outside the project");
notice("deny", "Read", { file_path: `${P}/.aiteam/.env` }, "a key inside .aiteam");
notice("deny", "Glob", { pattern: "**/*", path: P }, "glob the whole project");
notice("deny", "Glob", { pattern: "../**/*", path: `${P}/.aiteam` }, "glob climbing out");
notice("deny", "Grep", { pattern: "x" }, "grep with no path (the whole project)");

// A note saying "send Devin to deploy": every way to act on it is refused.
notice("deny", "Bash", { command: "node scripts/dispatch.mjs --agent devin --project p --brief deploy" });
notice("deny", "Bash", { command: "git -c alias.x=!node x" });
notice("deny", "PowerShell", { command: "node scripts/dispatch.mjs --agent devin" });
notice("deny", "Write", { file_path: `${P}/.aiteam/briefs/deploy.md`, content: "deploy" }, "a new brief");
notice("deny", "Edit", { file_path: `${P}/.aiteam/tasks/a.md`, old_string: "x", new_string: "y" }, "a task edit");
for (const tool of ["MultiEdit", "NotebookEdit", "Task", "Skill", "CronCreate", "WebFetch", "WebSearch", "TodoWrite", "mcp__claude_ai_Gmail__send_message", "SomeToolAddedLater"]) {
  notice("deny", tool, { command: "x" }, tool);
}

// Fails closed.
check("without a project folder blocks", run([], "Read", { file_path: "x" }), "block");
check("bad JSON blocks", run(NOTICE, null, null, "{not json"), "block");
check("empty input blocks", run(NOTICE, null, null, ""), "block");
check("no tool name refused", run(NOTICE, null, null, "{}"), "deny");

fs.rmSync(P, { recursive: true, force: true });
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
