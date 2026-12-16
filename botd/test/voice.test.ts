// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Run } from "../src/store.ts";
import { speakable, takeSentences, speakRun, speakStream, useCloudVoice, forgetPhonon, callOf, callVoice, toneFor, splitTone, wav, voiceParts, BASE_TONE, type CallChunk } from "../src/voice.ts";

// A stand-in voice: the "sound" is the text itself (padded to whole 16-bit samples).
const pcmOf = (t: string) => { const b = Buffer.from(t); return b.length % 2 ? Buffer.concat([b, Buffer.from(" ")]) : b; };
const said = (c: CallChunk) => Buffer.from(c.mp3!, "base64").toString().trim();

test("speakable drops markdown, links, code and emoji", () => {
  assert.equal(speakable("**Pronto!** Veja [o relatório](https://x.com/a) e `npm test` 🎉"), "Pronto! Veja o relatório e npm test");
  assert.equal(speakable("- primeiro\n- segundo"), "primeiro segundo");
});

test("sentences come out as soon as they end; short ones wait for company", () => {
  assert.deepEqual(takeSentences("Oi. Terminei o resumo dos e-mails de hoje. Tem duas", false),
    { sentences: ["Oi.", "Terminei o resumo dos e-mails de hoje."], rest: "Tem duas" }, "the first one alone, however short");
  assert.deepEqual(takeSentences("Tem duas coisas", true), { sentences: ["Tem duas coisas"], rest: "" });
});

test("a long first sentence starts speaking at its first comma, the same way as the reply grows", () => {
  assert.deepEqual(takeSentences("Deixa eu ver a sua agenda de amanhã,", false), { sentences: [], rest: "Deixa eu ver a sua agenda de amanhã," });
  assert.deepEqual(takeSentences("Deixa eu ver a sua agenda de amanhã, um", false),
    { sentences: ["Deixa eu ver a sua agenda de amanhã,"], rest: " um" });
  assert.deepEqual(takeSentences("Deixa eu ver a sua agenda de amanhã, um segundo. Você tem três reuniões.", true),
    { sentences: ["Deixa eu ver a sua agenda de amanhã,", "um segundo. Você tem três reuniões."], rest: "" });
  // A comma near the start ("Claro, …") waits for the sentence to end.
  assert.deepEqual(takeSentences("Claro, vou olhar a agenda", false), { sentences: [], rest: "Claro, vou olhar a agenda" });
  // Only the first sentence is cut.
  assert.deepEqual(takeSentences("Pronto. Mandei o relatório para o Alex, a Ana e o João", false),
    { sentences: ["Pronto."], rest: "Mandei o relatório para o Alex, a Ana e o João" });
});

test("a call's reply is spoken in order while it streams, then done", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "Que horas são?",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-000000000001" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const call = callOf(store, run)!;
  assert.equal(call.voice, "ph_padrao");
  const sent: CallChunk[] = [];
  // The second sentence's voice is ready first: the broadcast still goes in order.
  const speak = async (text: string, _v: string, _s: number, _i: string, onPcm: (b: Buffer) => void) => { await new Promise((r) => setTimeout(r, text.startsWith("Agora") ? 30 : 1)); onPcm(pcmOf(text)); };
  const done = speakRun(store, run, call, async (ch, ev, p) => { assert.equal(ch, `call:${call.id}`); assert.equal(ev, "audio"); sent.push(p); }, speak, async (pcm) => pcm);

  const reply = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Agora são **dezenove e vinte**.", payload: {}, status: "streaming", client_id: null } as never);
  store.update("messages", reply.id, { body: "Agora são **dezenove e vinte**. Quer que eu marque um lembrete" });
  store.update("messages", reply.id, { body: "Agora são **dezenove e vinte**. Quer que eu marque um lembrete?", status: "done" });
  store.update("runs", run.id, { status: "done" });
  await done;

  assert.deepEqual(sent.map((c) => c.text), ["Agora são dezenove e vinte.", "Quer que eu marque um lembrete?", ""]);
  assert.deepEqual(sent.map((c) => c.seq), [0, 1, 2]);
  assert.equal(said(sent[0]), "Agora são dezenove e vinte.");
  assert.equal(sent.at(-1)!.done, true);
});

test("a run that didn't come from a call isn't spoken", () => {
  const store = new Store(null);
  const m = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never);
  assert.equal(callOf(store, { trigger_message_id: m.id } as Run), null);
  const bad = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: { voice_call: "../x" }, status: "done", client_id: null } as never);
  assert.equal(callOf(store, { trigger_message_id: bad.id } as Run), null);
});

test("a reply rewritten while streaming isn't spoken twice", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-000000000002" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const sent: CallChunk[] = [];
  const done = speakRun(store, run, callOf(store, run)!, async (_c, _e, p) => { sent.push(p); }, async (t, _v, _s, _i, onPcm) => { onPcm(pcmOf(t)); }, async (pcm) => pcm);
  const r = store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Consigo criar arquivos nesta pasta. Rodo", payload: {}, status: "streaming", client_id: null } as never);
  store.update("messages", r.id, { body: "Consigo  criar arquivos nesta pasta.\nRodo comandos com a sua aprovação.", status: "done" });
  store.update("runs", run.id, { status: "done" });
  await done;
  assert.deepEqual(sent.filter((c) => !c.done).map((c) => c.text), ["Consigo criar arquivos nesta pasta.", "Rodo comandos com a sua aprovação."]);
});

test("the tone comes from the Bot's mark for the reply; the mark never shows", () => {
  assert.equal(toneFor("Achei o voo que você queria!"), BASE_TONE, "an exclamation alone doesn't make it excited");
  assert.match(toneFor("Infelizmente lotou.", "acolhedor"), /gentil/);
  assert.equal(toneFor("Consegui!", "alegre"), BASE_TONE, "excited marks stay neutral");
  assert.match(toneFor("Ok.", "Sério"), /séria/, "any case, any accent");
  assert.equal(toneFor("Ok.", "eufórico"), BASE_TONE, "an unknown mark: the base tone");
  assert.deepEqual(splitTone("[tom: acolhedor] Poxa, lotou."), { tone: "acolhedor", body: "Poxa, lotou.", waiting: false });
  assert.deepEqual(splitTone("[Tom: Sério]Certo."), { tone: "serio", body: "Certo.", waiting: false });
  assert.equal(splitTone("[to").waiting, true, "maybe a mark still coming: wait");
  assert.equal(splitTone("[tom: aleg").waiting, true);
  assert.deepEqual(splitTone("Oi! [tom: alegre]"), { body: "Oi! [tom: alegre]", waiting: false }, "only at the start");
  assert.equal(splitTone("[link](x)").waiting, false);
});

test("sound goes out in pieces sized by when the app will run out: the first right away, then before what's playing ends", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-000000000003" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const sent: { c: CallChunk; at: number }[] = [];
  const tones: string[] = [];
  const second = 48000;   // bytes of one second of 24 kHz 16-bit sound
  // Four seconds of sound, half a second at a time, made a bit faster than it's spoken (0.3 s each).
  const voice = async (_t: string, _v: string, _s: number, instruct: string, onPcm: (b: Buffer) => void) => {
    tones.push(instruct);
    for (let i = 0; i < 8; i++) { await new Promise((r) => setTimeout(r, 300)); onPcm(Buffer.alloc(second / 2, i)); }
  };
  const t0 = Date.now();
  const done = speakRun(store, run, callOf(store, run)!, async (_c, _e, p) => { sent.push({ c: p, at: Date.now() - t0 }); }, voice, async (pcm) => pcm);
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Poxa, o voo das nove lotou agora há pouco.",
    payload: { tone: "acolhedor" }, status: "done", client_id: null } as never);
  store.update("runs", run.id, { status: "done" });
  await done;
  const pieces = sent.filter((s) => s.c.mp3).map((s) => ({ at: s.at, secs: Buffer.from(s.c.mp3!, "base64").length / second }));
  assert.equal(pieces[0].secs, 0.5, "the first half second goes as soon as it's made");
  assert.equal(pieces.reduce((a, p) => a + p.secs, 0), 4, "all the sound, once");
  // The app never runs dry: each piece arrives before the sound sent so far ends.
  let playEnd = 0;
  for (const p of pieces) { if (playEnd) assert.ok(p.at <= playEnd + 150, `piece at ${p.at} ms, sound ran out at ${playEnd} ms`); playEnd = Math.max(playEnd, p.at) + p.secs * 1000; }
  assert.ok(pieces.length < 8, "pieces grow when there's room (fewer seams)");
  assert.deepEqual(sent.map((s) => s.c.seq), sent.map((_, i) => i), "in order");
  assert.ok(tones.every((t) => /gentil/.test(t)), "the Bot's mark sets the tone");
  assert.ok(wav(Buffer.alloc(2)).length === 46);
});

test("a long sentence reaches the voice in parts cut at its commas", () => {
  const long = "Ah, e uma coisa: a chave do carro tá na gaveta da cozinha, do lado do micro-ondas, caso você precise sair antes de mim.";
  const parts = voiceParts(long);
  assert.ok(parts.length >= 2 && parts.every((p) => p.length <= 90), JSON.stringify(parts));
  assert.equal(parts.join(" "), long);
  assert.ok(parts[0].endsWith(","), "cut after a comma");
  assert.deepEqual(voiceParts("Pronto."), ["Pronto."]);
  const noCommas = "palavra ".repeat(20).trim();
  assert.ok(voiceParts(noCommas).every((p) => p.length <= 90 && !p.startsWith(" ")));
});

test("tone marks in the Bot's own words count too, and never show", () => {
  assert.deepEqual(splitTone("[animada] Oi, Alex!"), { tone: "animado", body: "Oi, Alex!", waiting: false });
  assert.deepEqual(splitTone("[preocupada] Poxa, Alex."), { tone: "acolhedor", body: "Poxa, Alex.", waiting: false });
  assert.deepEqual(splitTone("[tom: Séria] Certo."), { tone: "serio", body: "Certo.", waiting: false });
  assert.equal(splitTone("[anim").waiting, true);
  assert.deepEqual(splitTone("[Reclame Aqui](https://x) é um site."), { body: "[Reclame Aqui](https://x) é um site.", waiting: false }, "a link isn't a mark");
  assert.equal(splitTone("[xyz] texto").tone, undefined, "an unknown word stays as written");
});

test("a piece of sound the call's channel refuses is skipped; nothing crashes and the rest goes on", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-000000000004" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const sent: CallChunk[] = [];
  let calls = 0;
  const broadcast = async (_c: string, _e: string, p: CallChunk) => { if (p.mp3 && ++calls === 1) throw new Error("payload too large"); sent.push(p); };
  const done = speakRun(store, run, callOf(store, run)!, broadcast, async (t, _v, _s, _i, onPcm) => { onPcm(pcmOf(t)); }, async (pcm) => Buffer.concat([Buffer.from("MP3"), pcm]));
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Esta é a primeira frase, bem comprida de propósito. E esta é a segunda frase, também comprida.", payload: {}, status: "done", client_id: null } as never);
  store.update("runs", run.id, { status: "done" });
  await done;
  assert.ok(sent.some((c) => c.mp3 && Buffer.from(c.mp3, "base64").subarray(0, 3).toString() === "MP3"), "the rest went out, as MP3");
  assert.equal(sent.at(-1)!.done, true);
});

test("a voice installed before MP3 pieces: each sentence goes whole, as MP3, like before (not a silent WAV)", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-000000000005" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const sent: CallChunk[] = [];
  const streamed: string[] = [];
  const done = speakRun(store, run, callOf(store, run)!, async (_c, _e, p) => { sent.push(p); },
    async (t) => { streamed.push(t); }, async () => null, async (t) => new TextEncoder().encode(`MP3:${t}`));
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "Achei o voo que você queria para sexta.", payload: {}, status: "done", client_id: null } as never);
  store.update("runs", run.id, { status: "done" });
  await done;
  assert.deepEqual(streamed, [], "no pieces asked for");
  assert.equal(Buffer.from(sent[0].mp3!, "base64").toString(), "MP3:Achei o voo que você queria para sexta.");
  assert.equal(sent.at(-1)!.done, true);
});

test("the reply's first sentence goes to the voice alone, however short", () => {
  assert.deepEqual(takeSentences("Claro, Alex. Vou ver isso", false), { sentences: ["Claro, Alex."], rest: "Vou ver isso" });
  assert.deepEqual(takeSentences("Claro, Alex. Sim. Tá. Vou ver isso agora mesmo pra você.", true).sentences,
    ["Claro, Alex.", "Sim. Tá. Vou ver isso agora mesmo pra você."], "later short ones still pair up");
});

test("the next sentence's voice starts while the one before is still going out; the call hears them in order", async () => {
  const store = new Store(null);
  const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
  const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi",
    payload: { voice_call: "4f1c2b7a-0000-4000-8000-000000000006" }, status: "done", client_id: null } as never);
  const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
  const sent: CallChunk[] = [];
  const asked: string[] = [];
  // The first sentence's sound is slow to go out (encoding, the network): held until the second is asked for.
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let encodes = 0;
  const encode = async (pcm: Buffer) => { if (pcm.length > 480 && ++encodes === 1) await held; return pcm; };
  const done = speakRun(store, run, callOf(store, run)!, async (_c, _e, p) => { sent.push(p); },
    async (t, _v, _s, _i, onPcm) => { asked.push(t); if (asked.length === 2) release(); onPcm(pcmOf(t)); }, encode);
  store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text",
    body: "Achei o voo que você queria para sexta. E o hotel fica a duas quadras da praia.", payload: {}, status: "done", client_id: null } as never);
  store.update("runs", run.id, { status: "done" });
  await done;
  assert.equal(asked.length, 2, "the second sentence was asked for while the first was held (it would wait forever otherwise)");
  assert.deepEqual(sent.map((c) => c.seq), sent.map((_, i) => i), "in order");
  assert.deepEqual(sent.filter((c) => c.mp3).map((c) => c.text), ["Achei o voo que você queria para sexta.", "E o hotel fica a duas quadras da praia."]);
  assert.equal(sent.at(-1)!.done, true, "done only after all the sound");
});

test("voices from before (Lia, Caio, Clara, Tomás) speak as Phonon's default or Davi; Phonon's and Fish's stay", () => {
  assert.equal(callVoice("pf_voxtral"), "ph_padrao");
  assert.equal(callVoice("pm_voxtral"), "ph_davi");
  assert.equal(callVoice("pf_dora"), "ph_padrao");
  assert.equal(callVoice("pm_alex"), "ph_davi");
  assert.equal(callVoice("ph_clarice"), "ph_clarice");
  assert.equal(callVoice("fs_lucas"), "fs_lucas");
});

test("Phonon and Fish read the sentence as written (both spell numbers out themselves)", async () => {
  for (const [voice, expected] of [["ph_davi", "A primeira é às 9h30."], ["fs_lucas", "A primeira é às 9h30."]] as const) {
    const store = new Store(null);
    const bot = store.insert("bots", { name: "Orion", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never);
    const conv = store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
    const ask = store.insert("messages", { conversation_id: conv.id, author_kind: "user", author_bot_id: null, kind: "text", body: "oi",
      payload: { voice_call: "4f1c2b7a-0000-4000-8000-0000000000fe", voice }, status: "done", client_id: null } as never);
    const run = store.insert("runs", { bot_id: bot.id, conversation_id: conv.id, trigger_message_id: ask.id, model: "x", status: "running", intro: false, error: null, started_at: null, finished_at: null } as never) as Run;
    const call = callOf(store, run)!;
    assert.equal(call.voice, voice);
    assert.equal(callVoice(voice), voice, "not swapped for another");
    const heard: string[] = [];
    const done = speakRun(store, run, call, async () => {}, async (t, _v, _s, _i, onPcm) => { heard.push(t); onPcm(pcmOf(t)); }, async (pcm) => pcm);
    store.insert("messages", { conversation_id: conv.id, author_kind: "bot", author_bot_id: bot.id, kind: "text", body: "A primeira é às 9h30.", payload: {}, status: "done", client_id: null } as never);
    store.update("runs", run.id, { status: "done" });
    await done;
    assert.deepEqual(heard, [expected], voice);
  }
});

test("the voice: Phonon on this Mac when it can; Fish in the cloud for its voices and where Phonon can't", async () => {
  const real = globalThis.fetch;
  const asked: string[] = [];
  const cloudAsked: Record<string, unknown>[] = [];
  let health = { phonon: "ok" }, speech = 200;
  globalThis.fetch = (async (url: string | URL) => {
    const u = String(url);
    asked.push(u.replace(/^http:\/\/127\.0\.0\.1:\d+/, ""));
    if (u.endsWith("/health")) return new Response(JSON.stringify(health));
    return speech === 200 ? new Response(new Uint8Array([1, 0, 2, 0, 3])) : new Response("{}", { status: speech });
  }) as typeof fetch;
  useCloudVoice(async (body) => { cloudAsked.push(body); return new Response(new Uint8Array([9, 0, 8, 0])); });
  const say = async (voice: string) => { const pcm: Buffer[] = []; await speakStream("Oi.", voice, 1, "", (b) => pcm.push(b)); return Buffer.concat(pcm); };
  try {
    forgetPhonon();
    const here = await say("ph_davi");
    if (process.platform === "darwin" && process.arch === "arm64") {
      assert.deepEqual([...here], [1, 0, 2, 0], "Phonon's sound, whole samples only");
      assert.equal(cloudAsked.length, 0, "the cloud isn't asked");
      // Phonon can't load here (503): this sentence and the next ones go to the cloud, with a voice of the same gender.
      speech = 503;
      assert.deepEqual([...await say("ph_davi")], [9, 0, 8, 0]);
      assert.equal(cloudAsked.at(-1)!.voice, "fs_mateus");
      const before = asked.length;
      await say("ph_clarice");
      assert.equal(asked.length, before, "the Mac isn't asked again for a while");
      assert.equal(cloudAsked.at(-1)!.voice, "fs_carlinha");
    } else {
      assert.deepEqual([...here], [9, 0, 8, 0], "not Apple silicon: the cloud speaks");
    }
    // A Fish voice never asks the Mac.
    forgetPhonon(); asked.length = 0;
    await say("fs_isabela");
    assert.deepEqual(asked, []);
    assert.deepEqual(cloudAsked.at(-1), { text: "Oi.", voice: "fs_isabela", speed: 1, format: "pcm" });
    // No cloud (signed out): it says so, instead of a silent call.
    useCloudVoice(null);
    await assert.rejects(say("fs_isabela"), /no cloud voice/);
  } finally { globalThis.fetch = real; useCloudVoice(null); forgetPhonon(); }
});
