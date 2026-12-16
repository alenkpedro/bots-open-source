// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A cidade deste Mac para o Ao vivo (city.ts): o que /onde responde é conferido e arredondado, perguntar é no
// máximo uma vez por intervalo, e desligar "Informar minha cidade" apaga e para de perguntar. Sem rede: fetch falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlace, locate, startCityReports, WHERE_URL, type Place } from "../src/city.ts";

test("cidade: o que /onde responde vira cidade, país em duas letras e coordenadas a 0,1°", () => {
  assert.deepEqual(parsePlace({ city: " São Paulo ", region: "São Paulo", country: "br", lat: "-23.5475", lng: -46.63611 }),
    { city: "São Paulo", region: "São Paulo", country: "BR", lat: -23.5, lng: -46.6 });
  assert.equal(parsePlace({ city: "X", lat: 0, lng: 0 }), null, "0,0 é 'não sei'");
  assert.equal(parsePlace({ city: "X", lat: 123, lng: 10 }), null);
  assert.equal(parsePlace({ city: "X", lat: "abc", lng: 10 }), null);
  assert.equal(parsePlace(null), null);
  assert.equal(parsePlace({ lat: 10, lng: 20, country: "Brasil" })?.country, null, "país estranho fica vazio");
});

test("cidade: locate pergunta a /onde e não quebra sem rede", async () => {
  const asked: string[] = [];
  const ok = await locate(async (url) => { asked.push(url); return { ok: true, json: async () => ({ city: "Curitiba", country: "BR", lat: -25.43, lng: -49.27 }) }; });
  assert.deepEqual(asked, [WHERE_URL]);
  assert.equal(ok?.city, "Curitiba");
  assert.equal(await locate(async () => { throw new Error("offline"); }), null);
  assert.equal(await locate(async () => ({ ok: false, json: async () => ({}) })), null);
});

const SP: Place = { city: "São Paulo", region: null, country: "BR", lat: -23.5, lng: -46.6 };

test("cidade: no máximo uma pergunta por intervalo; desligar apaga uma vez e para", async () => {
  let clock = 1_000_000, share = true, asks = 0;
  const saved: (Place | null)[] = [];
  const r = startCityReports({
    share: async () => share, save: async (p) => { saved.push(p); }, locate: async () => { asks++; return SP; },
    now: () => clock, firstMs: 10 ** 9, everyMs: 10 ** 9, minGapMs: 1000,
  });
  await r.tick(); await r.tick();
  assert.equal(asks, 1, "a segunda volta, cedo demais, não pergunta de novo");
  clock += 1500; await r.tick();
  assert.equal(asks, 2, "passado o intervalo, pergunta de novo");
  share = false; await r.tick(); await r.tick();
  assert.deepEqual(saved, [SP, SP, null], "desligado: apaga uma vez só e não pergunta");
  assert.equal(asks, 2);
  share = true; await r.tick();
  assert.equal(asks, 3, "religado: volta a perguntar na hora");
  r.stop();
});

test("cidade: /onde sem resposta não apaga a cidade que já havia", async () => {
  const saved: (Place | null)[] = [];
  const r = startCityReports({ share: async () => true, save: async (p) => { saved.push(p); }, locate: async () => null, firstMs: 10 ** 9, everyMs: 10 ** 9 });
  await r.tick();
  assert.deepEqual(saved, []);
  r.stop();
});
