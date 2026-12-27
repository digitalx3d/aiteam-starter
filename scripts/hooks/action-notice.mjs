#!/usr/bin/env node
/*
 * action-notice.mjs: UserPromptSubmit hook for a CVB chat turn that carries
 * saved Action Item notices (see app/src/lib/action-notify-store.ts).
 *
 * The dashboard writes the saved messages for this chat into one file and passes
 * its path here. This prints them as context for the turn and deletes the file.
 * The file being gone is how the dashboard knows the chat got them, so the order
 * matters: read, delete, and only print if the delete worked. A file that can't
 * be deleted is left for the dashboard to put back, never printed twice.
 *
 *   node action-notice.mjs --file "<path>"
 */
import fs from "node:fs";

try {
  fs.readFileSync(0, "utf8");
} catch {
  /* no stdin is fine */
}

const i = process.argv.indexOf("--file");
const file = i > -1 ? process.argv[i + 1] : null;
if (!file) process.exit(0);

let text;
try {
  text = fs.readFileSync(file, "utf8");
  fs.unlinkSync(file);
} catch {
  process.exit(0);
}

if (text && text.trim()) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text },
    })
  );
}
process.exit(0);
