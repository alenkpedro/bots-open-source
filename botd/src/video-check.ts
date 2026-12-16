// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// video_check: o Bot mede o vídeo pronto antes de dizer que está pronto (Alex, 28/10, a partir dos portões do
// Moviola do Pessoa1). Nada aqui é opinião: formato, volume e pico saem do ffmpeg; texto em cima do rosto e texto
// encostando na borda, do Vision da Apple quadro a quadro (pelo osascript, sem programa para compilar); fala
// cortada no fim, da energia do áudio. O que não dá para medir sai "não medido", nunca "passou".
// Com `frames` (uma pasta de quadros parados), só rosto e borda: para conferir antes de renderizar.

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { findProgram } from "./platform.ts";

export { VIDEO_CHECK_DESCRIPTION, VIDEO_RULE } from "./video-check-text.ts";

const LUFS = -14, LUFS_TOL = 1, PEAK_MAX = -1;
const MARGIN = 0.04;        // texto a menos de 4% da borda (43 px em 1080) encosta nela
const CHIN = 0.08;          // o Vision corta o rosto no queixo; a barba desce uns 8% da altura (medido pelo Pessoa1)
const FULL_HD = [[1920, 1080], [1080, 1920]];
const HOP = 0.01;           // energia a cada 10 ms
const VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi|mxf)$/i;

export type State = "passou" | "barrou" | "não medido";
export type Check = { name: string; state: State; measured: string; target: string; points?: string[] };
/** Um quadro visto pelo Vision: caixas de 0 a 1, origem em cima à esquerda, [x0, y0, x1, y1]. */
export type Seen = { t: number; faces: number[][]; texts: { box: number[]; text: string; conf: number }[] };
export type Detector = (dir: string) => Promise<Map<string, Omit<Seen, "t">> | null>;

type Probe = { width?: number; height?: number; vcodec?: string; duration: number; audio: boolean };

const run = (bin: string, args: string[], timeout = 600_000) => new Promise<{ ok: boolean; out: string; err: string; raw: Buffer }>((done) =>
  execFile(bin, args, { timeout, maxBuffer: 512 * 1024 * 1024, encoding: "buffer" }, (e, out, err) =>
    done({ ok: !e, out: out.toString("utf8"), err: err.toString("utf8"), raw: out })));

export const ffmpegBin = () => findProgram(["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"]);
const ffprobeBin = () => findProgram(["/opt/homebrew/bin/ffprobe", "/usr/local/bin/ffprobe", "ffprobe"]);

/** "1:02,4" */
export const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0").replace(".", ",")}`;
const num = (n: number, d = 1) => n.toFixed(d).replace(".", ",");

// ---------- medidas ----------

async function probe(file: string): Promise<Probe | null> {
  const bin = ffprobeBin();
  if (!bin) return null;
  const r = await run(bin, ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], 60_000);
  if (!r.ok) return null;
  const j = JSON.parse(r.out) as { streams?: Record<string, any>[]; format?: { duration?: string } };
  const v = j.streams?.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  // Vídeo de celular gravado em pé vem deitado com a rotação ao lado: vale o que aparece na tela.
  const rot = Math.abs(Number(v?.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? v?.tags?.rotate ?? 0)) % 180 === 90;
  return {
    width: v ? (rot ? v.height : v.width) : undefined, height: v ? (rot ? v.width : v.height) : undefined, vcodec: v?.codec_name,
    duration: Number(j.format?.duration ?? v?.duration ?? 0), audio: !!j.streams?.some((s) => s.codec_type === "audio"),
  };
}

/** Volume integrado (LUFS) e pico verdadeiro (dBTP) do resumo do ebur128. */
export function parseLoudness(stderr: string): { lufs: number | null; peak: number | null } {
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  const lufs = /I:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(summary)?.[1];
  const peak = /True peak:\s*Peak:\s*(-?[\d.]+|-inf)\s*dBFS/.exec(summary)?.[1];
  const val = (s?: string) => (s === undefined ? null : s === "-inf" ? -Infinity : Number(s));
  return { lufs: val(lufs), peak: val(peak) };
}

/** Energia do áudio em dB a cada 10 ms. */
async function energy(ff: string, file: string): Promise<Float64Array | null> {
  const r = await run(ff, ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"]);
  if (!r.ok || r.raw.length < 4) return null;
  const x = new Float32Array(r.raw.buffer.slice(r.raw.byteOffset, r.raw.byteOffset + Math.floor(r.raw.length / 4) * 4));
  const h = 16000 * HOP, n = Math.floor(x.length / h), db = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = i * h; k < (i + 1) * h; k++) s += x[k] * x[k];
    db[i] = 20 * Math.log10(Math.sqrt(s / h) + 1e-9);
  }
  return db;
}

const percentile = (a: Float64Array, p: number) => { const s = Array.from(a).sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]; };

/** Quanto silêncio sobra depois da última voz (s), com o limiar do Pessoa1: o fundo entre as falas, trilha incluída,
 *  mais 8 a 14 dB. null: sem voz que dê para separar do fundo. */
export function tailAfterVoice(db: Float64Array): number | null {
  if (db.length < 50) return null;
  const floor = percentile(db, 0.1), voice = percentile(db, 0.75);
  if (voice - floor < 6) return null;
  const limit = floor + Math.max(8, Math.min(14, (voice - floor) * 0.45));
  let i = db.length - 1;
  while (i >= 0 && db[i] <= limit) i--;
  return i < 0 ? null : (db.length - 1 - i) * HOP;
}

// ---------- rosto e texto ----------

// Vision pelo JavaScript do macOS: nada para instalar ou compilar. Uma linha JSON por imagem, caixas de 0 a 1 com a
// origem embaixo (a do Vision).
const VISION_JS = `ObjC.import('Vision'); ObjC.import('Foundation');
function run(argv) {
  const dir = argv[0];
  const names = ObjC.deepUnwrap($.NSFileManager.defaultManager.contentsOfDirectoryAtPathError(dir, null)).filter(n => /\\.(png|jpe?g)$/i.test(n)).sort();
  const box = (o) => { const b = o.boundingBox; return [b.origin.x, b.origin.y, b.size.width, b.size.height]; };
  const out = [];
  for (const name of names) {
    const faces = $.VNDetectFaceRectanglesRequest.alloc.init, text = $.VNRecognizeTextRequest.alloc.init;
    text.recognitionLevel = 0; text.usesLanguageCorrection = false; text.minimumTextHeight = 0.012;
    text.recognitionLanguages = $(['pt-BR', 'en-US', 'es-ES']);
    const h = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(dir + '/' + name), $({}));
    h.performRequestsError($([faces, text]), null);
    const f = [], t = [];
    for (let i = 0; i < faces.results.count; i++) f.push(box(faces.results.objectAtIndex(i)));
    for (let i = 0; i < text.results.count; i++) { const o = text.results.objectAtIndex(i), c = o.topCandidates(1).firstObject; t.push({ b: box(o), s: ObjC.unwrap(c.string), c: c.confidence }); }
    out.push(JSON.stringify({ n: name, f, t }));
  }
  return out.join('\\n');
}`;

/** Converte a caixa do Vision ([x, y, w, h], origem embaixo) para [x0, y0, x1, y1] com a origem em cima. */
const fromVision = ([x, y, w, h]: number[]) => [x, 1 - y - h, x + w, 1 - y];

export const visionDetector: Detector = async (dir) => {
  if (process.platform !== "darwin") return null;
  const tmp = mkdtempSync(join(tmpdir(), "bots-vision-"));
  try {
    const script = join(tmp, "vision.js");
    writeFileSync(script, VISION_JS);
    const r = await run("/usr/bin/osascript", ["-l", "JavaScript", script, dir], 900_000);
    if (!r.ok) return null;
    const out = new Map<string, Omit<Seen, "t">>();
    for (const line of r.out.split("\n")) {
      if (!line.trim()) continue;
      const d = JSON.parse(line) as { n: string; f: number[][]; t: { b: number[]; s: string; c: number }[] };
      out.set(d.n, { faces: d.f.map(fromVision), texts: d.t.map((x) => ({ box: fromVision(x.b), text: x.s, conf: x.c })) });
    }
    return out;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
};

/** Texto posto na edição (letreiro, legenda), não letra miúda de papel ou placa dentro do plano (regra do Pessoa1). */
const isGraphic = (t: Seen["texts"][number]) => t.conf >= 0.5 && t.box[3] - t.box[1] >= 0.018 && t.text.replace(/\W/g, "").length >= 2;
const overlaps = (a: number[], b: number[]) => Math.min(a[2], b[2]) > Math.max(a[0], b[0]) && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);

/** Juntam-se os quadros seguidos com o mesmo problema num trecho só ("0:12,0 a 0:13,3"). */
function stretches(hits: { t: number; text: string }[], gap: number, what: string): string[] {
  const out: { from: number; to: number; texts: string[] }[] = [];
  for (const h of hits) {
    const last = out.at(-1);
    if (last && h.t - last.to <= gap) { last.to = h.t; if (!last.texts.includes(h.text)) last.texts.push(h.text); }
    else out.push({ from: h.t, to: h.t, texts: [h.text] });
  }
  return out.slice(0, 12).map((s) => `${clock(s.from)}${s.to > s.from ? ` a ${clock(s.to)}` : ""}: “${s.texts.slice(0, 3).join(" / ")}” ${what}`);
}

/** Texto em cima do rosto e texto encostando na borda, nos quadros vistos. */
export function screenChecks(seen: Seen[], step: number): Check[] {
  const onFace: { t: number; text: string }[] = [], onEdge: { t: number; text: string }[] = [];
  for (const s of seen) {
    const graphics = s.texts.filter(isGraphic);
    for (const f of s.faces) {
      const face = [f[0], f[1], f[2], f[3] + (f[3] - f[1]) * CHIN];
      for (const t of graphics) if (overlaps(face, t.box)) onFace.push({ t: s.t, text: t.text });
    }
    for (const t of graphics) {
      const [x0, y0, x1, y1] = t.box;
      if (t.text.replace(/\W/g, "").length >= 3 && (x0 < MARGIN || y0 < MARGIN || x1 > 1 - MARGIN || y1 > 1 - MARGIN)) onEdge.push({ t: s.t, text: t.text });
    }
  }
  const withFace = seen.filter((s) => s.faces.length).length;
  const face = stretches(onFace, step * 1.5 + 0.01, "em cima do rosto"), edge = stretches(onEdge, Math.max(1, step * 1.5), "encosta na borda");
  return [
    { name: "Texto fora do rosto", state: face.length ? "barrou" : "passou", measured: face.length ? `${face.length} trecho(s) com texto no rosto` : `${seen.length} quadros, ${withFace} com rosto`, target: "nenhum texto no rosto", points: face },
    { name: "Margem", state: edge.length ? "barrou" : "passou", measured: edge.length ? `${edge.length} ponto(s)` : "tudo dentro", target: `texto a ${Math.round(MARGIN * 100)}% ou mais da borda`, points: edge },
  ];
}

/** O tempo de um quadro pelo nome ("quadro_12.5s.png", "f_0012,5.jpg"); sem tempo, a ordem. */
export function timeFromName(name: string, index: number): number {
  const m = /(\d+(?:[.,]\d+)?)\s*s(?:\b|_|\.)/i.exec(name) ?? /(\d+[.,]\d+)/.exec(name);
  return m ? Number(m[1].replace(",", ".")) : index;
}

// ---------- o laudo ----------

/** O caminho que o Bot passou: na pasta dele, em /workspace (a mesma pasta vista do computador dele) ou no Mac. */
export function resolvePath(p: string, workspace: string): string {
  const s = p.trim().replace(/^~(?=\/|$)/, homedir()).replace(/^\/workspace(?=\/|$)/, workspace);
  return isAbsolute(s) ? s : resolve(workspace, s);
}

export function report(title: string, checks: Check[]): string {
  const icon = { passou: "✓", barrou: "✗", "não medido": "?" } as const;
  const failed = checks.filter((c) => c.state === "barrou").length, unknown = checks.filter((c) => c.state === "não medido").length;
  const head = failed ? `${title}: barrou em ${failed}.` : unknown ? `${title}: nada barrou, ${unknown} não medido(s).` : `${title}: passou em tudo.`;
  const lines = checks.map((c) => `${icon[c.state]} ${c.name}: ${c.measured} (alvo: ${c.target})${c.points?.length ? "\n" + c.points.map((p) => `   - ${p}`).join("\n") : ""}`);
  const next = failed ? "\nCorrija o que barrou e rode video_check de novo no arquivo novo. Não entregue antes." : "";
  return [head, ...lines].join("\n") + next;
}

type Input = { file?: string; frames?: string; size?: string; loudness?: number };

export async function videoCheck(input: Input, workspace: string, detect: Detector = visionDetector): Promise<string> {
  if (input.frames) return checkFrames(resolvePath(input.frames, workspace), detect);
  if (!input.file) return "Passe file (o vídeo exportado) ou frames (uma pasta de quadros).";
  const file = resolvePath(input.file, workspace);
  if (!existsSync(file) || !statSync(file).isFile()) return `Não achei o vídeo: ${file}`;
  // Fora da pasta do Bot ele só lê vídeo (a pasta de exports do Premiere, um HD externo), nada mais.
  if (!VIDEO.test(file)) return `${basename(file)} não é um vídeo (.mp4, .mov, .m4v, .mkv, .webm, .avi ou .mxf).`;
  const ff = ffmpegBin();
  const p = await probe(file);
  if (!ff || !p) return ff ? `O ffprobe não abriu ${basename(file)}: não é um vídeo?` : "O ffmpeg não está neste computador (brew install ffmpeg): não dá para medir.";
  const checks: Check[] = [];

  // formato
  const wanted = /^(\d{3,5})\s*[x×]\s*(\d{3,5})$/.exec(input.size?.trim() ?? "");
  const sizes = wanted ? [[Number(wanted[1]), Number(wanted[2])]] : FULL_HD;
  const sizeTarget = wanted ? `${wanted[1]}×${wanted[2]}` : "Full HD (1920×1080 ou 1080×1920)";
  if (!p.width || !p.height) checks.push({ name: "Formato", state: "barrou", measured: "sem imagem", target: sizeTarget });
  else {
    const sizeOk = sizes.some(([w, h]) => w === p.width && h === p.height), codecOk = p.vcodec === "h264" || p.vcodec === "hevc";
    checks.push({ name: "Formato", state: sizeOk && codecOk ? "passou" : "barrou", measured: `${p.width}×${p.height} ${p.vcodec?.toUpperCase() ?? "?"}`, target: `${sizeTarget}, H.264 ou HEVC` });
  }

  // volume e pico
  const target = Number.isFinite(input.loudness) ? Number(input.loudness) : LUFS;
  if (!p.audio) {
    checks.push({ name: "Volume", state: "barrou", measured: "sem áudio", target: `${target} LUFS` });
    checks.push({ name: "Pico", state: "barrou", measured: "sem áudio", target: `até ${PEAK_MAX} dBTP` });
  } else {
    const r = await run(ff, ["-nostats", "-i", file, "-vn", "-filter_complex", "ebur128=peak=true", "-f", "null", "-"]);
    const { lufs, peak } = parseLoudness(r.err);
    checks.push(lufs === null ? { name: "Volume", state: "não medido", measured: "o ffmpeg não mediu", target: `${target} LUFS ±${LUFS_TOL}` }
      : { name: "Volume", state: Math.abs(lufs - target) <= LUFS_TOL ? "passou" : "barrou", measured: `${num(lufs)} LUFS`, target: `${target} LUFS ±${LUFS_TOL}` });
    checks.push(peak === null ? { name: "Pico", state: "não medido", measured: "o ffmpeg não mediu", target: `até ${PEAK_MAX} dBTP` }
      : { name: "Pico", state: peak <= PEAK_MAX ? "passou" : "barrou", measured: `${num(peak)} dBTP`, target: `até ${PEAK_MAX} dBTP`,
        points: peak <= PEAK_MAX ? [] : ["o AAC sobe o pico no ataque da fala: limite mais (teto -1,5 dB) e meça o arquivo final"] });
  }

  // fala cortada no fim
  const db = p.audio ? await energy(ff, file) : null;
  const tail = db ? tailAfterVoice(db) : null;
  checks.push(tail === null ? { name: "Fim da fala", state: "não medido", measured: p.audio ? "não deu para separar a voz do fundo" : "sem áudio", target: "a voz termina antes do último quadro" }
    : { name: "Fim da fala", state: tail >= 0.15 ? "passou" : "barrou", measured: tail >= 0.15 ? `${num(tail, 2)} s depois da última voz` : "a voz ainda está no ar no último quadro", target: "pelo menos 0,15 s depois da última voz" });

  // rosto e borda, 3 quadros por segundo (no máximo 600)
  if (p.width) {
    const fps = Math.min(3, 600 / Math.max(1, p.duration));
    const dir = mkdtempSync(join(tmpdir(), "bots-quadros-"));
    try {
      const ok = (await run(ff, ["-v", "error", "-i", file, "-vf", `fps=${fps},scale=540:-2`, "-q:v", "3", join(dir, "q_%05d.jpg")])).ok;
      const found = ok ? await detect(dir) : null;
      if (!found) checks.push(...screenUnknown(process.platform === "darwin" ? "o Vision não rodou" : "só no Mac (Vision da Apple)"));
      else checks.push(...screenChecks([...found].map(([name, s]) => ({ ...s, t: (Number(/(\d+)/.exec(name)?.[1] ?? 1) - 1) / fps })).sort((a, b) => a.t - b.t), 1 / fps));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  return report(basename(file), checks);
}

const screenUnknown = (why: string): Check[] => [
  { name: "Texto fora do rosto", state: "não medido", measured: why, target: "nenhum texto no rosto" },
  { name: "Margem", state: "não medido", measured: why, target: `texto a ${Math.round(MARGIN * 100)}% ou mais da borda` },
];

async function checkFrames(dir: string, detect: Detector): Promise<string> {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return `Não achei a pasta de quadros: ${dir}`;
  const names = readdirSync(dir).filter((n) => /\.(png|jpe?g)$/i.test(extname(n))).sort();
  if (!names.length) return `Nenhum .png ou .jpg em ${dir}`;
  const found = await detect(dir);
  if (!found) return report(`${names.length} quadros`, screenUnknown(process.platform === "darwin" ? "o Vision não rodou" : "só no Mac (Vision da Apple)"));
  const seen = names.flatMap((n, i) => { const s = found.get(n); return s ? [{ ...s, t: timeFromName(n, i) }] : []; }).sort((a, b) => a.t - b.t);
  return report(`${names.length} quadros`, screenChecks(seen, 0.5));
}
