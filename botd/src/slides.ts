// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Apresentações (Grok Bot 0.68.1, Alex 26/10): o Bot monta os slides com você. Primeiro mostra os primeiros slides
// em três estilos numa imagem (claro, escuro, cor) para você escolher; depois entrega um PowerPoint (.pptx) de
// verdade, com o texto editável, que abre no PowerPoint, no Keynote e no Google Slides (Arquivo › Importar).
// Sem pacote novo: o .pptx é um zip de XML, montado aqui com o zlib do Node. (Um pacote novo mudaria o
// package-lock, e o agente só se atualiza sozinho enquanto o lock é o mesmo do app: agent-update.ts.)
// As caixas de cada slide (slideBoxes) servem às duas coisas, então a prévia é o que o arquivo mostra.
import { deflateRawSync, crc32 } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import type { DataLayer, Run, Bot, Message } from "./store.ts";
import { OS } from "./platform.ts";
import { chromeBinary } from "./pdf.ts";

export { SLIDES_RULE } from "./slides-text.ts";

// ── the slides ───────────────────────────────────────────────────────────────

export type Layout = "title" | "section" | "bullets" | "two" | "quote" | "number" | "image";
export type Slide = { layout: Layout; title?: string; subtitle?: string; bullets?: string[]; left_title?: string; left?: string[];
  right_title?: string; right?: string[]; quote?: string; by?: string; number?: string; label?: string; text?: string; image?: string; caption?: string };
export type StyleName = "claro" | "escuro" | "cor";
export type Style = { name: StyleName; bg: string; text: string; muted: string; accent: string };

export function styleOf(name: StyleName, accent?: string | null): Style {
  const a = accent && /^#?[0-9a-f]{6}$/i.test(accent) ? accent.replace("#", "").toUpperCase() : null;
  if (name === "escuro") return { name, bg: "111214", text: "F2F2F3", muted: "A3A6AD", accent: a ?? "7AA2FF" };
  if (name === "cor") return { name, bg: a ?? "2F5BD3", text: "FFFFFF", muted: "E4EAFB", accent: "FFFFFF" };
  return { name: "claro", bg: "FFFFFF", text: "16181D", muted: "5B5F68", accent: a ?? "2F5BD3" };
}

const W = 960, H = 540, M = 64;   // points: a 16:9 slide, 13,33 x 7,5 in
type Run_ = { text: string; size: number; bold?: boolean; color: string };
export type Box =
  | { kind: "text"; x: number; y: number; w: number; h: number; paras: Run_[]; bullets?: boolean; align?: "l" | "ctr"; anchor?: "t" | "b" | "ctr"; bulletColor?: string }
  | { kind: "rect"; x: number; y: number; w: number; h: number; color: string }
  | { kind: "image"; x: number; y: number; w: number; h: number; path: string };

const lines = (s: string | undefined) => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const list = (l: string[] | undefined) => (l ?? []).map((x) => String(x).trim()).filter(Boolean).slice(0, 8);

/** What each layout puts where, in points. */
export function slideBoxes(s: Slide, st: Style, imageSize?: (path: string) => { w: number; h: number } | null): Box[] {
  const t = (x: number, y: number, w: number, h: number, text: string | undefined, size: number, color: string, more: Partial<Extract<Box, { kind: "text" }>> = {}, bold = false): Box[] =>
    lines(text).length ? [{ kind: "text", x, y, w, h, paras: lines(text).map((l) => ({ text: l, size, bold, color })), ...more }] : [];
  const bullets = (x: number, y: number, w: number, h: number, items: string[], size: number): Box[] =>
    items.length ? [{ kind: "text", x, y, w, h, bullets: true, bulletColor: st.accent, paras: items.map((l) => ({ text: l, size, color: st.text })) }] : [];
  const head = (size = 34): Box[] => t(M, 48, W - 2 * M, 84, s.title, size, st.text, { anchor: "b" }, true);
  switch (s.layout) {
    case "title":
      // The title sits on the subtitle (anchored at its bottom), one line or two; the mark goes in the corner.
      return [{ kind: "rect", x: M, y: M, w: 56, h: 6, color: st.accent }, ...t(M, 140, W - 2 * M, 222, s.title, 54, st.text, { anchor: "b" }, true),
        ...t(M, 378, W - 2 * M, 90, s.subtitle, 22, st.muted)];
    case "section":
      return [...t(M, 170, W - 2 * M, 34, s.label ?? s.number, 20, st.accent, {}, true), ...t(M, 206, W - 2 * M, 170, s.title, 48, st.text, {}, true),
        ...t(M, 380, W - 2 * M, 80, s.subtitle, 22, st.muted)];
    case "bullets":
      return [...head(), ...bullets(M, 152, W - 2 * M, 340, list(s.bullets), 22)];
    case "two": {
      const cw = (W - 2 * M - 32) / 2;
      return [...head(), ...t(M, 150, cw, 34, s.left_title, 20, st.accent, {}, true), ...bullets(M, 192, cw, 300, list(s.left), 20),
        ...t(M + cw + 32, 150, cw, 34, s.right_title, 20, st.accent, {}, true), ...bullets(M + cw + 32, 192, cw, 300, list(s.right), 20)];
    }
    case "quote":
      return [{ kind: "rect", x: 96, y: 130, w: 6, h: 230, color: st.accent }, ...t(124, 130, W - 220, 230, s.quote ? `“${s.quote.replace(/^["“]|["”]$/g, "")}”` : "", 34, st.text, { anchor: "ctr" }, true),
        ...t(124, 380, W - 220, 40, s.by ? `— ${s.by}` : "", 18, st.muted)];
    case "number":
      return [...t(M, 110, W - 2 * M, 200, s.number, 120, st.accent, { anchor: "b" }, true), ...t(M, 320, W - 2 * M, 60, s.label ?? s.title, 28, st.text, {}, true),
        ...t(M, 386, W - 2 * M, 110, s.text, 20, st.muted)];
    case "image": {
      const top = s.title ? 128 : M, bottom = s.caption ? 492 : H - M;
      const frame = { x: M, y: top, w: W - 2 * M, h: bottom - top - 8 };
      const size = s.image ? imageSize?.(s.image) : null;
      let pic: Box[] = [];
      if (s.image && size) {
        const k = Math.min(frame.w / size.w, frame.h / size.h);
        const w = size.w * k, h = size.h * k;
        pic = [{ kind: "image", x: frame.x + (frame.w - w) / 2, y: frame.y + (frame.h - h) / 2, w, h, path: s.image }];
      }
      return [...(s.title ? head(30) : []), ...pic, ...t(M, 496, W - 2 * M, 30, s.caption, 14, st.muted, { align: "ctr" })];
    }
  }
}

/** A png or jpg's size in pixels, from its header. */
export function imageSize(path: string): { w: number; h: number } | null {
  try {
    const b = readFileSync(path);
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i + 9 < b.length;) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1], len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
  } catch { /* not there */ }
  return null;
}

// ── the .pptx ────────────────────────────────────────────────────────────────

/** A zip, deflated, from names and contents (the order kept: [Content_Types].xml first). */
export function zip(files: Array<{ name: string; data: Buffer }>): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8"), packed = deflateRawSync(f.data), crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(0, 12); dir.writeUInt32LE(crc, 16); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(f.data.length, 24);
    dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(dir, name);
    offset += 30 + name.length + packed.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const EMU = 12700;
const e = (pt: number) => Math.round(pt * EMU);
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (items: Array<[string, string, string]>) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
/** Helvetica Neue reads well on a Mac (Keynote, PowerPoint); on Windows, Segoe UI. */
const FONT = OS === "mac" ? "Helvetica Neue" : "Segoe UI";

function shapeXml(b: Box, id: number, imageRel: (path: string) => string): string {
  const xfrm = `<a:xfrm><a:off x="${e(b.x)}" y="${e(b.y)}"/><a:ext cx="${e(b.w)}" cy="${e(b.h)}"/></a:xfrm>`;
  if (b.kind === "rect") return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Detalhe ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${b.color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  if (b.kind === "image") return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Imagem ${id}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${imageRel(b.path)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  const paras = b.paras.map((r) => {
    const ppr = b.bullets
      ? `<a:pPr marL="${e(r.size * 1.2)}" indent="-${e(r.size * 1.2)}"><a:spcBef><a:spcPts val="${Math.round(r.size * 50)}"/></a:spcBef><a:buClr><a:srgbClr val="${b.bulletColor ?? r.color}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>`
      : `<a:pPr algn="${b.align ?? "l"}"><a:lnSpc><a:spcPct val="${r.size >= 40 ? 95000 : 110000}"/></a:lnSpc><a:buNone/></a:pPr>`;
    return `<a:p>${ppr}<a:r><a:rPr lang="pt-BR" sz="${Math.round(r.size * 100)}"${r.bold ? ' b="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${r.color}"/></a:solidFill><a:latin typeface="${FONT}"/><a:cs typeface="${FONT}"/></a:rPr><a:t>${esc(r.text)}</a:t></a:r></a:p>`;
  }).join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Texto ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${b.anchor ?? "t"}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

const THEME = (st: Style) => `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Bots"><a:themeElements>` +
  `<a:clrScheme name="Bots"><a:dk1><a:srgbClr val="${st.name === "claro" ? st.text : "000000"}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="16181D"/></a:dk2><a:lt2><a:srgbClr val="F2F2F3"/></a:lt2>` +
  `<a:accent1><a:srgbClr val="${st.accent === "FFFFFF" ? st.bg : st.accent}"/></a:accent1><a:accent2><a:srgbClr val="38BDF8"/></a:accent2><a:accent3><a:srgbClr val="4ADE80"/></a:accent3><a:accent4><a:srgbClr val="FBBF24"/></a:accent4><a:accent5><a:srgbClr val="F472B6"/></a:accent5><a:accent6><a:srgbClr val="A78BFA"/></a:accent6>` +
  `<a:hlink><a:srgbClr val="2F5BD3"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>` +
  `<a:fontScheme name="Bots"><a:majorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
  `<a:fmtScheme name="Bots"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>` +
  `<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>` +
  `<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>` +
  `<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>` +
  `</a:themeElements></a:theme>`;

/** The whole presentation as a .pptx file's bytes. */
export function pptx(title: string, slides: Slide[], st: Style, size: (path: string) => { w: number; h: number } | null = imageSize): Buffer {
  const files: Array<{ name: string; data: Buffer }> = [];
  const add = (name: string, text: string) => files.push({ name, data: Buffer.from(text, "utf8") });
  const media: Array<{ name: string; path: string }> = [];
  const slideXml = slides.map((s, i) => {
    const used: Array<[string, string, string]> = [["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"]];
    const imageRel = (path: string) => {
      const ext = extname(path).toLowerCase() === ".png" ? "png" : "jpeg";
      const name = `image${media.length + 1}.${ext}`;
      media.push({ name, path });
      const id = `rId${used.length + 1}`;
      used.push([id, `${REL}/image`, `../media/${name}`]);
      return id;
    };
    const shapes = slideBoxes(s, st, size).map((b, k) => shapeXml(b, k + 2, imageRel)).join("");
    add(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(used));
    return `${XML}<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${st.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  });
  const types = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
    `<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>` +
    `<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
    `<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/><Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/><Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>` +
    slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("") +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const out: Array<{ name: string; data: Buffer }> = [];
  const put = (name: string, text: string) => out.push({ name, data: Buffer.from(text, "utf8") });
  put("[Content_Types].xml", types);
  put("_rels/.rels", rels([["rId1", `${REL}/officeDocument`, "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"], ["rId3", `${REL}/extended-properties`, "docProps/app.xml"]]));
  put("docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Bots</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, "Z")}</dcterms:created></cp:coreProperties>`);
  put("docProps/app.xml", `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Bots</Application><Slides>${slides.length}</Slides></Properties>`);
  put("ppt/presentation.xml", `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 6}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${e(W)}" cy="${e(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  put("ppt/_rels/presentation.xml.rels", rels([["rId1", `${REL}/slideMaster`, "slideMasters/slideMaster1.xml"], ["rId2", `${REL}/theme`, "theme/theme1.xml"], ["rId3", `${REL}/presProps`, "presProps.xml"], ["rId4", `${REL}/viewProps`, "viewProps.xml"], ["rId5", `${REL}/tableStyles`, "tableStyles.xml"],
    ...slides.map((_, i): [string, string, string] => [`rId${i + 6}`, `${REL}/slide`, `slides/slide${i + 1}.xml`])]));
  put("ppt/presProps.xml", `${XML}<p:presentationPr ${NS}/>`);
  put("ppt/viewProps.xml", `${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`);
  put("ppt/tableStyles.xml", `${XML}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`);
  put("ppt/theme/theme1.xml", THEME(st));
  put("ppt/slideMasters/slideMaster1.xml", `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${st.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`);
  put("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"], ["rId2", `${REL}/theme`, "../theme/theme1.xml"]]));
  put("ppt/slideLayouts/slideLayout1.xml", `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Em branco"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  put("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", `${REL}/slideMaster`, "../slideMasters/slideMaster1.xml"]]));
  slideXml.forEach((x, i) => put(`ppt/slides/slide${i + 1}.xml`, x));
  out.push(...files);
  for (const m of media) out.push({ name: `ppt/media/${m.name}`, data: readFileSync(m.path) });
  return zip(out);
}

// ── the preview: the first slides in the three styles ───────────────────────

const hesc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One slide as HTML, from the same boxes (positions in % of the slide, sizes in cqw so it scales). */
export function slideHtml(s: Slide, st: Style): string {
  const pct = (v: number, of: number) => `${(v / of * 100).toFixed(3)}%`;
  const fs = (pt: number) => `${(pt / W * 100).toFixed(3)}cqw`;
  const boxes = slideBoxes(s, st, imageSize).map((b) => {
    const pos = `left:${pct(b.x, W)};top:${pct(b.y, H)};width:${pct(b.w, W)};height:${pct(b.h, H)}`;
    if (b.kind === "rect") return `<div style="position:absolute;${pos};background:#${b.color}"></div>`;
    if (b.kind === "image") return `<img style="position:absolute;${pos};object-fit:contain" src="${hesc(pathToFileURL(b.path).href)}">`;
    const just = b.anchor === "b" ? "flex-end" : b.anchor === "ctr" ? "center" : "flex-start";
    const paras = b.paras.map((r) => `<div style="font-size:${fs(r.size)};font-weight:${r.bold ? 700 : 400};color:#${r.color};line-height:${r.size >= 40 ? 1.02 : 1.25};${b.bullets ? `padding-left:${fs(r.size * 1.2)};text-indent:-${fs(r.size * 1.2)};margin-top:${fs(r.size * 0.5)}` : ""}">${b.bullets ? `<span style="color:#${b.bulletColor};display:inline-block;width:${fs(r.size * 1.2)};text-indent:0">•</span>` : ""}${hesc(r.text)}</div>`).join("");
    return `<div style="position:absolute;${pos};display:flex;flex-direction:column;justify-content:${just};text-align:${b.align === "ctr" ? "center" : "left"};overflow:hidden">${paras}</div>`;
  }).join("");
  return `<div class="slide" style="background:#${st.bg}">${boxes}</div>`;
}

export function previewHtml(slides: Slide[]): string {
  const pick = slides.slice(0, 2);
  const cols = (["claro", "escuro", "cor"] as const).map((n, i) => `<div class="col"><div class="tag">${"ABC"[i]} · ${n[0].toUpperCase() + n.slice(1)}</div>${pick.map((s) => slideHtml(s, styleOf(n))).join("")}</div>`).join("");
  return `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:#e9eaed;font-family:"${FONT}",-apple-system,"Segoe UI",sans-serif}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;padding:22px}
.col{display:flex;flex-direction:column;gap:14px}
.tag{font:600 17px/1 "${FONT}",-apple-system,"Segoe UI",sans-serif;color:#16181d}
.slide{position:relative;aspect-ratio:16/9;container-type:inline-size;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.18)}
</style><div class="grid">${cols}</div>`;
}

/** A page's picture with a browser in headless mode (as printWithChrome). */
export function screenshotWithChrome(bin: string, htmlPath: string, pngPath: string, size: [number, number], timeoutMs = 60_000): Promise<boolean> {
  const profile = mkdtempSync(join(tmpdir(), "bots-slides-"));
  return new Promise((resolve) => {
    const child = spawn(bin, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--force-device-scale-factor=1",
      "--allow-file-access-from-files", `--user-data-dir=${profile}`, `--window-size=${size[0]},${size[1]}`, `--screenshot=${pngPath}`, pathToFileURL(htmlPath).href], { stdio: "ignore" });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    const done = () => { clearTimeout(timer); try { rmSync(profile, { recursive: true, force: true }); } catch {} resolve(existsSync(pngPath) && statSync(pngPath).size > 1000); };
    child.on("exit", done);
    child.on("error", done);
  });
}
export type Shooter = (htmlPath: string, pngPath: string, size: [number, number]) => Promise<boolean>;
const defaultShooter: Shooter = async (h, p, size) => { const bin = chromeBinary(); return !!bin && screenshotWithChrome(bin, h, p, size); };

// ── make_slides ──────────────────────────────────────────────────────────────

const LAYOUTS = new Set<Layout>(["title", "section", "bullets", "two", "quote", "number", "image"]);
const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "apresentacao";
const str = (v: unknown, max: number) => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
const strs = (v: unknown) => Array.isArray(v) ? v.map((x) => str(x, 200)).filter((x): x is string => !!x).slice(0, 8) : undefined;

/** The Bot's slides, checked: known layouts, short texts, pictures that exist in its folder. */
export function cleanSlides(raw: unknown, workspace: string): { slides: Slide[]; problems: string[] } {
  const problems: string[] = [];
  const slides: Slide[] = [];
  for (const [i, r] of (Array.isArray(raw) ? raw : []).slice(0, 40).entries()) {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const layout = LAYOUTS.has(o.layout as Layout) ? o.layout as Layout : "bullets";
    let image = str(o.image, 400);
    if (image) {
      const path = image.replace(/^\/workspace(?=\/)/, workspace);
      const full = path.startsWith("/") || /^[a-z]:\\/i.test(path) ? path : join(workspace, path);
      if (![".png", ".jpg", ".jpeg"].includes(extname(full).toLowerCase()) || !imageSize(full)) { problems.push(`slide ${i + 1}: the image ${image} isn't a png or jpg in your folder`); image = undefined; }
      else image = full;
    }
    slides.push({ layout, title: str(o.title, 140), subtitle: str(o.subtitle, 240), bullets: strs(o.bullets), left_title: str(o.left_title, 80), left: strs(o.left),
      right_title: str(o.right_title, 80), right: strs(o.right), quote: str(o.quote, 300), by: str(o.by, 120), number: str(o.number, 16), label: str(o.label, 120),
      text: str(o.text, 300), image, caption: str(o.caption, 160) });
  }
  return { slides, problems };
}

function postFile(store: DataLayer, run: Run, bot: Bot, path: string, name: string, mime: string): void {
  const size = statSync(path).size;
  const msg = store.insert("messages", {
    conversation_id: run.conversation_id, author_kind: "bot", author_bot_id: bot.id, kind: "file", body: name, payload: {}, status: "done", client_id: null,
  } as never) as Message;
  const file = store.insert("files", {
    bot_id: bot.id, conversation_id: run.conversation_id, message_id: msg.id, origin: "bot_output", name, mime, size_bytes: size, local_path: path,
  } as never) as { id: string };
  store.update("messages", msg.id, { payload: { file_id: file.id, name, mime, size_bytes: size } });
}

export async function makeSlides(store: DataLayer, run: Run, bot: Bot, workspace: string,
  input: { title?: unknown; slides?: unknown; style?: unknown; accent?: unknown; preview?: unknown; file_name?: unknown }, shoot: Shooter = defaultShooter): Promise<string> {
  const title = str(input.title, 140);
  const { slides, problems } = cleanSlides(input.slides, workspace);
  if (!title || !slides.length) return "make_slides needs a title and the slides.";
  const dir = join(workspace, "apresentacoes");
  mkdirSync(dir, { recursive: true });
  const base = `${slug(str(input.file_name, 80) ?? title)}-${new Date().toISOString().slice(0, 10)}`;
  const note = problems.length ? ` Left out: ${problems.join("; ")}.` : "";
  if (input.preview === true) {
    const htmlPath = join(dir, `${base}-estilos.html`), pngPath = join(dir, `${base}-estilos.png`);
    writeFileSync(htmlPath, previewHtml(slides));
    const rows = Math.min(2, slides.length);
    const ok = await shoot(htmlPath, pngPath, [1500, Math.round(22 + rows * (17 + 14 + ((1500 - 88) / 3) * 9 / 16 + 14) + 22)]).catch(() => false);
    rmSync(htmlPath, { force: true });
    if (!ok) return "No browser here could draw the styles. Ask the user with ask_question which style they want: A Claro (white), B Escuro (dark), C Cor (their color). Then call make_slides with it." + note;
    postFile(store, run, bot, pngPath, `apresentacoes/${base}-estilos.png`, "image/png");
    return "The user sees your first slides in three styles (A Claro, B Escuro, C Cor). Ask which one with ask_question (options: \"A · Claro\", \"B · Escuro\", \"C · Cor\"), and end your turn. Then call make_slides with that style (no preview)." + note;
  }
  const name = (["claro", "escuro", "cor"] as const).find((n) => n === input.style) ?? "claro";
  const st = styleOf(name, str(input.accent, 7));
  const path = join(dir, `${base}.pptx`);
  writeFileSync(path, pptx(title, slides, st));
  postFile(store, run, bot, path, `apresentacoes/${base}.pptx`, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  return `Sent apresentacoes/${base}.pptx (${slides.length} slides, ${name}) to the chat. It opens in PowerPoint, Keynote and Google Slides (Arquivo › Importar slides). Say so in one or two lines; offer changes.` + note;
}
