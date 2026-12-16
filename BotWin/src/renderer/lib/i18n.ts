// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The app's words in English (Alex, 26/10: a friend wrote in English and the app was all Portuguese). The same
// catalog as the Mac (Localizable.xcstrings, BotKitUI loc()): an exact phrase, or else a model with values
// ("%@ pessoas" for "3 pessoas"), filled with the same values. The Bots' names never translate (a Bot called "Lupa"
// showed "Magnifier"). Portuguese, the source, translates nothing.
import EN from "./i18n-en.json" with { type: "json" };

export type Language = "system" | "pt-BR" | "en";

const SPEC = /%(?:\d+\$)?(?:@|lld|ld|d|li|i|u|lu|llu|f|\.\d+f)/g;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let table: Record<string, string> | null = null;
let formats: Array<{ re: RegExp; value: string }> = [];
let names = new Set<string>();
const cache = new Map<string, string>();

/** Turns English on (or off, with null): what t() looks in. */
export function useCatalog(catalog: Record<string, string> | null) {
  table = catalog;
  cache.clear();
  formats = !catalog ? [] : Object.entries(catalog)
    // Only models with enough fixed words: "%@ de %@" turned "notas de corte" (someone's words) into "notas of corte".
    // A number ("%lld de %lld") only takes digits, so a short model is safe there.
    .filter(([k]) => {
      const specs = k.match(SPEC) ?? [];
      const letters = k.replace(SPEC, "").replace(/[^A-Za-zÀ-ú]/g, "").length;
      const numbers = specs.every((x) => !x.endsWith("@"));
      return specs.length > 0 && (numbers ? letters >= 2 : letters >= 6 && (specs.length === 1 || letters >= 12));
    })
    .map(([k, value]) => {
      const specs = k.match(SPEC) ?? [];
      const parts = k.split(SPEC).map((p) => escape(p).replace(/%%/g, "%"));
      const re = parts.reduce((acc, p, i) => acc + p + (i < specs.length ? (specs[i].endsWith("@") ? "(.+?)" : "(-?\\d[\\d.,]*)") : ""), "^") + "$";
      return { re: new RegExp(re, "s"), value };
    })
    // The most specific first: more fixed words before fewer.
    .sort((a, b) => b.re.source.length - a.re.source.length);
}

/** The Bots' names, kept as they are. */
export function keepNames(list: Iterable<string>) { names = new Set(list); cache.clear(); }

/** A phrase in the chosen language; anything unknown (a name, what someone wrote) comes back as it is. */
export function t(s: string): string {
  if (!table || !s) return s;
  const key = s.trim();
  if (!key || names.has(key) || key.length > 600) return s;
  const hit = cache.get(s);
  if (hit !== undefined) return hit;
  let out = table[key];
  if (out === undefined) {
    for (const { re, value } of formats) {
      const m = re.exec(key);
      if (!m) continue;
      const args = m.slice(1);
      let next = 0;
      out = value.replace(SPEC, (tok) => {
        const pos = /^%(\d+)\$/.exec(tok);
        const i = pos ? Number(pos[1]) - 1 : next++;
        return args[i] ?? "";
      }).replace(/%%/g, "%");
      break;
    }
  }
  // The spaces around it stay (a text node " Ajustes ").
  const done = out === undefined ? s : s.replace(key, out);
  if (cache.size > 5000) cache.clear();
  cache.set(s, done);
  return done;
}

/** The language the app speaks: the choice, or the system's for Automático (English for anything but Portuguese). */
export function activeLanguage(choice: Language, system: string): "pt-BR" | "en" {
  if (choice !== "system") return choice;
  return system.toLowerCase().startsWith("pt") ? "pt-BR" : "en";
}

export const englishCatalog = EN as Record<string, string>;
