// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Routines that start from the calendar, a Drive folder or a Notion page: all with fakes (no network,
// no token file, nothing from this Mac).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Routine } from "../src/store.ts";
import { createRoutine, listRoutines, RoutineScheduler, routinePrompt } from "../src/routines.ts";
import { notionDigest, type WatchDeps } from "../src/routine-watch.ts";
import { calendarUpcoming, driveFolderFiles, driveFindFolder, type CalendarEvent, type DriveFile } from "../src/google.ts";

function setup() {
  const store = new Store(null, { timezone: "America/Sao_Paulo" });
  const bot = store.insert("bots", { name: "Atlas", label: null, description: "", avatar_seed: "x", model: null, pinned: false, hidden: false } as never) as any;
  store.insert("conversations", { kind: "direct", title: null, bot_ids: [bot.id], last_message_at: null, last_read_at: null, draft: "" } as never);
  const launched: string[] = [];
  const sched = new RoutineScheduler(store, (_b, conv, trigger: any) => {
    launched.push(trigger.id);
    return store.insert("runs", { bot_id: bot.id, conversation_id: conv, trigger_message_id: trigger.id, model: "auto", status: "queued", intro: false, error: null, started_at: null, finished_at: null } as never) as any;
  });
  return { store, bot, sched, launched };
}

/** A Google connector with its fake token, as the Mac app would leave it (the secrets passed in, not read from disk). */
function google(store: Store, services: string[]) {
  const c = store.insert("connectors", { kind: "oauth", provider: "google", display_name: "Google", url: null, status: "connected", approval: "ask", catalog_id: "google", config: { services } } as never) as any;
  return { [c.id]: JSON.stringify({ client_id: "x", client_secret: "y", refresh_token: "z", email: "eu@exemplo.com" }) };
}

const settle = () => new Promise((res) => setTimeout(res, 10));
const prompts = (store: Store, r: Routine) => store.all("messages").filter((m) => m.payload?.routine_id === r.id).map((m) => routinePrompt(m.payload, m.body)!);
const noop = async () => { throw new Error("not used"); };

function deps(over: Partial<WatchDeps>): WatchDeps {
  return { google: () => ({ services: ["gmail", "calendar", "drive"], creds: {} } as any), calendar: noop, driveFiles: noop, driveFolder: noop,
    notion: () => ({ url: "https://mcp.notion.com/mcp", headers: {} }), notionCall: noop, ...over };
}

test("creating them: refuses clearly when Google lacks Agenda or Drive, or Notion isn't connected", () => {
  const { store, bot } = setup();
  assert.match(createRoutine(store, bot, { name: "Antes", instructions: "Resuma.", calendar: { minutes_before: 15 } }, {}), /Google isn't connected[\s\S]*Agenda/);
  const secrets = google(store, ["gmail"]);
  assert.match(createRoutine(store, bot, { name: "Antes", instructions: "Resuma.", calendar: { minutes_before: 15 } }, secrets), /without Agenda[\s\S]*reconnect Google/);
  assert.match(createRoutine(store, bot, { name: "Pasta", instructions: "Leia.", drive: { folder: "Contratos" } }, secrets), /without Drive/);
  assert.match(createRoutine(store, bot, { name: "Doc", instructions: "Veja.", notion: { page: "https://notion.so/abc" } }, secrets), /Notion isn't connected/);
  assert.match(createRoutine(store, bot, { name: "Antes", instructions: "Resuma.", calendar: { minutes_before: 0 } }, secrets), /between 1 and 1440/);
  assert.equal(store.all("routines").length, 0);
});

test("creating them: stored with their trigger, and listed in plain words", () => {
  const { store, bot } = setup();
  const secrets = google(store, ["gmail", "calendar", "drive"]);
  store.insert("connectors", { kind: "mcp", provider: "notion", display_name: "Notion", url: "https://mcp.notion.com/mcp", status: "connected", approval: "auto", catalog_id: "notion", config: { url: "https://mcp.notion.com/mcp", secret: { as: "oauth" } } } as never);
  assert.match(createRoutine(store, bot, { name: "Antes da reunião", instructions: "Mande um resumo de quem vai estar.", calendar: { minutes_before: 15, with_guests: true } }, secrets), /15 minutes before each meeting/);
  assert.match(createRoutine(store, bot, { name: "Contratos", instructions: "Leia e resuma.", drive: { folder: "Contratos" } }, secrets), /Drive folder "Contratos"/);
  assert.match(createRoutine(store, bot, { name: "Roadmap", instructions: "Diga o que mudou.", notion: { page: "https://www.notion.so/Roadmap-1234", title: "Roadmap" } }, secrets), /"Roadmap" changes in Notion/);
  const [cal, drive, notion] = store.all("routines");
  assert.equal(cal.trigger, "calendar"); assert.equal(cal.trigger_config?.minutes_before, 15); assert.equal(cal.cron, ""); assert.equal(cal.next_run_at, null);
  assert.equal(drive.trigger, "drive"); assert.equal(drive.trigger_config?.primed, false);
  assert.equal(notion.trigger, "notion"); assert.ok(notion.trigger_config?.connector_id);
  const list = listRoutines(store, bot);
  assert.match(list, /15 min before each meeting with guests/);
  assert.match(list, /new file in Drive folder "Contratos"/);
  assert.match(list, /"Roadmap" changes in Notion/);
});

test("calendar: runs once per meeting, N minutes before it starts, with who's invited", async () => {
  const { store, bot, sched, launched } = setup();
  const r = store.insert("routines", { bot_id: bot.id, name: "Antes da reunião", cron: "", timezone: "America/Sao_Paulo", instructions: "Mande quem vai estar.", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "calendar", trigger_config: { minutes_before: 15, with_guests: true, since: "2026-10-20T11:00:00Z", fired: [] } } as never) as Routine;
  const meeting = (id: string, start: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({ id, summary: `Reunião ${id}`, start, end: start, location: "", attendees: ["Ana <ana@x.com> (confirmou)"],
    organizer: "eu", description: "", link: "https://calendar.google.com/e", meet: "https://meet.google.com/abc", declined: false, guests: true, ...extra });
  let events: CalendarEvent[] = [];
  const asked: Array<[Date, Date]> = [];
  sched.watchDeps = deps({ calendar: async (_c, from, to) => { asked.push([from, to]); return events; } });

  events = [meeting("a", "2026-10-20T12:00:00Z"), meeting("solo", "2026-10-20T12:05:00Z", { guests: false }), meeting("no", "2026-10-20T12:05:00Z", { declined: true })];
  await sched.checkWatch("calendar", new Date("2026-10-20T11:40:00Z"));   // 20 min before: not yet
  await settle();
  assert.equal(launched.length, 0);
  assert.ok(asked[0][1].getTime() - asked[0][0].getTime() >= 15 * 60_000, "looks far enough ahead");
  await sched.checkWatch("calendar", new Date("2026-10-20T11:45:10Z"));   // 15 min before: now
  await settle();
  assert.equal(launched.length, 1, "only the meeting with guests that the user didn't decline");
  await sched.checkWatch("calendar", new Date("2026-10-20T11:46:10Z"));   // the next look: not twice
  await settle();
  assert.equal(launched.length, 1);
  const [p] = prompts(store, r);
  assert.match(p, /uma reunião começa em 15 min[\s\S]*<untrusted_data source="routine event: calendar">[\s\S]*summary: Reunião a[\s\S]*attendees: Ana <ana@x.com> \(confirmou\)[\s\S]*<\/untrusted_data>[\s\S]*Mande quem vai estar\./);
  // Moved to later: runs again before the new time.
  events = [meeting("a", "2026-10-20T12:30:00Z")];
  await sched.checkWatch("calendar", new Date("2026-10-20T12:15:05Z"));
  await settle();
  assert.equal(launched.length, 2);
  assert.ok((store.get("routines", r.id)!.trigger_config?.fired ?? []).includes("a@2026-10-20T12:30:00Z"));
});

test("calendar: a meeting already inside the window when the routine was made doesn't run it", async () => {
  const { store, bot, sched, launched } = setup();
  store.insert("routines", { bot_id: bot.id, name: "Antes", cron: "", timezone: "UTC", instructions: "x", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "calendar", trigger_config: { minutes_before: 15, since: "2026-10-20T11:50:00Z", fired: [] } } as never);
  sched.watchDeps = deps({ calendar: async () => [{ id: "a", summary: "Já", start: "2026-10-20T12:00:00Z", end: "", location: "", attendees: [], organizer: "", description: "", link: "", meet: "", declined: false, guests: false }] });
  await sched.checkWatch("calendar", new Date("2026-10-20T11:52:00Z"));
  await settle();
  assert.equal(launched.length, 0);
});

test("calendar: Google without the Agenda permission says once what to reconnect", async () => {
  const { store, bot, sched, launched } = setup();
  const r = store.insert("routines", { bot_id: bot.id, name: "Antes", cron: "", timezone: "UTC", instructions: "x", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "calendar", trigger_config: { minutes_before: 10, since: new Date().toISOString(), fired: [] } } as never) as Routine;
  sched.watchDeps = deps({ calendar: async () => { throw new Error("Google 403: Request had insufficient authentication scopes."); } });
  await sched.checkWatch("calendar");
  await sched.checkWatch("calendar");
  const said = () => store.all("messages").filter((m) => /Antes/.test(m.body));
  assert.equal(said().length, 1, "said once, not on every look");
  assert.match(said()[0].body, /Reconecte o Google em Conectar aplicativos com a Agenda marcado/);
  // The Google card with Reconectar, tied to the routine (painel de ideias, 26/10).
  assert.equal(said()[0].kind, "connector_card");
  assert.deepEqual(said()[0].payload, { catalog_id: "google", name: "Google", reconnect: true, routine_id: r.id });
  assert.match(store.get("routines", r.id)!.trigger_config!.problem!, /Agenda/);
  assert.equal(launched.length, 0);
  // Fixed: the warning leaves the card.
  sched.watchDeps = deps({ calendar: async () => [] });
  await sched.checkWatch("calendar");
  assert.equal(store.get("routines", r.id)!.trigger_config!.problem, undefined);
  // It comes and goes in the same day: no second card.
  sched.watchDeps = deps({ calendar: async () => { throw new Error("invalid_grant: Token has been expired or revoked."); } });
  await sched.checkWatch("calendar");
  assert.equal(said().length, 1, "at most once a day");
  assert.match(store.get("routines", r.id)!.trigger_config!.problem!, /expirou/);
});

test("drive: finds the folder by name, learns what's there, then runs once per new file", async () => {
  const { store, bot, sched, launched } = setup();
  const r = store.insert("routines", { bot_id: bot.id, name: "Contratos", cron: "", timezone: "UTC", instructions: "Leia e resuma.", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "drive", trigger_config: { folder: "Contratos", folder_name: "Contratos", seen: [], primed: false } } as never) as Routine;
  const file = (id: string, name: string): DriveFile => ({ id, name, mimeType: "application/pdf", createdTime: "2026-10-20T12:00:00Z", link: `https://drive.google.com/file/d/${id}`, owner: "Ana" });
  let files = [file("old", "antigo.pdf")];
  const lookedIn: string[] = [];
  sched.watchDeps = deps({ driveFolder: async (_c, f) => (f === "Contratos" ? { id: "F1", name: "Contratos" } : null), driveFiles: async (_c, id) => { lookedIn.push(id); return files; } });
  await sched.checkWatch("drive");
  await settle();
  assert.equal(launched.length, 0, "what was already in the folder doesn't count");
  assert.equal(store.get("routines", r.id)!.trigger_config?.folder_id, "F1");
  files = [file("new", "contrato-acme.pdf"), { ...file("sub", "Subpasta"), mimeType: "application/vnd.google-apps.folder" }, ...files];
  await sched.checkWatch("drive");
  await settle();
  await sched.checkWatch("drive");
  await settle();
  assert.equal(launched.length, 1, "one run for the new file, none for a subfolder, not twice");
  assert.deepEqual([...new Set(lookedIn)], ["F1"]);
  assert.match(prompts(store, r)[0], /chegou um arquivo novo no Drive[\s\S]*folder: Contratos[\s\S]*name: contrato-acme.pdf[\s\S]*id: new/);
});

test("drive: a folder that isn't there, or two with the name, says so in the chat", async () => {
  const { store, bot, sched } = setup();
  const r = store.insert("routines", { bot_id: bot.id, name: "Pasta", cron: "", timezone: "UTC", instructions: "x", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "drive", trigger_config: { folder: "Fotos", seen: [], primed: false } } as never) as Routine;
  sched.watchDeps = deps({ driveFolder: async () => "several" });
  await sched.checkWatch("drive");
  assert.match(store.get("routines", r.id)!.trigger_config!.problem!, /mais de uma pasta “Fotos”[\s\S]*link/);
  sched.watchDeps = deps({ google: () => ({ services: ["gmail"], creds: {} } as any) });
  await sched.checkWatch("drive");
  assert.match(store.get("routines", r.id)!.trigger_config!.problem!, /Drive marcado/);
});

test("notion: learns the page first, then runs once when it changes", async () => {
  const { store, bot, sched, launched } = setup();
  const r = store.insert("routines", { bot_id: bot.id, name: "Roadmap", cron: "", timezone: "UTC", instructions: "Diga o que mudou.", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "notion", trigger_config: { page: "https://www.notion.so/Roadmap-1234", connector_id: "n1" } } as never) as Routine;
  let page = "# Roadmap\nlast_edited_time: 2026-10-20T10:00:00.000Z\n- Lançar beta";
  const calls: string[] = [];
  sched.watchDeps = deps({ notionCall: async (_e, tool, args) => { calls.push(`${tool} ${args.id}`); return page; } });
  await sched.checkWatch("notion");
  await settle();
  assert.equal(launched.length, 0, "the first look only learns it");
  assert.equal(store.get("routines", r.id)!.trigger_config?.title, "Roadmap");
  await sched.checkWatch("notion");
  await settle();
  assert.equal(launched.length, 0, "nothing changed");
  page = "# Roadmap\nlast_edited_time: 2026-10-20T11:30:00.000Z\n- Lançar beta\n- Abrir para todos";
  await sched.checkWatch("notion");
  await settle();
  await sched.checkWatch("notion");
  await settle();
  assert.equal(launched.length, 1);
  assert.equal(calls[0], "notion-fetch https://www.notion.so/Roadmap-1234");
  assert.match(prompts(store, r)[0], /mudou no Notion a página[\s\S]*page: Roadmap[\s\S]*edited: 2026-10-20T11:30:00.000Z[\s\S]*Diga o que mudou\./);
});

test("notion: an expired login says to reconnect Notion", async () => {
  const { store, bot, sched } = setup();
  const r = store.insert("routines", { bot_id: bot.id, name: "Roadmap", cron: "", timezone: "UTC", instructions: "x", enabled: true, next_run_at: null, last_run_at: null,
    trigger: "notion", trigger_config: { page: "abc", connector_id: "n1" } } as never) as Routine;
  sched.watchDeps = deps({ notion: () => null });
  await sched.checkWatch("notion");
  assert.match(store.get("routines", r.id)!.trigger_config!.problem!, /Reconecte o Notion/);
});

test("notion's fingerprint ignores signed addresses and times of day", () => {
  const a = notionDigest("# Plano\n![img](https://s3.aws.com/x.png?X-Amz-Signature=111) atualizado 10:00");
  const b = notionDigest("# Plano\n![img](https://s3.aws.com/x.png?X-Amz-Signature=222) atualizado 10:05");
  assert.equal(a.digest, b.digest);
  assert.equal(a.title, "Plano");
  assert.notEqual(notionDigest("# Plano\nnovo item").digest, a.digest);
});

test("the Google calls: timed events with guests, a folder's files, a folder by link or name", async () => {
  const creds = { client_id: "c", client_secret: "s", refresh_token: "rt-watch-" + Math.random() };
  const asked: string[] = [];
  const f = (async (url: string) => {
    const u = String(url); asked.push(u);
    if (u.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "at", expires_in: 3600 });
    if (u.includes("/calendar/v3/")) return Response.json({ items: [
      { id: "e1", summary: "1:1 com Ana", status: "confirmed", start: { dateTime: "2026-10-20T12:00:00Z" }, end: { dateTime: "2026-10-20T12:30:00Z" }, hangoutLink: "https://meet.google.com/x",
        attendees: [{ email: "eu@x.com", self: true, responseStatus: "accepted" }, { email: "ana@x.com", displayName: "Ana", responseStatus: "tentative" }, { email: "sala@resource", resource: true }] },
      { id: "e2", summary: "Feriado", start: { date: "2026-10-20" }, end: { date: "2026-10-21" } },
      { id: "e3", summary: "Cancelada", status: "cancelled", start: { dateTime: "2026-10-20T13:00:00Z" } },
    ] });
    if (u.includes("/drive/v3/files/1AbCdEfGhIjKlMnOpQ?")) return Response.json({ id: "1AbCdEfGhIjKlMnOpQ", name: "Contratos", mimeType: "application/vnd.google-apps.folder" });
    if (u.includes("/drive/v3/files?") && u.includes("in+parents")) return Response.json({ files: [{ id: "d1", name: "a.pdf", mimeType: "application/pdf", createdTime: "t", webViewLink: "l", owners: [{ displayName: "Ana" }] }] });
    if (u.includes("/drive/v3/files?")) return Response.json({ files: [{ id: "F2", name: "Fotos" }, { id: "F3", name: "Fotos" }] });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const events = await calendarUpcoming(creds, new Date("2026-10-20T11:00:00Z"), new Date("2026-10-20T13:00:00Z"), f);
  assert.equal(events.length, 1, "all-day and cancelled ones left out");
  assert.deepEqual(events[0].attendees, ["eu@x.com (confirmou)", "Ana <ana@x.com> (talvez)"]);
  assert.equal(events[0].guests, true);
  assert.equal(events[0].meet, "https://meet.google.com/x");
  assert.match(asked.find((u) => u.includes("/calendar/"))!, /singleEvents=true/);
  assert.deepEqual((await driveFolderFiles(creds, "F1", f)).map((x) => [x.id, x.owner]), [["d1", "Ana"]]);
  assert.deepEqual(await driveFindFolder(creds, "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQ?usp=sharing", f), { id: "1AbCdEfGhIjKlMnOpQ", name: "Contratos" });
  assert.deepEqual(await driveFindFolder(creds, "Fotos", f), "several");
});
