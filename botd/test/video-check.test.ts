// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// video_check: o laudo do vídeo pronto. O Vision entra por um detector falso, então nada aqui precisa do Mac,
// da rede ou do computador dos Bots; os vídeos de verdade só rodam onde há ffmpeg (senão, pulam).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseLoudness, tailAfterVoice, screenChecks, timeFromName, resolvePath, videoCheck, ffmpegBin, clock, type Detector, type Seen } from "../src/video-check.ts";
import { stepLabel } from "../src/cli-agent.ts";
import { handleRpc } from "../src/mcp-protocol.ts";

const SUMMARY = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -17.8 LUFS
    Threshold: -28.0 LUFS

  True peak:
    Peak:       -0.2 dBFS`;

test("lê o volume e o pico do resumo do ffmpeg", () => {
  assert.deepEqual(parseLoudness("t: 1 M: -20 S: -20 I: -3.0 LUFS\n" + SUMMARY), { lufs: -17.8, peak: -0.2 });
  assert.deepEqual(parseLoudness("nada"), { lufs: null, peak: null });
  assert.equal(parseLoudness(SUMMARY.replace("-17.8", "-inf")).lufs, -Infinity);
});

test("fim da fala: quanto sobra depois da última voz", () => {
  const db = (parts: [number, number][]) => Float64Array.from(parts.flatMap(([n, v]) => Array(n).fill(v)));
  // 1 s de voz, 0,5 s de fundo, 1 s de voz e 0,3 s de fundo: sobram 0,3 s
  assert.ok(Math.abs(tailAfterVoice(db([[100, -20], [50, -60], [100, -20], [30, -60]]))! - 0.3) < 0.011);
  // a voz vai até o último quadro
  assert.equal(tailAfterVoice(db([[100, -20], [50, -60], [100, -20]])), 0);
  // som sem pausa nenhuma: não dá para separar voz de fundo
  assert.equal(tailAfterVoice(db([[300, -20]])), null);
});

const frame = (t: number, faces: number[][], texts: [number[], string, number?][]): Seen =>
  ({ t, faces, texts: texts.map(([box, text, conf]) => ({ box, text, conf: conf ?? 1 })) });

test("texto em cima do rosto e encostando na borda", () => {
  const face = [0.3, 0.2, 0.7, 0.5];
  const [onFace, edge] = screenChecks([
    frame(12, [face], [[[0.35, 0.3, 0.65, 0.35], "OFERTA"]]),
    frame(12.33, [face], [[[0.35, 0.3, 0.65, 0.35], "OFERTA"]]),
    frame(20, [face], [[[0.35, 0.3, 0.65, 0.35], "OFERTA"]]),
    // logo abaixo do queixo (a caixa do rosto cresce 8%): ainda conta
    frame(30, [face], [[[0.3, 0.52, 0.7, 0.56], "LEGENDA"]]),
    // letra miúda do cenário e texto de baixa confiança não contam
    frame(31, [face], [[[0.4, 0.3, 0.5, 0.31], "placa"], [[0.35, 0.3, 0.65, 0.35], "OFERTA", 0.3]]),
    frame(40, [], [[[0.01, 0.8, 0.5, 0.85], "Compre já"]]),
  ], 1 / 3);
  assert.equal(onFace.state, "barrou");
  assert.deepEqual(onFace.points, [`${clock(12)} a ${clock(12.33)}: “OFERTA” em cima do rosto`, `${clock(20)}: “OFERTA” em cima do rosto`, `${clock(30)}: “LEGENDA” em cima do rosto`]);
  assert.equal(edge.state, "barrou");
  assert.deepEqual(edge.points, [`${clock(40)}: “Compre já” encosta na borda`]);
  const ok = screenChecks([frame(1, [face], [[[0.2, 0.7, 0.8, 0.75], "Tudo certo"]])], 1 / 3);
  assert.deepEqual(ok.map((c) => c.state), ["passou", "passou"]);
});

test("tempo do quadro pelo nome e caminhos do Bot", () => {
  assert.equal(timeFromName("quadro_12.5s.png", 0), 12.5);
  assert.equal(timeFromName("f_0012,5.jpg", 0), 12.5);
  assert.equal(timeFromName("q_0003.png", 7), 7);
  assert.equal(resolvePath("exports/v1.mp4", "/ws"), "/ws/exports/v1.mp4");
  assert.equal(resolvePath("/workspace/v1.mp4", "/ws"), "/ws/v1.mp4");
  assert.equal(resolvePath("~/Movies/v1.mp4", "/ws"), join(homedir(), "Movies/v1.mp4"));
  assert.equal(resolvePath("/Volumes/HD/v1.mov", "/ws"), "/Volumes/HD/v1.mov");
});

test("quadros antes do render, com o detector falso", async () => {
  const ws = mkdtempSync(join(tmpdir(), "vc-")), dir = join(ws, "quadros");
  spawnSync("mkdir", [dir]);
  for (const n of ["quadro_2s.png", "quadro_12.5s.png"]) writeFileSync(join(dir, n), "");
  const detect: Detector = async () => new Map([
    ["quadro_2s.png", { faces: [], texts: [] }],
    ["quadro_12.5s.png", { faces: [[0.3, 0.2, 0.7, 0.5]], texts: [{ box: [0.35, 0.3, 0.65, 0.35], text: "OFERTA", conf: 1 }] }],
  ]);
  const out = await videoCheck({ frames: "quadros" }, ws, detect);
  assert.match(out, /^2 quadros: barrou em 1\./);
  assert.match(out, /0:12,5: “OFERTA” em cima do rosto/);
  assert.match(out, /rode video_check de novo/);
  // sem o Vision (Windows): não medido, nunca passou
  assert.match(await videoCheck({ frames: "quadros" }, ws, async () => null), /nada barrou, 2 não medido/);
  assert.match(await videoCheck({ file: "nao-existe.mp4" }, ws, detect), /Não achei o vídeo/);
  writeFileSync(join(ws, "senhas.txt"), "x");
  assert.match(await videoCheck({ file: "senhas.txt" }, ws, detect), /não é um vídeo/);
});

const ff = ffmpegBin();
test("vídeos de verdade: volume, pico, formato e fim da fala", { skip: !ff && "sem ffmpeg" }, async () => {
  const ws = mkdtempSync(join(tmpdir(), "vc-"));
  // Tom ligado e desligado a cada 0,5 s, como fala com pausas; 3,3 s termina numa pausa, 3,7 s no meio do tom.
  const make = (name: string, amp: number, secs: number, size = "1080x1920") => spawnSync(ff!, ["-y", "-v", "error",
    "-f", "lavfi", "-i", `color=c=gray:s=${size}:d=${secs}`, "-f", "lavfi", "-i", `aevalsrc=${amp}*sin(2*PI*440*t)*mod(floor(t*2)\\,2):s=48000:d=${secs}`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", join(ws, name)]);
  make("alto.mp4", 0.9, 3.7);
  make("certo.mp4", 0.39, 3.3);
  make("4k.mp4", 0.39, 3.3, "2160x3840");
  const noFaces: Detector = async (dir) => new Map(spawnSync("ls", [dir]).stdout.toString().trim().split("\n").map((n) => [n, { faces: [], texts: [] }]));

  const loud = await videoCheck({ file: "alto.mp4" }, ws, noFaces);
  assert.match(loud, /^alto\.mp4: barrou em 3\./);
  assert.match(loud, /✗ Volume: -[\d,]+ LUFS \(alvo: -14 LUFS ±1\)/);
  assert.match(loud, /✗ Pico: /);
  assert.match(loud, /✗ Fim da fala: a voz ainda está no ar no último quadro/);
  assert.match(loud, /✓ Formato: 1080×1920 H264/);

  const good = await videoCheck({ file: join(ws, "certo.mp4") }, ws, noFaces);
  assert.match(good, /^certo\.mp4: passou em tudo\./, good);
  assert.match(good, /✓ Texto fora do rosto: \d+ quadros, 0 com rosto/);

  assert.match(await videoCheck({ file: "4k.mp4" }, ws, noFaces), /✗ Formato: 2160×3840 H264/);
  assert.match(await videoCheck({ file: "4k.mp4", size: "2160x3840" }, ws, noFaces), /✓ Formato: 2160×3840/);
});

test("a ferramenta aparece para o Bot e a linha de passo diz o arquivo", async () => {
  const r = await handleRpc({ id: 1, method: "tools/list" }, { post: async () => ({ ok: true, body: {} }), limited: false, google: [] }) as { result: { tools: { name: string }[] } };
  assert.ok(r.result.tools.some((t) => t.name === "video_check"));
  assert.equal(stepLabel("mcp__botd__video_check", { file: "/Users/x/exports/reels-v2.mp4" }), "Conferiu reels-v2.mp4");
  assert.equal(stepLabel("mcp__botd__video_check", { frames: "quadros" }), "Conferiu os quadros");
});
