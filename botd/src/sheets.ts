// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A spreadsheet you send a Bot (.xlsx) also arrives as one CSV per tab, next to it (Pessoa9, 24/10: his
// financial Bot "fica parado" after getting spreadsheets). Reading an .xlsx needs Python with a library
// the Mac may not have, so the Bot went off installing it (a card to approve) or stalled; a CSV it reads
// at once. No package: an .xlsx is a zip of XML, read here with Node's own zlib. Anything odd (a password,
// an old .xls) is just left for the Bot as before.

import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { dirname, join, basename } from "node:path";

/** The files inside a zip, by name (only what's stored or deflated: what an .xlsx uses). */
export function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  // The end of the central directory: its signature, searched from the end (a comment may follow it).
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) return out;
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  for (let n = 0; n < count && buf.readUInt32LE(at) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    try { if (method === 0) out.set(name, data); else if (method === 8) out.set(name, inflateRawSync(data)); } catch { /* one broken part */ }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, "&");
const csvCell = (v: string) => /[",\n\r;]/.test(v) ? `"${v.replace(/"/g, "\"\"")}"` : v;
/** "AB12" → column 27 (0-based 27). */
const column = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

export type Tab = { name: string; rows: string[][] };

/** The tabs of an .xlsx with their cells as text (formulas as their last value), or null when it isn't one. */
export function readXlsx(buf: Buffer, maxRows = 200_000): Tab[] | null {
  const zip = unzip(buf);
  const wb = zip.get("xl/workbook.xml")?.toString("utf8");
  if (!wb) return null;
  const rels = zip.get("xl/_rels/workbook.xml.rels")?.toString("utf8") ?? "";
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1], t = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && t) target.set(id, t.replace(/^\/?(xl\/)?/, "xl/"));
  }
  const shared: string[] = [];
  for (const si of (zip.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(unxml([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  }
  const tabs: Tab[] = [];
  for (const s of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unxml(/name="([^"]*)"/.exec(s[0])?.[1] ?? `Aba ${tabs.length + 1}`);
    const rid = /r:id="([^"]+)"/.exec(s[0])?.[1];
    const xml = zip.get(rid ? target.get(rid) ?? "" : "")?.toString("utf8");
    if (!xml) continue;
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= maxRows) break;
      const row: string[] = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], body = c[2] ?? "";
        const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const type = /t="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let text = "";
        if (type === "s" && v !== undefined) text = shared[Number(v)] ?? "";
        else if (type === "inlineStr") text = unxml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
        else if (type === "b" && v !== undefined) text = v === "1" ? "VERDADEIRO" : "FALSO";
        else if (v !== undefined) text = unxml(v);
        const col = ref ? column(ref) : row.length;
        while (row.length < col) row.push("");
        row[col] = text;
      }
      rows.push(row);
    }
    // Trailing empty rows (formatted but blank) say nothing.
    while (rows.length && rows[rows.length - 1].every((x) => !x)) rows.pop();
    tabs.push({ name, rows });
  }
  return tabs;
}

/**
 * Next to an attached .xlsx, one CSV per tab ("Vendas.xlsx" → "Vendas - Janeiro.csv"), and the line the
 * Bot reads about them. Already there (the same file sent again): kept. Nothing for anything else.
 */
export function spreadsheetNote(path: string): string {
  if (!/\.xlsx$/i.test(path) || !existsSync(path)) return "";
  try {
    if (statSync(path).size > 60 * 1024 * 1024) return "";
    const tabs = readXlsx(readFileSync(path));
    if (!tabs?.length) return "";
    const base = basename(path).replace(/\.xlsx$/i, "");
    const made: string[] = [];
    for (const t of tabs.slice(0, 20)) {
      if (!t.rows.length) continue;
      const file = `${base}${tabs.length > 1 ? ` - ${t.name.replace(/[/\\:*?"<>|]/g, "_").slice(0, 60)}` : ""}.csv`;
      writeFileSync(join(dirname(path), file), t.rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n");
      made.push(`${file} (${t.rows.length} linhas)`);
    }
    return made.length ? `\n  Já em CSV, ao lado (leia estes; não precisa instalar nada para abrir a planilha): ${made.join(", ")}` : "";
  } catch { return ""; }
}
