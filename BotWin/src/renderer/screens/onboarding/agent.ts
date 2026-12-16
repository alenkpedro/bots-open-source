// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The agent on this PC heals itself (568d092 on the Mac, where launchd did the restarting). Here
// main/botd.ts restarts a botd that exits; main's botd:heal looks at it (MacSetup.ensureAgentLoaded): it restarts one
// that is up but stuck, or whose pid is another program's now (rules in main/agentPolicy.ts), waiting longer after each
// try (30 s, 1 min, 2 min…) and saying so after a few. No sign-in to hand it any more: botd opens this PC's database
// with this PC's key (local by default, 14/11).
// "Ligar o agente" (the conversation's banner and Preparar este PC) is one path: turnOnAgentAndWait.
import { useApp, agentOffline, turnOnAgent } from "../../lib/store.ts";
import { native } from "../../lib/native.ts";

const HEAL_FIRST = 30_000, HEAL_MAX = 30 * 60_000, HEAL_TRIES = 6;

export function installAgentHeal() {
  let tries = 0, wait = HEAL_FIRST, stopped = false, offlineSince = 0;
  let t: ReturnType<typeof setTimeout>;
  // Once it gave up it only looks (locally) for the agent to be back, which starts the count again.
  const next = () => { if (!stopped) t = setTimeout(tick, tries >= HEAL_TRIES ? HEAL_FIRST : wait); };
  const tick = async () => {
    const s = useApp.getState();
    if (s.connection.kind !== "live" || !s.db || !agentOffline(s)) { tries = 0; wait = HEAL_FIRST; offlineSince = 0; next(); return; }
    offlineSince ||= Date.now();
    if (tries >= HEAL_TRIES) { next(); return; } // gave up; "Ligar o agente" still works
    await native.call("botd:heal", Date.now() - offlineSince).catch(() => {});
    tries++;
    wait = Math.min(wait * 2, HEAL_MAX);
    if (tries >= HEAL_TRIES) useApp.setState({ lastError: `O agente deste PC não voltou depois de ${HEAL_TRIES} tentativas. ${await agentFailure()}` });
    next();
  };
  next();
  return () => { stopped = true; clearTimeout(t); };
}

/** Why the agent didn't come back, in words (main's botd:failure reads the end of its log). */
export async function agentFailure(): Promise<string> {
  return (await native.call<string>("botd:failure").catch(() => null))
    || "O agente não respondeu em um minuto. Tente de novo; se repetir, reinicie o PC.";
}

/** "Ligar o agente": install/start, then wait up to a minute for it to answer. Null when it came; else why not. */
export async function turnOnAgentAndWait(): Promise<string | null> {
  useApp.setState({ lastError: null });
  if (!(await turnOnAgent())) {
    const why = useApp.getState().lastError ?? "Não deu para ligar o agente.";
    useApp.setState({ lastError: null }); // the caller says it where it's shown
    return why;
  }
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const h = await useApp.getState().db?.health().catch(() => null);
    if (h && h.model !== "offline") { useApp.setState({ health: h }); return null; }
  }
  return agentFailure();
}
