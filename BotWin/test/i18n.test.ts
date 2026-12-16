// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app in English (i18n.ts): the same catalog as the Mac, phrases put together on the fly, Bots' names kept,
// and Portuguese translating nothing (Alex, 26/10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { t, useCatalog, keepNames, activeLanguage } from "../src/renderer/lib/i18n.ts";

const CATALOG = {
  "Ajustes": "Settings",
  "%@ pessoas": "%@ people",
  "%lld de %lld": "%lld of %lld",
  "Abrir a conversa com %@": "Open the chat with %@",
  "%@ trocou o nome de %@": "%2$@ was renamed by %1$@",
  "Lupa": "Magnifier",
  "%@ de %@": "%@ of %@",
  "%@ hoje": "%@ today",
};

test("Portuguese translates nothing", () => {
  useCatalog(null);
  assert.equal(t("Ajustes"), "Ajustes");
  assert.equal(t("3 pessoas"), "3 pessoas");
});

test("an exact phrase, keeping the spaces around it", () => {
  useCatalog(CATALOG);
  assert.equal(t("Ajustes"), "Settings");
  assert.equal(t(" Ajustes "), " Settings ");
  assert.equal(t("Algo que ninguém traduziu"), "Algo que ninguém traduziu");
});

test("a phrase put together on the fly is filled from its model", () => {
  useCatalog(CATALOG);
  assert.equal(t("3 pessoas"), "3 people");
  assert.equal(t("4 de 21"), "4 of 21");
  assert.equal(t("Abrir a conversa com Atlas"), "Open the chat with Atlas");
});

test("values can change places when English needs it", () => {
  useCatalog(CATALOG);
  assert.equal(t("Alex trocou o nome de Atlas"), "Atlas was renamed by Alex");
});

test("a Bot's name never translates", () => {
  useCatalog(CATALOG);
  keepNames(["Lupa"]);
  assert.equal(t("Lupa"), "Lupa");
  keepNames([]);
  assert.equal(t("Lupa"), "Magnifier");
});

test("Automático follows the system: Portuguese stays, anything else is English", () => {
  assert.equal(activeLanguage("system", "pt-BR"), "pt-BR");
  assert.equal(activeLanguage("system", "en-US"), "en");
  assert.equal(activeLanguage("system", "es-ES"), "en");
  assert.equal(activeLanguage("pt-BR", "en-US"), "pt-BR");
  assert.equal(activeLanguage("en", "pt-BR"), "en");
});

test("a model with too few fixed words doesn't touch what someone wrote", () => {
  useCatalog(CATALOG);
  assert.equal(t("Começo pelas notas de corte e som?"), "Começo pelas notas de corte e som?");
  assert.equal(t("Ver os 6 de hoje"), "Ver os 6 de hoje");
});
