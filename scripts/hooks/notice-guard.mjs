#!/usr/bin/env node
/*
 * notice-guard.mjs: the PreToolUse gate on the turn that tells CVB the owner
 * ticked an Action Item (app/src/lib/action-notify.ts). Runs on EVERY tool.
 *
 * The note in that turn is text anyone on this machine could have typed, and
 * nobody is watching the turn, so it acknowledges and nothing more:
 *   - Read, Glob and Grep inside the project's .aiteam/ folder only, with keys,
 *     .git and git-ignored files excluded.
 *   - Every other tool is refused, including tools a CLI update adds later.
 *
 * It fails closed, unlike cvb-guard.mjs: bad input or any error here refuses the
 * call. The hook command adds `|| exit 2`, so a crash or a missing file refuses
 * it too (see buildNoticeTurnHookSettings in app/src/lib/cvb-hooks.ts).
 *
 *   node notice-guard.mjs --project-dir "<folder the turn runs in>"
 *
 * Output contract: no output and exit 0 means "no objection", and the normal
 * permission flow still decides. This guard never answers "allow".
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function need(name) {
  const v = arg(name);
  if (!v) throw new Error(`--${name} is required`);
  return v;
}

function deny(reason) {
  // fs.writeSync: on Windows a pipe write is asynchronous, and exiting straight
  // after one could lose the refusal.
  fs.writeSync(
    1,
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `Refused by the Action Item notice guard: ${reason}`,
      },
    })
  );
  process.exit(0);
}

/** Absolute, forward slashes, lower case. Anything odd resolves outside the
 *  folder and is refused, which is the direction this should fail. */
function norm(p, base) {
  return path.resolve(base, String(p)).replace(/\\/g, "/").toLowerCase();
}

/** norm() on the real path: a junction or symlink counts as where it leads. The
 *  file itself may not exist, so this resolves the deepest folder that does. */
function real(p, base) {
  const full = path.resolve(base, String(p));
  const rest = [];
  for (let cur = full; ; cur = path.dirname(cur)) {
    try {
      return norm(path.join(fs.realpathSync.native(cur), ...rest), base);
    } catch {
      if (path.dirname(cur) === cur) return norm(full, base);
      rest.unshift(path.basename(cur));
    }
  }
}

function within(child, parent) {
  return child === parent || child.startsWith(`${parent}/`);
}

const KEYS = /(^|\/)(\.git(\/|$)|\.env|[^/]*\.(pem|key|p12|pfx)$|[^/]*(secret|credential|service-account|token)[^/]*$)/i;

/** git-ignored means someone decided it stays off the record. A folder that
 *  isn't a repo answers 128, and the .aiteam/ rule still holds there. */
function gitIgnores(dir, target) {
  return (
    spawnSync("git", ["-C", dir, "check-ignore", "-q", "--", path.resolve(dir, target)], {
      windowsHide: true,
    }).status === 0
  );
}

function guardRead(tool, ti, dir) {
  const root = real(dir, process.cwd());
  const target = tool === "Read" ? ti.file_path : ti.path;
  if (tool === "Read" && !target) deny("Read needs a file_path.");
  const n = real(target || root, root);
  if (!within(n, `${root}/.aiteam`)) deny(`this turn reads only the project's .aiteam/ folder, not ${target || "the whole project"}.`);
  const rel = n.slice(root.length + 1);
  if (KEYS.test(rel)) deny(`this turn does not read keys or .git (${target}).`);
  const filter = String(tool === "Glob" ? ti.pattern ?? "" : ti.glob ?? "");
  if (filter.includes("..") || path.isAbsolute(filter) || /^[a-z]:/i.test(filter) || KEYS.test(filter)) {
    deny(`this turn searches only inside .aiteam/, keys and .git excluded (${filter}).`);
  }
  if (gitIgnores(dir, String(target || root))) deny(`this turn does not read git-ignored files (${target}).`);
}

try {
  const dir = need("project-dir");
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  const tool = String(input?.tool_name ?? "");
  if (!tool) deny("the call named no tool.");
  const ti = input.tool_input ?? {};
  if (tool === "Read" || tool === "Glob" || tool === "Grep") guardRead(tool, ti, dir);
  else deny(`this turn only acknowledges an Action Item notice; it may not use ${tool}. That waits for a turn someone types.`);
  process.exit(0);
} catch (err) {
  // Exit 2 is the CLI's own "block this call", and stderr is the reason it shows.
  process.stderr.write(`Refused by the Action Item notice guard: it could not check this call (${err?.message ?? err}).\n`);
  process.exit(2);
}
