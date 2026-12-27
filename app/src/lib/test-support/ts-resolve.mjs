// Test-only module resolver, so plain `node --test` can load the dashboard's own
// TypeScript modules (Node 22.18+ strips the types): "@/x" means src/x, and an
// import with no extension finds the .ts file, as Next's bundler does. Register
// it before importing them:
//   import { register } from "node:module";
//   register(new URL("./test-support/ts-resolve.mjs", import.meta.url));
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export async function resolve(specifier, context, next) {
  let target = null;
  if (specifier.startsWith("@/")) target = path.join(SRC, specifier.slice(2));
  else if (/^\.\.?\//.test(specifier) && context.parentURL?.startsWith("file:")) {
    target = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
  }
  if (target && !path.extname(target)) {
    for (const c of [`${target}.ts`, `${target}.tsx`, path.join(target, "index.ts")]) {
      if (existsSync(c) && statSync(c).isFile()) return next(pathToFileURL(c).href, context);
    }
  }
  return next(specifier, context);
}
