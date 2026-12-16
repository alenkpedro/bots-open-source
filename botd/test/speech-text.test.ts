// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the voice reads on a call: numbers in words and the "x" the way it sounds in Brazil.
import { test } from "node:test";
import assert from "node:assert/strict";
import { numberWords, numbersForVoice, soundsForVoice, forVoice } from "../src/speech-text.ts";

test("whole numbers in words", () => {
  const cases: [number, string][] = [
    [0, "zero"], [1, "um"], [15, "quinze"], [21, "vinte e um"], [100, "cem"], [101, "cento e um"], [250, "duzentos e cinquenta"],
    [1000, "mil"], [1001, "mil e um"], [1100, "mil e cem"], [1250, "mil duzentos e cinquenta"], [2026, "dois mil e vinte e seis"],
    [2500, "dois mil e quinhentos"], [21000, "vinte e um mil"], [1_000_000, "um milhão"], [2_300_000, "dois milhões e trezentos mil"],
    [1_000_500, "um milhão e quinhentos"], [3_450_000_000, "três bilhões quatrocentos e cinquenta milhões"],
  ];
  for (const [n, w] of cases) assert.equal(numberWords(n), w, String(n));
  assert.equal(numberWords(2, true), "duas");
  assert.equal(numberWords(221, true), "duzentas e vinte e uma");
});

test("money, dates, times, percentages, ordinals and units", () => {
  const cases: [string, string][] = [
    ["custa R$ 1.250,90", "custa mil duzentos e cinquenta reais e noventa centavos"],
    ["R$ 1,00", "um real"], ["R$ 0,50", "cinquenta centavos"], ["R$30", "trinta reais"],
    ["dia 19/10", "dia dezenove de outubro"], ["em 1/1/2027", "em primeiro de janeiro de dois mil e vinte e sete"],
    ["às 9h30", "às nove e meia"], ["às 14h", "às quatorze horas"], ["às 09:15", "às nove e quinze"], ["1h", "uma hora"],
    ["às 12h45", "às doze e quarenta e cinco"],
    ["15% de desconto", "quinze por cento de desconto"], ["3,5%", "três vírgula cinco por cento"],
    ["o 2º andar", "o segundo andar"], ["a 1ª vez", "a primeira vez"],
    ["a 3,5 km", "a três vírgula cinco quilômetros"], ["10 min", "dez minutos"],
    ["em 2026", "em dois mil e vinte e seis"], ["tem 42 itens", "tem quarenta e dois itens"],
    ["liga 11987654321", "liga um um nove oito sete seis cinco quatro três dois um"],
  ];
  for (const [a, b] of cases) assert.equal(numbersForVoice(a), b, a);
});

test("only the words the voice read as \"ks\" are respelled; the rest stays as written", () => {
  const cases: [string, string][] = [
    ["sexta", "sêsta"], ["Sexta-feira", "Sêsta-feira"], ["sexto", "sêsto"], ["texto", "testo"], ["contexto", "contesto"],
    ["próximo", "próssimo"], ["máximo", "mássimo"], ["auxílio", "aussílio"], ["trouxe", "trousse"], ["aproximar", "aprossimar"],
    // Read right already (respelling them made the accent worse):
    ["caixa", "caixa"], ["deixa", "deixa"], ["exame", "exame"], ["explica", "explica"], ["táxi", "táxi"], ["sexo", "sexo"],
  ];
  for (const [a, b] of cases) assert.equal(soundsForVoice(a), b, a);
});

test("a whole sentence for the voice: numbers in words, sexta respelled, the colon read as a comma", () => {
  assert.equal(forVoice("Deixa eu ver: o exame é dia 19/10 às 9h30, custa R$ 1.250,90 e tem 15% de desconto. É na sexta, no 2º andar."),
    "Deixa eu ver, o exame é dia dezenove de outubro às nove e meia, custa mil duzentos e cinquenta reais e noventa centavos e tem quinze por cento de desconto. É na sêsta, no segundo andar.");
  assert.equal(forVoice("Achei o voo que você queria: sai sexta às 9h."), "Achei o voo que você queria, sai sêsta às nove horas.");
});
