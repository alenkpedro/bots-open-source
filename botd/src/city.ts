// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A cidade deste Mac, para o mapa do Ao vivo no painel de admin (Alex, 26/10, fase 2). Uma vez por dia o agente
// pergunta a updates.example.invalid/onde, que responde com a cidade aproximada que o Cloudflare já sabe pelo endereço
// de quem chama (sem guardar nada), e grava no registro deste computador só a cidade, o estado, o país e as
// coordenadas arredondadas (uns 10 km). Nunca o IP. Com "Informar minha cidade" desligado (user_settings.share_city),
// não pergunta, e o que havia é apagado. Só no Mac: a cópia da nuvem mostraria o datacenter.

export const WHERE_URL = "https://updates.example.invalid/onde";

export type Place = { city: string | null; region: string | null; country: string | null; lat: number; lng: number };

const text = (v: unknown) => typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : null;

/** O que /onde respondeu, conferido: coordenadas de verdade, arredondadas a 0,1°, e o país em duas letras. */
export function parsePlace(o: unknown): Place | null {
  const x = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  const lat = Number(x.lat), lng = Number(x.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;   // "não sei" de alguns provedores
  const cc = text(x.country)?.toUpperCase() ?? null;
  return { city: text(x.city), region: text(x.region), country: cc && /^[A-Z]{2}$/.test(cc) ? cc : null,
    lat: Math.round(lat * 10) / 10, lng: Math.round(lng * 10) / 10 };
}

type Fetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export async function locate(fetchFn: Fetch = fetch as unknown as Fetch): Promise<Place | null> {
  try {
    const r = await fetchFn(WHERE_URL, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" } });
    return r.ok ? parsePlace(await r.json()) : null;
  } catch { return null; }
}

export type CityOptions = {
  /** Se a pessoa deixa informar a cidade (user_settings.share_city; vazio é sim). */
  share: () => Promise<boolean>;
  /** Grava a cidade no computador, ou apaga (null). */
  save: (p: Place | null) => Promise<void>;
  locate?: () => Promise<Place | null>;
  now?: () => number;
  /** Primeira vez depois de ligar, e de quanto em quanto tempo confere. */
  firstMs?: number; everyMs?: number;
  /** No máximo uma pergunta a /onde nesse intervalo. */
  minGapMs?: number;
  log?: (m: string) => void;
};

/** Começa o ciclo; devolve como parar. Também devolve tick() para os testes. */
export function startCityReports(o: CityOptions): { stop: () => void; tick: () => Promise<void> } {
  const now = o.now ?? Date.now, find = o.locate ?? (() => locate());
  let lastAt = 0, cleared = false, busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      if (!(await o.share())) {
        if (!cleared) { await o.save(null); cleared = true; lastAt = 0; o.log?.("cidade: desligada, apagada"); }
        return;
      }
      cleared = false;
      if (lastAt && now() - lastAt < (o.minGapMs ?? 20 * 3600_000)) return;
      const p = await find();
      if (!p) return;
      await o.save(p);
      lastAt = now();
      o.log?.(`cidade: ${p.city ?? "?"} (${p.country ?? "?"})`);
    } catch (e) { o.log?.(`cidade: ${(e as Error)?.message ?? e}`); }
    finally { busy = false; }
  };
  const first = setTimeout(() => void tick(), o.firstMs ?? 2 * 60_000);
  const every = setInterval(() => void tick(), o.everyMs ?? 12 * 3600_000);
  first.unref?.(); every.unref?.();
  return { stop: () => { clearTimeout(first); clearInterval(every); }, tick };
}
