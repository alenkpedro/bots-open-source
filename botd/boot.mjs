// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// How the app's botd starts (launchd runs `node boot.mjs` in runtime/botd): the newest agent
// update downloaded (src/agent-update.ts) if there is one, the app's own copy otherwise.
// A version that started three times without lasting a minute is set aside for good, and the
// app's copy runs again. Plain JavaScript and only Node's own modules: this file never changes
// with an agent update, so a broken update can't break the way back.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// The sealed agent (src/main.mjs, botd/seal) or, from before it, the source (src/main.ts).
const entry = (d) => ["main.mjs", "main.ts"].map((f) => join(d, "src", f)).find((f) => existsSync(f));
const updates = join(here, "..", "agent-updates");
const statePath = join(updates, "state.json");
let builtIn = 0;
try { builtIn = Number(readFileSync(join(here, "BUILT_AT"), "utf8").trim()) || 0; } catch {}

let state = {};
try { state = JSON.parse(readFileSync(statePath, "utf8")); } catch {}

let dir = here;
let builtAt = builtIn;
const v = state.active;
if (v && v > builtIn && !(state.bad ?? []).includes(v) && entry(join(updates, String(v)))) {
  if ((state.fails ?? 0) >= 3) {
    console.error(`agent update ${v} didn't start three times: back to the app's own agent`);
    state = { ...state, active: null, fails: 0, bad: [...(state.bad ?? []), v] };
  } else {
    state = { ...state, fails: (state.fails ?? 0) + 1 };
    dir = join(updates, String(v));
    builtAt = v;
  }
  try { writeFileSync(statePath, JSON.stringify(state)); } catch {}
}

process.env.BOTD_RUNTIME = here;
process.env.BOTD_BUILT_AT = String(builtAt);
process.chdir(dir);
try {
  await import(pathToFileURL(entry(dir) ?? join(dir, "src", "main.ts")).href);
} catch (e) {
  // A start that fell on the network or the database (Supabase slow, Wi-Fi gone) isn't the update's
  // fault: it doesn't count toward setting the update aside.
  if (dir !== here && /fetch failed|network|socket|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|statement timeout|canceling statement/i.test(String(e?.message ?? e))) {
    try { const now = JSON.parse(readFileSync(statePath, "utf8")); writeFileSync(statePath, JSON.stringify({ ...now, fails: Math.max(0, (now.fails ?? 1) - 1) })); } catch {}
  }
  throw e;
}
