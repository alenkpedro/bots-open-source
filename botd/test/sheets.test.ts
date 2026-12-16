// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";
import { readXlsx, spreadsheetNote } from "../src/sheets.ts";

/** A zip with these files, the way Excel writes an .xlsx (deflated). */
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflateRawSync(raw), n = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw) >>> 0, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw) >>> 0, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    locals.push(h, n, data); centrals.push(c, n); at += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}
const XLSX = zip({
  "xl/workbook.xml": `<workbook><sheets><sheet name="Janeiro" sheetId="1" r:id="rId1"/><sheet name="Resumo &amp; total" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst><si><t>Data</t></si><si><t>Descrição</t></si><si><t>Valor</t></si><si><r><t>Aluguel, </t></r><r><t>"sala"</t></r></si></sst>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>` +
    `<row r="2"><c r="A2"><v>45580</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><f>SUM(X1)</f><v>-1500.5</v></c></row>` +
    `<row r="3"><c r="C3"><v>10</v></c></row><row r="4"/></sheetData></worksheet>`,
  "xl/worksheets/sheet2.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Total</t></is></c><c r="B1" t="b"><v>1</v></c></row></sheetData></worksheet>`,
});

test("an .xlsx reads as its tabs: shared and inline text, numbers, formulas by their value, empty cells in place", () => {
  const tabs = readXlsx(XLSX)!;
  assert.deepEqual(tabs.map((t) => t.name), ["Janeiro", "Resumo & total"]);
  assert.deepEqual(tabs[0].rows, [["Data", "Descrição", "Valor"], ["45580", "Aluguel, \"sala\"", "-1500.5"], ["", "", "10"]]);
  assert.deepEqual(tabs[1].rows, [["Total", "VERDADEIRO"]]);
  assert.equal(readXlsx(Buffer.from("não é zip")), null);
});

test("an attached spreadsheet arrives as one CSV per tab, and the Bot is told to read those (Pessoa9, 24/10)", () => {
  const dir = mkdtempSync(join(tmpdir(), "sheets-"));
  writeFileSync(join(dir, "Finanças.xlsx"), XLSX);
  const note = spreadsheetNote(join(dir, "Finanças.xlsx"));
  assert.match(note, /Finanças - Janeiro\.csv \(3 linhas\), Finanças - Resumo & total\.csv \(1 linhas\)/);
  assert.equal(readFileSync(join(dir, "Finanças - Janeiro.csv"), "utf8"), "Data,Descrição,Valor\n45580,\"Aluguel, \"\"sala\"\"\",-1500.5\n,,10\n");
  assert.equal(spreadsheetNote(join(dir, "nota.pdf")), "");
});
