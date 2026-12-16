// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// botd entry point. Data in the system's app-data folder (platform.ts: ~/Library/Application
// Support/BotClone on the Mac, %LOCALAPPDATA%\BotClone on Windows), Bot workspace in ~/BotComputer.
// The app finds the port and token in botd.json / token next to the data (both 0600).

import { centralAccess, watchAccessRequests } from "./access-watch.ts";
import { startDiskWatch } from "./disk-watch.ts";
import { loadKey } from "./e2e.ts";
import { dataDir as appDataDir, dataPath, workspaceRoot as defaultWorkspace } from "./platform.ts";
import { join } from "node:path";
import { homedir } from "node:os";
import { mkdirSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Store, type DataLayer } from "./store.ts";
import { Agent } from "./agent.ts";
import { createApi, VERSION } from "./server.ts";
import { startAppApi } from "./app-api.ts";
import { SupabaseStore, RemoteError, isTransient, type EngineInfo } from "./supabase-store.ts";
import { loadConfig, makeClient, signInFromApp, signInFromAppSession, sessionWorks } from "./supabase-auth.ts";
import { forgetKeys } from "./models.ts";
import { detectEngines, resolveEngine, splitChoice, codexHome, cliPath, cleanEnv } from "./engines.ts";
import { engineUpdates } from "./engine-updates.ts";
import { setSharedGoogle } from "./google.ts";
import { configureTimings } from "./timings.ts";
import { bootOk, startAgentUpdates } from "./agent-update.ts";
import { upgradeVoiceServer } from "./voice-upgrade.ts";
import { startCityReports } from "./city.ts";
import { ROLE, waitForLease, keepLease, waitWhileCloudOn, watchCloudTurnOn } from "./cloud/standby.ts";
import { startCloudEnrollment, enrollOnce } from "./cloud/enroll.ts";
import { startLoginsSync } from "./cloud/logins-sync.ts";
import { startBrainsSync } from "./cloud/brains.ts";
import type { CloudLease } from "./cloud/lease.ts";
import { migrateIndependent } from "./bolso/migrate-independent.ts";
import { activeAccount, bolsoOn, DEFAULT_BRIDGE, localSession, markActive, startBolso } from "./bolso/index.ts";
import { bringHome } from "./bolso/import.ts";
import { installNotes, markInSync, needsSendBack, sendBack } from "./bolso/sync.ts";
import { openBolso } from "./bolso/db.ts";
import { bridgeIdentity, connectBridge } from "./bolso/relay.ts";
import { startBackups } from "./bolso/backup.ts";
import { saveCity, startSignals } from "./bolso/signals.ts";
import { startHookMailbox } from "./hook-mailbox.ts";
import { limitsOf, refreshCodexLimits, probeCodexLimits, keepLimitsIn } from "./limits.ts";
import { listAccounts, accountEnv, accountFolder } from "./accounts.ts";
import { PROVIDERS, defaultDeps, refreshProviderLimits } from "./limits-providers.ts";

// A promise nobody waited on used to end botd with no trace of where: said, and botd goes on.
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", e));

if (process.argv[2] === "--migrate-independent") {
  try {
    await migrateIndependent(appDataDir(), process.argv[3] ?? "");
    process.exit(0);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
const independent = process.env.BOTD_STANDALONE === "1";
if (independent) {
  if (ROLE !== "host" || process.env.BOTD_BACKEND) throw new Error("Modo independente incompatível com outro backend ou função.");
  process.env.BOTD_DATA_DIR = join(appDataDir(), "independente");
  if (!existsSync(dataPath("migrado.json"))) process.env.BOTD_WORKSPACE ??= dataPath("computador");
  process.env.BOTD_BOLSO_PORT ??= "54322";
}
const dataDir = appDataDir();
// Where each run's time goes (timings.ts): a line in this log and debug/timings.jsonl, for runs that used tools or the computer.
configureTimings({ file: join(dataDir, "debug", "timings.jsonl"), log: true });
const workspaceRoot = defaultWorkspace();
const port = Number(process.env.BOTD_PORT ?? 4517);

mkdirSync(dataDir, { recursive: true, mode: 0o700 });
mkdirSync(join(workspaceRoot, "workspace"), { recursive: true });

const tokenPath = join(dataDir, "token");
if (!existsSync(tokenPath)) writeFileSync(tokenPath, randomBytes(32).toString("hex"), { mode: 0o600 });
const token = readFileSync(tokenPath, "utf8").trim();

let agent: Agent | null = null;
function agentFor(s: DataLayer) { return (agent ??= new Agent({ store: s, workspaceRoot })); }

// Bots local (replica/local.md): the Bots' database on this computer, when asked for (BOTD_BOLSO=1 or the
// app's switch). Once the account's data is home (bolso/ativo.json), botd works on it instead of the server,
// with a session of its own (bolso/session.json: the server's stays as it was, to go back).
const bolso = independent ? await startBolso({ independent: true }) : bolsoOn() ? await startBolso().catch((e: Error) => { console.error("bolso:", e.message); return null; }) : null;
const active = bolso ? activeAccount() : null;
// The switch is on: this database is (or is becoming) the server again, so its changes will need taking back.
if (independent && !active) throw new Error("Conta local ausente");
if (bolso) rmSync(dataPath("bolso", "enviado"), { force: true });
if (bolso) console.log(`bolso: ${bolso.url}${active ? ` — ${active.email}, aqui desde ${active.since}` : " (dados ainda no servidor)"}${bolso.applied.length ? `, ${bolso.applied.length} migrações aplicadas` : ""}`);
// Supabase when configured and signed in (npm run login); the local JSON store otherwise.
const config = process.env.BOTD_BACKEND === "local" ? null : bolso && active ? { url: bolso.url, publishable_key: bolso.publishableKey } : loadConfig(dataDir);
let store: DataLayer;
/** wakeComputer: the Mac handing its work to the cloud (its computer's logins go up even if it was asleep). */
let shutdown: (o?: { wakeComputer?: boolean }) => Promise<void>;
// Bots na nuvem: the cloud copy's lease (null on the Mac).
let lease: CloudLease | null = null;
let stopClaiming = () => {};
// Bots na nuvem: the brains' sign-ins in place before the Agent takes work (brains.ts).
let brainsReady: Promise<void> = Promise.resolve();

if (config) {
  const client = makeClient(active ? dataPath("bolso") : dataDir, config);
  let { data: { session } } = await client.auth.getSession();
  if (bolso && active) {
    // This computer's key signs botd in on its own database: no app hand-off, no server.
    const s = await localSession(bolso, active.user_id);
    session = (await client.auth.setSession(s)).data.session ?? session;
  }
  // Set up by the Mac app (Preparar este Mac): a one-time sign-in it asked Supabase for, so botd
  // gets its own session without anyone typing in Terminal. Used once, then deleted.
  // A hand-off waiting wins over the session on file: the app writes one when botd needs signing in
  // again (a session that stopped working, another account), which it used to skip while session.json existed.
  if (!active) session = (await signInFromApp(client, dataDir)) ?? session;
  // A session on file that stopped working (its refresh revoked) still reads as a session here, and every
  // request then went out signed out: the first write broke on the database's rules ("register computer:
  // new row violates row-level security", a test Mac, 22/10). Asked once, it's dropped if it's dead.
  if (session && !(await sessionWorks(client))) session = null;
  // No session (it stopped working): sign in again from the Mac app's own sign-in, by itself.
  if (!active) session ??= await signInFromAppSession(client, dataDir, config);
  if (!session) {
    console.error("Supabase is configured but botd isn't signed in. Open the Bots app (it signs botd in), or run: npm run login -- you@example.com");
    bootOk();   // not the update's fault: boot.mjs shouldn't set it aside for this
    process.exit(1);
  }
  // How much of each plan is used (limits.ts), fresh on every beat: the apps show it beside the brain.
  keepLimitsIn(dataPath("limits.json"));
  const withLimits = (i: EngineInfo): EngineInfo => {
    if (i.engines.some((e) => e.id === "cli:codex")) {
      const bin = cliPath("codex");
      // The Bots' own Codex without a sign-in: the Mac's own Codex (~/.codex) says the plan's use instead, asked of
      // Codex itself (its app-server), the sign-in never read here (Alex, 14/11: "só tá mostrando o Claude Code").
      const own = codexHome(), mac = join(homedir(), ".codex");
      const home = own !== mac && !existsSync(join(own, "auth.json")) && existsSync(join(mac, "auth.json")) ? mac : own;
      refreshCodexLimits([{ home }, ...listAccounts().filter((a) => a.engine === "codex").flatMap((a) => {
        const env = accountEnv(a.id, "codex");
        return env && "env" in env && env.env.CODEX_HOME ? [{ home: env.env.CODEX_HOME, account: a.id }] : [];
      })], Date.now(), 5 * 60_000, bin ? (home) => probeCodexLimits(bin, cleanEnv({ CODEX_HOME: home })) : undefined);
    }
    // Grok, Antigravity, Cursor and OpenCode: asked of each provider (limits-providers.ts), only for the ones installed.
    const others = i.engines.map((e) => e.id).filter((id) => id in PROVIDERS);
    if (others.length) {
      const accounts = listAccounts().filter((a) => a.ready).map((a) => ({ id: a.id, engine: a.engine, folder: accountFolder(a.id) }));
      void refreshProviderLimits(others, defaultDeps(accounts));
    }
    return { ...i, engines: i.engines.map((e) => { const l = limitsOf(e.id); return l.length ? { ...e, limits: l } : e; }) };
  };
  // Engines change at runtime (LM Studio started, CLI installed): refresh what the heartbeat reports.
  let info: EngineInfo = { model: "scripted", engines: [] };
  const refresh = async (wanted: string) => {
    forgetKeys();
    const engines = await detectEngines(true);
    // A newer version of an agent CLI rides along (engine-updates.ts): the app offers Atualizar.
    const updates = engineUpdates.get();
    info = { model: (await resolveEngine(splitChoice(wanted).engine))?.id ?? "scripted", engines: engines.map(({ id, kind, label, ready, setup, models, accounts }) => ({ id, kind, label, ready: ready !== false, ...(setup ? { setup } : {}), ...(models?.length ? { models } : {}), ...(accounts?.length ? { accounts } : {}), ...(updates.get(id) ? { update: updates.get(id) } : {}) })) };
  };
  await refresh("auto");
  // Bots na nuvem (Alex, 20/10): with the option on, the cloud copy answers and the Mac stands by.
  // The cloud copy waits here, light, until the option is on and the account is its; the Mac waits
  // here while it's on (sending the hand-off if the cloud still needs it), and comes back from it.
  if (ROLE === "cloud") lease = await waitForLease(client, session.user.id, VERSION);
  const me = session.user.id;
  // Standing by, the hand-off's result is told when it changes (it went unsaid: a failed one left no trace).
  let handoffSaid = "";
  const cameBack = !independent && ROLE === "host" ? await waitWhileCloudOn(client, () => enrollOnce(client, config, dataDir, me, true).then((r) => {
    if (r !== handoffSaid && r !== "not-needed") console.log(`cloud: hand-off ${r}`);
    handoffSaid = r;
  })) : false;
  // Newer versions of the agent CLIs: looked up now and every 6 hours (check() keeps its own pace).
  if (!independent) void engineUpdates.check();
  if (!independent) setInterval(() => void engineUpdates.check(), 30 * 60_000).unref();
  // End-to-end encryption: on when the app has put the account's key on this Mac (e2e.key).
  // Loading the mirror can fail on a bad network or a slow database (each read is already tried a
  // few times): tried again a few times more, and if it still can't, botd ends without counting it
  // against an agent update (the rollback is for broken code, not for Supabase having a bad minute).
  const userId = session.user.id;
  const openRemote = async (): Promise<SupabaseStore> => {
    for (let attempt = 1; ; attempt++) {
      try { return await SupabaseStore.open(client, userId, VERSION, () => withLimits(info), undefined, loadKey(dataDir), ROLE); }
      catch (e) {
        const message = (e as Error)?.message ?? String(e);
        const transient = e instanceof RemoteError ? e.transient : isTransient(message);
        if (!transient) throw e;
        if (attempt >= 4) {
          console.error(`couldn't load from Supabase (${message}); stopping, launchd starts botd again`);
          bootOk();
          process.exit(75);
        }
        console.error(`couldn't load from Supabase (${message}); trying again in ${15 * attempt} s`);
        await new Promise((r) => setTimeout(r, 15_000 * attempt));
      }
    }
  };
  const remote = await openRemote();
  stopClaiming = () => remote.stopClaiming();
  // The session stopped working while running (a refresh the server refused): start again, and the
  // start signs in from the app's session. Before, botd went on half-dead until realtime dropped too.
  client.auth.onAuthStateChange((event) => {
    if (event !== "SIGNED_OUT") return;
    console.error("signed out (the session stopped working); restarting to sign in again");
    setTimeout(() => process.exit(75), 1000);
  });
  // The session can also go without that event: after a network outage Pessoa10's botd went on as nobody
  // (every write "violates row-level security", claims "permission denied for function is_member", the
  // WhatsApp card refused) and never said so (25/10). So once a minute the server is asked who this is;
  // a clear "no" (not a network failure) twice in a row restarts botd, which signs in again.
  let refused = 0;
  setInterval(() => {
    void client.auth.getUser().then(({ data, error }) => {
      // The server away (down, or its machine resting: 5xx) isn't a "no" either.
      const offline = !!error && (/fetch failed|network|timeout|ENOTFOUND|ECONN|not reachable/i.test(String(error.message)) || ((error as { status?: number }).status ?? 0) >= 500);
      if (offline) return;
      refused = data?.user && !error ? 0 : refused + 1;
      if (refused >= 2) {
        console.error(`lost the session (${error?.message ?? "no user"}); restarting to sign in again`);
        setTimeout(() => process.exit(75), 1000);
      }
    }).catch(() => {});
  }, 60_000).unref();
  if (remote.encrypted) { console.log("e2e: on"); void remote.sealHistory().catch((e) => console.error("e2e: sealing history:", e)); }
  // Google signed in through the project's shared client: fresh tokens come from its Edge Function.
  setSharedGoogle(async (refresh_token) => {
    const { data, error } = await client.functions.invoke("google-oauth", { body: { action: "refresh", refresh_token } });
    return error ? { error: error.message } : data;
  });
  setInterval(() => void refresh(remote.settings().default_model ?? "auto"), 30_000).unref();
  // You approve new accounts: a request while the app is closed opens it hidden, to tell you.
  // In local mode the access list is at the central point (asked as this computer, bolso/link.ts).
  const central = bolso && active && bolso.link ? { link: bolso.link, user: active.user_id } : null;
  if (!independent && ROLE === "host") void watchAccessRequests(central ? centralAccess((path) => central.link.call(central.user, path)) : client).catch(() => {});
  // Bots na nuvem: the Mac hands the cloud what it needs when you turn it on; the logins of the Bots'
  // browsers go to the cloud and come back (both sides).
  if (!independent && ROLE === "host") startCloudEnrollment(remote, client, config, dataDir);
  // The account's time zone is this Mac's (the Bots' routines and the admin's map use it).
  if (ROLE === "host") void remote.syncTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone).catch((e) => console.error("timezone:", e?.message ?? e));
  // The admin's live map (Ao vivo): this Mac's approximate city once a day, unless the person turned it off.
  if (!independent && ROLE === "host") startCityReports({
    share: async () => { await remote.refreshSettings(); return remote.settings().share_city !== false; },
    // Local mode: the panel's city is at the central point (bolso/signals.ts); this computer's row keeps it too.
    save: async (p) => { await remote.saveLocation(p); if (central) await saveCity(central.link, central.user, p); }, log: (m) => console.log(m),
  });
  // Disco quase cheio: the main Bot says so once, with the biggest files in the Bots' folder (disk-watch.ts).
  if (ROLE === "host") startDiskWatch(() => remote);
  store = remote;
  if (independent) {
    shutdown = async () => { await remote.close(); bolso!.server.close(); await bolso!.db.close(); };
  } else {
    const stopLogins = startLoginsSync(remote, client, dataDir, ROLE, () => !(agent?.working ?? false), { cameBack });
    const brains = startBrainsSync(remote, client, dataDir, ROLE, () => !(agent?.working ?? false), { cameBack });
    brainsReady = brains.ready;
    shutdown = async (o = {}) => { await stopLogins({ wake: o.wakeComputer }); await brains.stop(); await lease?.release(); await remote.close(); };
    // The Mac, and Bots na nuvem gets turned on: the hand-off now (not in a minute), no new work, what
    // runs finishes, the logins and brains go up, and botd starts again standing by (waitWhileCloudOn).
    if (ROLE === "host") watchCloudTurnOn(() => remote.settings().cloud_standby === true, {
      // The brains' sign-ins go up first: the cloud took the first messages without them and said
      // "não está pronto" until this Mac stopped, minutes later (Alex, 31/10).
      turnedOn: () => brains.push().then(() => enrollOnce(client, config, dataDir, me, true)).then((r) => console.log(`cloud: hand-off ${r}`)),
      stopClaiming: () => remote.stopClaiming(), working: () => agent?.working ?? false,
      stop: () => { void shutdown({ wakeComputer: true }).finally(() => process.exit(0)); },
    });
  }
  console.log(`botd ${VERSION} on ${active ? "this computer's database" : "Supabase"} as ${session.user.email} — workspace ${workspaceRoot}`);
  if (independent) {
    console.log("Bots independente pronto em " + bolso!.url);
  } else if (bolso && active) {
    // The iPhone reaches this Mac through the bridge (relay/): its address and this Mac's id go in the pairing QR.
    const bridge = bridgeIdentity(dataPath("bolso", "ponte.json"));
    // The routines' webhooks wait at the central point; its knock comes through the bridge (hook-mailbox.ts).
    const mailbox = central ? startHookMailbox({ store: remote, userId: central.user, link: central.link, bridgeHost: bridge.host, log: (m) => console.log(m) }) : null;
    connectBridge({ bridge: process.env.BOTD_PONTE ?? DEFAULT_BRIDGE, id: bridge, local: bolso.url, log: (m) => console.log(m), onWake: mailbox ? () => mailbox.wake() : undefined });
    // Alex's panel: what this computer's apps and botd would have written to the server (bolso/signals.ts).
    if (central && ROLE === "host") startSignals({ db: bolso.db, userId: central.user, link: central.link, version: VERSION, file: dataPath("bolso", "sinais.json"), log: (m) => console.log(m) });
  }
  if (bolso && active && (!independent || existsSync(dataPath("migrado.json")))) {
    // Backup no iCloud: once a day, sealed with the account's key, unless turned off in Ajustes (bolso/sem-backup).
    // The attachments go too, incrementally (backup.ts): bolso/arquivos into a sealed store beside the backups.
    startBackups({ db: bolso.db, key: () => loadKey(dataDir), userId: active.user_id, off: () => existsSync(dataPath("bolso", "sem-backup")), log: (m) => console.log(m),
      attach: { files: bolso.files, cache: dataPath("bolso", "anexos-backup.json"), status: dataPath("bolso", "backup-status.json") } });
  } else if (bolso && !active && ROLE === "host") {
    // "Trazendo seus dados": everything the account reads on the server comes into this computer's database,
    // then once more for what arrived meanwhile; then botd starts again on it, once no Bot is working.
    const user = { id: session.user.id, email: session.user.email ?? "" };
    void (async () => {
      const progress = (c: { table: string; server: number; here: number; skipped?: string }) =>
        writeFileSync(dataPath("bolso", "progresso.json"), JSON.stringify({ ...c, at: new Date().toISOString() }));
      // What changed here the last time (and didn't reach the server yet) goes first; then this database
      // mirrors the server, so nothing deleted on either side comes back (Alex 14/11).
      if (await sendBack(client, bolso.db, user, (m) => console.log(m)) === null) return;
      await bringHome(client, bolso.db, user, progress, bolso.files);
      const counts = await bringHome(client, bolso.db, user, progress, bolso.files);
      const short = counts.filter((c) => c.table === "arquivos" ? c.skipped || c.here < c.server : !c.skipped && c.here < c.server);
      if (short.length) { console.error("bolso: faltou trazer", short.map((c) => `${c.table} ${c.here}/${c.server}`).join(", ")); return; }
      await markInSync(bolso.db, user.id);
      markActive({ user_id: user.id, email: user.email, since: new Date().toISOString(), counts });
      console.log(`bolso: dados trazidos (${counts.reduce((n, c) => n + c.here, 0)} linhas); recomeçando no banco deste computador`);
      // The central point hears it (moved.ts): a new computer of this account won't bring from the old server again.
      // Not linked yet (a new computer): said after the restart, once the app signs in here.
      await bolso.movedSaid().catch(() => false);
      while ((agent as Agent | null)?.working) await new Promise((r) => setTimeout(r, 5000));
      await shutdown?.();
      process.exit(0);   // the LaunchAgent starts botd again, now on this computer's database
    })().catch((e: Error) => {
      console.error("bolso: trazer os dados:", e.message);
      // Not stuck at "37 de 37" forever (16/11): botd starts again in a minute and tries once more.
      setTimeout(() => process.exit(1), 60_000);
    });
  } else if (!bolso && ROLE === "host" && existsSync(dataPath("bolso", "banco")) && !existsSync(dataPath("bolso", "enviado"))) {
    // The switch turned off: what changed on this computer while it was the server goes to the server,
    // deletions included (Alex 14/11: deleted Bots were back). What doesn't go now goes at the next start.
    const me = { id: session.user.id };
    void (async () => {
      const { db } = await openBolso(dataPath("bolso", "banco"));
      try {
        await installNotes(db);
        const r = (await needsSendBack(db)) ? await sendBack(client, db, me, (m) => console.log(m)) : { left: 0 };
        // All there: no need to open this database again at every start until the switch is on again.
        if (r && !r.left) writeFileSync(dataPath("bolso", "enviado"), new Date().toISOString(), { mode: 0o600 });
      } finally { await db.close(); }
    })().catch((e: Error) => console.error("bolso: levar as mudanças ao servidor:", e.message));
  }
} else {
  // Local mode also serves the HTTP API the Mac app's LocalBotdStore talks to.
  const local = new Store(join(dataDir, "store.json"));
  store = local;
  const server = createApi(local, agentFor(local), token);
  server.listen(port, "127.0.0.1", () => {
    writeFileSync(join(dataDir, "botd.json"), JSON.stringify({ port, version: VERSION, pid: process.pid }), { mode: 0o600 });
    console.log(`botd ${VERSION} local on http://127.0.0.1:${port} — data ${dataDir}, workspace ${workspaceRoot}`);
  });
  shutdown = async () => { local.flush(); server.close(); };
}

await brainsReady;
agentFor(store).start();
// Apps conectados (app-api.ts): other apps on this computer read the Bots with a key of their own. Not in the cloud copy.
if (!independent && ROLE === "host") void startAppApi(store, VERSION).then((s) => console.log(`apps: reading on ${JSON.stringify(s.address())}`), (e) => console.error("apps:", e));
// Agent updates without a new app (agent-update.ts): a minute up counts as a good start.
setTimeout(() => bootOk(), 60_000).unref();
// The cloud copy is updated with its container, not by itself; it hands back when the Mac returns.
if (!independent && ROLE === "host") startAgentUpdates({
  busy: () => agentFor(store).busy,
  restart: () => { void shutdown().finally(() => process.exit(0)); },
  // The agent's files are private (supabase/functions/download): asked with this account's session.
  link: store.functionFetch ? async (file) => {
    const r = await store.functionFetch!("download", { file });
    if (!r.ok) throw new Error(`download link ${r.status}`);
    return ((await r.json()) as { url: string }).url;
  } : undefined,
});
if (lease) keepLease(lease, { stopClaiming, working: () => agentFor(store).working, stop: () => { void shutdown().finally(() => process.exit(0)); } });
// The local voice server, kept up to date with the copy botd carries (voice-upgrade.ts); never during a call.
const onCall = () => store.all("messages").some((m) => m.payload?.voice_call && Date.now() - Date.parse(m.created_at) < 10 * 60_000);
const upgradeVoice = () => void upgradeVoiceServer(onCall).then((r) => console.log(`voice: ${r}`), (e) => console.error("voice upgrade:", e));
if (!independent && ROLE === "host") {
  setTimeout(upgradeVoice, 3 * 60_000).unref();
  setInterval(upgradeVoice, 12 * 3600_000).unref();
}
// botd runs until it's stopped: its other timers don't hold the process open (tests close them),
// so this one does. Without it, a dropped connection left nothing to wait for and botd ended.
setInterval(() => {}, 60 * 60_000);

for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
  process.on(sig, () => { void shutdown().finally(() => process.exit(0)); });
}
// Windows has no SIGTERM: the app that started botd asks it to stop by closing its stdin.
if (process.platform === "win32" && process.env.BOTD_STOP_ON_STDIN_END) {
  process.stdin.on("end", () => { void shutdown().finally(() => process.exit(0)); }).resume();
}
