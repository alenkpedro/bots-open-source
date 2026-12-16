// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// onnxruntime-web's wasm runtime ships inside the app (src/renderer/public/ort), so speech
// recognition never loads code from a CDN.
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
const from = join(import.meta.dirname, "..", "node_modules", "onnxruntime-web", "dist");
const to = join(import.meta.dirname, "..", "src", "renderer", "public", "ort");
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from)) if (/^ort-wasm-simd-threaded\.(asyncify\.)?(mjs|wasm)$/.test(f)) cpSync(join(from, f), join(to, f));
console.log("ort runtime copied");
