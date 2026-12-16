// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Apresentações (Grok Bot 0.68.1, Alex 26/10): three styles to pick from, then a real .pptx with the text editable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, type Bot } from "../src/store.ts";
import { makeSlides, pptx, styleOf, slideBoxes, cleanSlides, zip, imageSize } from "../src/slides.ts";

/** The files in a zip, read back from its central directory. */
function unzip(b: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let at = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = b.readUInt16LE(at + 10);
  let p = b.readUInt32LE(at + 16);
  for (let i = 0; i < count; i++) {
    const size = b.readUInt32LE(p + 20), nameLen = b.readUInt16LE(p + 28), extra = b.readUInt16LE(p + 30), comment = b.readUInt16LE(p + 32), local = b.readUInt32LE(p + 42);
    const name = b.toString("utf8", p + 46, p + 46 + nameLen);
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    out.set(name, inflateRawSync(b.subarray(start, start + size)).toString("utf8"));
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNk+M9Qz0AEYBxVSF8IAEjGBEkAAAAASUVORK5CYII=", "base64");

test("a zip anyone can read back", () => {
  const files = unzip(zip([{ name: "a.txt", data: Buffer.from("olá") }, { name: "b/c.xml", data: Buffer.from("<x/>") }]));
  assert.deepEqual([...files], [["a.txt", "olá"], ["b/c.xml", "<x/>"]]);
});

test("the .pptx has every part, a slide per slide, the text as text and the picture inside", () => {
  const dir = mkdtempSync(join(tmpdir(), "slides-"));
  writeFileSync(join(dir, "foto.png"), PNG_1x1);
  assert.deepEqual(imageSize(join(dir, "foto.png")), { w: 2, h: 1 });
  const files = unzip(pptx("Q3 & mais", [
    { layout: "title", title: "Bots <no> Brasil", subtitle: "Terceiro trimestre" },
    { layout: "bullets", title: "O que mudou", bullets: ["Tópicos", "OpenRouter"] },
    { layout: "image", title: "A foto", image: join(dir, "foto.png") },
  ], styleOf("escuro")));
  for (const part of ["[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml", "ppt/slideMasters/slideMaster1.xml", "ppt/slideLayouts/slideLayout1.xml", "ppt/theme/theme1.xml", "ppt/slides/slide3.xml", "ppt/media/image1.png"])
    assert.ok(files.has(part), part);
  assert.equal([...files.keys()][0], "[Content_Types].xml");
  assert.match(files.get("ppt/slides/slide1.xml")!, /<a:t>Bots &lt;no&gt; Brasil<\/a:t>/);
  assert.match(files.get("ppt/slides/slide1.xml")!, /srgbClr val="111214"/, "the dark background");
  assert.match(files.get("ppt/slides/slide2.xml")!, /<a:buChar char="•"\/>.*<a:t>Tópicos<\/a:t>/s);
  assert.match(files.get("ppt/slides/_rels/slide3.xml.rels")!, /Target="..\/media\/image1.png"/);
  assert.match(files.get("docProps/core.xml")!, /<dc:title>Q3 &amp; mais<\/dc:title>/);
  assert.equal((files.get("ppt/presentation.xml")!.match(/<p:sldId /g) ?? []).length, 3);
});

test("a picture keeps its shape inside its frame, and a missing one is left out and said", () => {
  const boxes = slideBoxes({ layout: "image", image: "/x.png" }, styleOf("claro"), () => ({ w: 1000, h: 1000 }));
  const pic = boxes.find((b) => b.kind === "image")!;
  assert.equal(Math.round(pic.w), Math.round(pic.h));
  const { slides, problems } = cleanSlides([{ layout: "image", image: "nada.png" }, { layout: "????", title: "x" }], mkdtempSync(join(tmpdir(), "slides-")));
  assert.equal(slides[0].image, undefined);
  assert.match(problems[0], /nada\.png/);
  assert.equal(slides[1].layout, "bullets");
});

test("make_slides: the styles first as a picture, then the .pptx in the chat", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Iago", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as Bot;
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never) as any;
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: null, model: "auto", status: "running", error: null, started_at: null, finished_at: null } as never) as any;
  const ws = mkdtempSync(join(tmpdir(), "slides-ws-"));
  const slides = [{ layout: "title", title: "Pitch" }, { layout: "bullets", title: "Por quê", bullets: ["Rápido"] }];
  let shot: string | null = null;
  const out = await makeSlides(store, run, bot, ws, { title: "Pitch", slides, preview: true }, async (html, png) => { shot = readFileSync(html, "utf8"); writeFileSync(png, Buffer.alloc(2000)); return true; });
  assert.match(out, /ask_question/);
  assert.match(shot!, /A · Claro.*B · Escuro.*C · Cor/s);
  const done = await makeSlides(store, run, bot, ws, { title: "Pitch", slides, style: "cor", accent: "#E4572E" });
  assert.match(done, /\.pptx \(2 slides, cor\)/);
  const files = store.all("files");
  assert.deepEqual(files.map((f: any) => f.mime), ["image/png", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]);
  assert.ok(existsSync((files[1] as any).local_path));
  assert.match(unzip(readFileSync((files[1] as any).local_path)).get("ppt/slides/slide1.xml")!, /srgbClr val="E4572E"/, "their color as the background");
  assert.match(await makeSlides(store, run, bot, ws, { title: "x", slides: [], preview: true }), /needs a title and the slides/);
});
