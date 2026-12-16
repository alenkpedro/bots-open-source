// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import type { PluginOption } from "vite";
import react from "@vitejs/plugin-react";
import obfuscator from "rollup-plugin-obfuscator";

// Our code goes into the installer scrambled (Alex, 26/10: anyone could open the app with 7-Zip and read
// it). Only our own files, after TypeScript and JSX are compiled; the libraries stay as they are, so the app
// doesn't get slower. Names become hex, strings go through an encoded table; no control-flow flattening or
// dead code, which would cost speed. Development builds stay readable.
const scramble = (target: "node" | "browser"): PluginOption => ({
  ...obfuscator({
    include: [/[\\/]BotWin[\\/]src[\\/].*\.tsx?$/],
    exclude: [/node_modules/],
    options: {
      target,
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
    },
  }),
  enforce: "post",
  apply: "build",
});

export default defineConfig({
  main: { build: { outDir: "out/main", minify: true, sourcemap: false }, resolve: { alias: { "@shared": resolve("src/shared") } }, plugins: [scramble("node")] },
  preload: { build: { outDir: "out/preload", minify: true, sourcemap: false, rollupOptions: { output: { format: "cjs", entryFileNames: "[name].cjs" } } }, plugins: [scramble("node")] },
  renderer: {
    root: "src/renderer",
    build: { outDir: "out/renderer", sourcemap: false, rollupOptions: { input: resolve("src/renderer/index.html") } },
    resolve: { alias: { "@shared": resolve("src/shared"), "@": resolve("src/renderer") } },
    plugins: [react(), scramble("browser")],
  },
});
