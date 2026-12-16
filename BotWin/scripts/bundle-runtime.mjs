#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Puts everything the installer carries besides the app itself into build/ (the Windows version
// of scripts/bundle-botd.sh), so nobody needs Node, a terminal or a package manager:
//   build/resources/runtime/botd/      botd, sealed (botd/seal: no readable source), and its production packages
//   build/resources/setup/             the WSL recipe and the local voice server
//   build/resources/supabase.json, icon.png, tray.png
//   build/node/<arch>/node.exe         the official Node for each architecture (nodejs.org, checked), with its npm (npx)
//   build/node/<arch>/VERSION          changes whenever any of that changes (the app reinstalls then)
// electron-builder copies build/resources to resources/ and build/node/<arch> to resources/runtime.
//
//   node scripts/bundle-runtime.mjs [--arch x64,arm64] [--node 24]
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";
import { tmpdir } from "node:os";

const here = join(import.meta.dirname, "..");
const root = join(here, "..");
const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const archs = opt("arch", "x64,arm64").split(",");
const nodeMajor = opt("node", "24");
const res = join(here, "build", "resources");
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });

// botd sealed, with production packages only (npm ci in a clean copy: the same tree on every OS).
// Sealed: one scrambled .mjs per program instead of the .ts source (Alex, 26/10: testers read and
// changed it with 7-Zip); the sealing tools have their own lockfile in botd/seal.
const stage = join(res, "runtime", "botd");
rmSync(join(res, "runtime"), { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
const seal = join(root, "botd", "seal");
sh("npm", ["ci", "--no-audit", "--no-fund"], seal);
sh(process.execPath, [join(seal, "seal.mjs"), stage]);
rmSync(join(stage, "boot.mjs"));   // the Mac's launcher; here the app starts src/main.mjs itself
const leftover = files(join(stage, "src")).filter((f) => f.endsWith(".ts") && f !== "main.ts");
if (leftover.length) throw new Error(`botd source left in the sealed agent: ${leftover.join(", ")}`);
sh("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], stage);

// The voice server moved in with botd (c3d2b5d); setup.ts still copies it from setup/.
mkdirSync(join(res, "setup"), { recursive: true });
for (const f of ["vm/wsl-setup.sh", "vm/desktop.sh", "botd/src/kokoro-server.py"]) cpSync(join(root, f), join(res, "setup", f.split("/").pop()));
const supa = join(root, "BotiOS", "Resources", "supabase.json");
if (existsSync(supa)) cpSync(supa, join(res, "supabase.json"));
const icons = join(root, "BotMac", "Resources", "Assets.xcassets", "AppIcon.appiconset");
cpSync(join(icons, "icon_256@2x.png"), join(res, "icon.png"));
cpSync(join(icons, "icon_32.png"), join(res, "tray.png"));
// The .ico for the app, installer and .bots files: PNG entries (Windows Vista and later read them).
const ico = [["icon_16.png", 16], ["icon_32.png", 32], ["icon_32@2x.png", 64], ["icon_128.png", 128], ["icon_256.png", 256]].map(([f, px]) => [readFileSync(join(icons, f)), px]);
const head = Buffer.alloc(6 + 16 * ico.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(ico.length, 4);
let offset = head.length;
ico.forEach(([png, px], i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(px % 256, e); head.writeUInt8(px % 256, e + 1);
  head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12);
  offset += png.length;
});
writeFileSync(join(here, "build", "icon.ico"), Buffer.concat([head, ...ico.map(([png]) => png)]));

// The official Node, verified against nodejs.org's SHASUMS256.txt.
const index = await (await fetch("https://nodejs.org/dist/index.json")).json();
const release = index.find((r) => r.version.startsWith(`v${nodeMajor}.`) && archs.every((a) => r.files.includes(`win-${a}-zip`)));
if (!release) throw new Error(`no Node ${nodeMajor} release for ${archs}`);
const sums = await (await fetch(`https://nodejs.org/dist/${release.version}/SHASUMS256.txt`)).text();

function files(dir) {
  return readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(join(dir, f)).isFile()).sort();
}
const botdHash = createHash("sha256");
for (const f of files(join(stage, "src"))) botdHash.update(relative(stage, join(stage, "src", f)).replaceAll("\\", "/")).update(readFileSync(join(stage, "src", f)));
botdHash.update(readFileSync(join(stage, "package-lock.json")));

for (const arch of archs) {
  const name = `node-${release.version}-win-${arch}`;
  const out = join(here, "build", "node", arch);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const zip = join(tmpdir(), `${name}.zip`);
  const want = sums.split("\n").find((l) => l.endsWith(`  ${name}.zip`))?.split(" ")[0];
  if (!existsSync(zip) || createHash("sha256").update(readFileSync(zip)).digest("hex") !== want) {
    const buf = Buffer.from(await (await fetch(`https://nodejs.org/dist/${release.version}/${name}.zip`)).arrayBuffer());
    writeFileSync(zip, buf);
  }
  const got = createHash("sha256").update(readFileSync(zip)).digest("hex");
  if (got !== want) throw new Error(`${name}.zip: checksum mismatch`);
  // npm comes along for npx: apps whose MCP server starts with "npx" (Brave, Obsidian, your own) ran
  // only where Node was installed, so for most people on Windows the Bot never saw them.
  execFileSync("tar", ["-xf", zip, "-C", out, `${name}/node.exe`, `${name}/node_modules/npm`]);
  cpSync(join(out, name, "node.exe"), join(out, "node.exe"));
  cpSync(join(out, name, "node_modules", "npm"), join(out, "node_modules", "npm"), { recursive: true });
  rmSync(join(out, name), { recursive: true, force: true });
  const v = createHash("sha256").update(botdHash.copy().digest()).update(readFileSync(join(out, "node.exe"))).update(readFileSync(join(out, "node_modules", "npm", "package.json"))).digest("hex").slice(0, 16);
  writeFileSync(join(out, "VERSION"), v + "\n");
  console.log(`node ${release.version} ${arch}, runtime ${v}`);
}
