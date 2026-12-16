// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd goes into the apps sealed, not as its readable source (Alex, 26/10: testers opened the
// Windows installer with 7-Zip and read and changed botd's code). Each program botd runs is bundled
// into one .mjs (esbuild, no comments, minified) and then scrambled like the Electron app's code
// (BotWin/electron.vite.config.ts): hex names, strings in an encoded table, no control-flow
// flattening or dead code, which would cost speed. npm packages stay outside, as node_modules ships
// today. Development, `npm test` and `npm run check` keep running the .ts source.
//
//   node botd/seal/seal.mjs <out>   (npm ci in botd/seal first)
//
// <out> gets what the apps carry as runtime/botd (node_modules is the caller's, as before):
//   src/main.mjs                   botd
//   src/approval-mcp.mjs, apps-mcp.mjs, asaas-mcp.mjs, browser-hold.mjs, agy-browser.mjs, exec-client.mjs
//                                  the programs it starts (platform.ts ownProgram, exec-client.ts)
//   src/main.ts                    only loads main.mjs: apps from before the sealed agent start it
//                                  (boot.mjs, the Windows app) and take agent updates only with it
//   src/assets/, src/kokoro-server.py   files read next to the code (pdf.ts, voice-upgrade.ts)
//   boot.mjs, package.json, package-lock.json, migrations/ (the database's SQL, for src/bolso)

import { build, transform } from "esbuild";
import JavaScriptObfuscator from "javascript-obfuscator";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const botd = join(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? "");
if (!process.argv[2] || out === botd) { console.error("usage: node seal.mjs <out folder>"); process.exit(2); }

// Flat in src/: each bundle finds the others as ./<name>.mjs and ../node_modules as before.
const programs = {
  "main": "src/main.ts",
  "approval-mcp": "src/approval-mcp.ts",
  "apps-mcp": "src/apps-mcp.ts",
  "asaas-mcp": "src/asaas-mcp.ts",
  "browser-hold": "src/browser-hold.ts",
  "agy-browser": "src/agy-browser.ts",
  "exec-client": "src/cloud/exec-client.ts",
};

const scramble = {
  target: "node",
  compact: true,
  identifierNamesGenerator: "hexadecimal",
  renameGlobals: false,
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 1,
  splitStrings: false,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  selfDefending: false,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
  sourceMap: false,
  // The same code seals the same way, so the apps' VERSION and BUILT_AT only move when botd does.
  seed: 1,
};

// A top-level await in any module but an entry makes esbuild start that module's whole import cycle
// asynchronously, and botd hangs at start (exec-client.ts did). Readable names here, to catch it.
const probe = await build({
  absWorkingDir: botd, entryPoints: Object.values(programs).map((f) => join(botd, f)), outdir: "probe",
  bundle: true, packages: "external", platform: "node", format: "esm", target: "node24", write: false, logLevel: "silent",
});
for (const file of probe.outputFiles) {
  const lazy = file.text.match(/await init_\w+\(\)/);
  if (lazy) { console.error(`seal: ${lazy[0]} in ${file.path}: a top-level await outside main.ts; move it into a function`); process.exit(1); }
}

rmSync(join(out, "src"), { recursive: true, force: true });
mkdirSync(join(out, "src"), { recursive: true });

const result = await build({
  absWorkingDir: botd,
  entryPoints: Object.fromEntries(Object.entries(programs).map(([name, file]) => [name, join(botd, file)])),
  outdir: join(out, "src"),
  outExtension: { ".js": ".mjs" },
  bundle: true,
  packages: "external",
  platform: "node",
  format: "esm",
  target: "node24",
  minify: true,
  legalComments: "none",
  charset: "utf8",
  write: false,
  logLevel: "warning",
});
for (const file of result.outputFiles) {
  const code = JavaScriptObfuscator.obfuscate(file.text, scramble).getObfuscatedCode();
  writeFileSync(file.path, code);
}

cpSync(join(botd, "src", "assets"), join(out, "src", "assets"), { recursive: true });
cpSync(join(botd, "src", "kokoro-server.py"), join(out, "src", "kokoro-server.py"));
writeFileSync(join(out, "src", "main.ts"), 'import "./main.mjs";\n');

// boot.mjs never changes with an agent update; it only loses its comments here.
writeFileSync(join(out, "boot.mjs"), (await transform(readFileSync(join(botd, "boot.mjs"), "utf8"), { format: "esm", target: "node24", minifyWhitespace: true, legalComments: "none" })).code);
for (const f of ["package.json", "package-lock.json"]) cpSync(join(botd, f), join(out, f));
// The database's migrations, for the database on this computer (src/bolso, Bots local): plain SQL, not code.
rmSync(join(out, "migrations"), { recursive: true, force: true });
cpSync(join(botd, "..", "supabase", "migrations"), join(out, "migrations"), { recursive: true });
console.log(`sealed botd in ${out}`);
