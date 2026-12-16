// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// What the voice reads on a call, in Brazilian Portuguese: numbers, money, dates, times and
// percentages in words ("R$ 1.250,90" → "mil duzentos e cinquenta reais e noventa centavos"),
// the few words the voice reads with an "x" as "ks" respelled the way they sound ("sexta" → "sesta"),
// and a colon read as a comma (it made the next word drag: "saaai"). Only for the voice: the chat
// keeps the text as written. Respelling every "x" (caixa → caicha) made the accent worse: the voice
// reads those right, so only this short list changes.

const UNITS = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze",
  "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const ORDINALS: Record<number, [string, string]> = {
  1: ["primeiro", "primeira"], 2: ["segundo", "segunda"], 3: ["terceiro", "terceira"], 4: ["quarto", "quarta"], 5: ["quinto", "quinta"],
  6: ["sexto", "sexta"], 7: ["sétimo", "sétima"], 8: ["oitavo", "oitava"], 9: ["nono", "nona"], 10: ["décimo", "décima"],
};

/** 0…999 in words; feminine ("duas", "duzentas") for things like horas and pessoas. */
function under1000(n: number, fem: boolean): string {
  if (n === 100) return "cem";
  const h = Math.floor(n / 100), rest = n % 100;
  const parts: string[] = [];
  if (h) parts.push(fem ? HUNDREDS[h].replace(/os$/, "as") : HUNDREDS[h]);
  if (rest) {
    if (rest < 20) parts.push(fem && rest === 1 ? "uma" : fem && rest === 2 ? "duas" : UNITS[rest]);
    else {
      const t = Math.floor(rest / 10), u = rest % 10;
      parts.push(u ? `${TENS[t]} e ${fem && u === 1 ? "uma" : fem && u === 2 ? "duas" : UNITS[u]}` : TENS[t]);
    }
  }
  return parts.join(" e ");
}

/** A whole number in words, up to the billions. */
export function numberWords(n: number, fem = false): string {
  if (!Number.isFinite(n) || n < 0 || n >= 1e12 || !Number.isInteger(n)) return String(n);
  if (n === 0) return "zero";
  const groups: [number, number][] = [[Math.floor(n / 1e9), 1e9], [Math.floor(n / 1e6) % 1000, 1e6], [Math.floor(n / 1e3) % 1000, 1e3], [n % 1000, 1]];
  const said = groups.filter(([g]) => g).map(([g, size], i) => {
    const words = size === 1e9 ? `${under1000(g, false)} ${g === 1 ? "bilhão" : "bilhões"}`
      : size === 1e6 ? `${under1000(g, false)} ${g === 1 ? "milhão" : "milhões"}`
      : size === 1e3 ? (g === 1 ? "mil" : `${under1000(g, fem)} mil`)
      : under1000(g, fem);
    // "mil e cem", "dois mil e vinte e seis", "um milhão e quinhentos": "e" before a group under 100 or round.
    return i && (g < 100 || g % 100 === 0) ? `e ${words}` : words;
  });
  return said.join(" ");
}

const int = (s: string) => Number(s.replace(/\./g, ""));

/** Numbers, money, dates, times, percentages and ordinals in words. */
export function numbersForVoice(text: string): string {
  return text
    // R$ 1.250,90 · R$ 30 · R$ 0,50
    .replace(/R\$\s?(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/g, (_, whole: string, cents?: string) => {
      const r = int(whole), c = cents ? Number(cents.padEnd(2, "0")) : 0;
      const reais = r ? `${numberWords(r)} ${r === 1 ? "real" : "reais"}` : "";
      const cent = c ? `${numberWords(c)} ${c === 1 ? "centavo" : "centavos"}` : "";
      return [reais, cent].filter(Boolean).join(" e ") || "zero reais";
    })
    // US$ 20 / $20
    .replace(/(?:US\$|\$)\s?(\d{1,3}(?:[.,]\d{3})*|\d+)/g, (_, n: string) => `${numberWords(Number(n.replace(/[.,]/g, "")))} dólares`)
    // 19/10/2026 · 19/10
    .replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/g, (all, d: string, m: string, y?: string) => {
      const day = Number(d), month = Number(m);
      if (month < 1 || month > 12 || day < 1 || day > 31) return all;
      const year = y ? ` de ${numberWords(y.length === 2 ? 2000 + Number(y) : Number(y))}` : "";
      return `${day === 1 ? "primeiro" : numberWords(day)} de ${MONTHS[month - 1]}${year}`;
    })
    // 9h30 · 14h · 09:30 · 18h15min
    .replace(/\b(\d{1,2})(?:h|:)(\d{2})?(?:min)?\b(?!\d)/g, (all, h: string, m?: string) => {
      const hour = Number(h), min = m ? Number(m) : 0;
      if (hour > 24 || min > 59 || (!m && !all.includes("h"))) return all;
      const hs = `${numberWords(hour, true)} ${hour === 1 ? "hora" : "horas"}`;
      if (!min) return m || all.endsWith("h") ? hs.replace(/ horas?$/, all.endsWith("h") ? (hour === 1 ? " hora" : " horas") : "") : hs;
      return `${numberWords(hour, true)} e ${min === 30 ? "meia" : numberWords(min, true)}`;
    })
    // 15% · 3,5%
    .replace(/(\d+(?:,\d+)?)\s?%/g, (_, n: string) => `${decimalWords(n)} por cento`)
    // 1º, 2ª, 3o andar
    .replace(/\b(\d{1,2})\s?([ºª°])/g, (all, n: string, g: string) => ORDINALS[Number(n)]?.[g === "ª" ? 1 : 0] ?? all)
    // 3,5 km · 2 kg · 10 min
    .replace(/(\d+(?:,\d+)?)\s?(km|kg|min|cm|ml|GB|MB)\b/g, (_, n: string, u: string) => `${decimalWords(n)} ${UNIT_WORDS[u]?.(n) ?? u}`)
    // 1.250 · 3,5 · 2026 · 42
    .replace(/\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\b|\b\d+,\d+\b|\b\d+\b/g, (n) => decimalWords(n));
}

const UNIT_WORDS: Record<string, (n: string) => string> = {
  km: (n) => (n === "1" ? "quilômetro" : "quilômetros"), kg: (n) => (n === "1" ? "quilo" : "quilos"), min: (n) => (n === "1" ? "minuto" : "minutos"),
  cm: (n) => (n === "1" ? "centímetro" : "centímetros"), ml: (n) => (n === "1" ? "mililitro" : "mililitros"), GB: () => "gigas", MB: () => "megas",
};

/** "3,5" → "três vírgula cinco"; "1.250" → "mil duzentos e cinquenta"; long digit runs (phones, codes) digit by digit. */
function decimalWords(s: string): string {
  const [whole, frac] = s.split(",");
  const digits = whole.replace(/\./g, "");
  if (!whole.includes(".") && digits.length > 6) return [...digits].map((d) => UNITS[Number(d)]).join(" ");
  const w = numberWords(Number(digits));
  if (!frac) return w;
  return `${w} vírgula ${frac.length <= 2 && !frac.startsWith("0") ? numberWords(Number(frac)) : [...frac].map((d) => UNITS[Number(d)]).join(" ")}`;
}

// The words where the "x" sounds like "s" or "ss", which the voice read as "ks" ("secsta").
const SOUNDS: [RegExp, string][] = [
  [/(?<!\p{L})(s)ex(?=t)/giu, "$1ês"],                          // sexta, sexto: "sêsta" (closed e; "sesta" came out "sésta")
  [/(?<!\p{L})(te|conte|prete)x(?=t)/giu, "$1s"],               // texto, contexto, pretexto
  [/(?<!\p{L})(pró|má|apro|au|trou|sinta)x/giu, "$1ss"],          // próximo, máximo, aproximar, auxílio, trouxe, sintaxe
];

/** Respells the words a voice reads wrong (only for the voice). */
export function soundsForVoice(text: string): string {
  return SOUNDS.reduce((s, [re, to]) => s.replace(re, to), text);
}

/** Everything the voice needs: numbers in words, the respelled words, and no colon to drag on. */
export function forVoice(text: string): string {
  return soundsForVoice(numbersForVoice(text)).replace(/:(\s)/g, ",$1").replace(/\s{2,}/g, " ").trim();
}
