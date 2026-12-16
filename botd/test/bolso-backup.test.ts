// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Backup no iCloud with the attachments (Alex 14/11, "sem perder nada"): the pictures and files in bolso/arquivos go
// into a sealed, content-addressed store beside the backups, only the new ones each day, with a sealed list per
// backup; what no kept backup lists leaves the store; the limits leave the oldest out and say so. "Restaurar de um
// backup" brings them back where they were, asks iCloud for the ones it moved off the disk, and tries again later
// for any that didn't come. And the central point hears, once, that the account's data came home (moved.ts).
// Temp folders only: no real iCloud, no real central point.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startBolso } from "../src/bolso/index.ts";
import { addAccount } from "../src/bolso/server.ts";
import { handleStorage, putObject } from "../src/bolso/storage.ts";
import { attachStore, listBackups, makeBackup, openAttachList } from "../src/bolso/backup.ts";
import { cameHomeVia, reportMoved } from "../src/bolso/moved.ts";
import type { CentralLink } from "../src/bolso/link.ts";

const fresh = () => { const d = join(mkdtempSync(join(tmpdir(), "bolso-bkp-")), "bolso"); mkdirSync(d); return d; };
const icloud = () => join(mkdtempSync(join(tmpdir(), "icloud-")), ".bots", "backups");
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const blobs = (store: string) => existsSync(store) ? (readdirSync(store, { recursive: true }) as string[]).filter((f) => /[0-9a-f]{64}$/.test(f)) : [];
const day = (d: number) => new Date(`2026-11-${String(d).padStart(2, "0")}T12:00:00Z`);

/** A computer with an account and three attachments uploaded the way the apps do (storage rules included). */
async function computer() {
  const dir = fresh();
  const srv = await startBolso({ dir, port: 0 });
  const id = await addAccount(srv.db, null, "pessoa@test");
  const claims = { sub: id, role: "authenticated" };
  const put = async (name: string, bytes: Uint8Array) => {
    const r = await putObject(srv.db, claims, srv.files, "uploads", `${id}/${name}`, bytes, "image/png", true);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const pics = { "foto.png": randomBytes(3000), "nota.txt": Buffer.from("segredo da Lupa"), "fotos/praia.png": randomBytes(5000) };
  for (const [n, b] of Object.entries(pics)) await put(n, b);
  return { dir, srv, id, claims, put, pics };
}

test("backup with attachments: sealed in a store beside it, only the new ones each day, the list sealed too", async () => {
  const c = await computer(), key = randomBytes(32), folder = icloud();
  const opts = { files: c.srv.files, cache: join(c.dir, "anexos-backup.json"), status: join(c.dir, "backup-status.json") };
  const first = await makeBackup(c.srv.db, key, c.id, folder, day(1), opts);
  const store = attachStore(folder, c.id);
  assert.equal(blobs(store).length, 3);
  for (const b of blobs(store)) assert.ok(!readFileSync(join(store, b)).includes(Buffer.from("segredo da Lupa")), "nothing readable in iCloud");
  assert.ok(!readFileSync(first.replace(/\.bak$/, ".anexos")).includes(Buffer.from("foto.png")), "not even the names");
  assert.equal(openAttachList(first, randomBytes(32)), null, "the list opens only with the key");
  const list = openAttachList(first, key)!;
  assert.deepEqual(list.files.map((f) => f.path).sort(), [`uploads/${c.id}/foto.png`, `uploads/${c.id}/fotos/praia.png`, `uploads/${c.id}/nota.txt`]);
  assert.deepEqual([read(opts.status).files, read(opts.status).bytes, read(opts.status).skipped], [3, 8015, 0]);

  // The next day: nothing new is written (the blobs keep their dates); one new picture is one new blob.
  const stamp = blobs(store).map((b) => statSync(join(store, b)).mtimeMs);
  await makeBackup(c.srv.db, key, c.id, folder, day(2), opts);
  assert.deepEqual(blobs(store).map((b) => statSync(join(store, b)).mtimeMs), stamp);
  await c.put("nova.png", randomBytes(100));
  await makeBackup(c.srv.db, key, c.id, folder, day(3), opts);
  assert.equal(blobs(store).length, 4);
  // The same bytes under another name are one blob.
  await c.put("copia.png", c.pics["foto.png"]);
  await makeBackup(c.srv.db, key, c.id, folder, day(4), opts);
  assert.equal(blobs(store).length, 4);
  c.srv.server.close(); await c.srv.db.close();
});

test("the store keeps only what a kept backup lists; an iCloud placeholder counts as there", async () => {
  const c = await computer(), key = randomBytes(32), folder = icloud(), store = attachStore(folder, c.id);
  const opts = { files: c.srv.files, cache: join(c.dir, "anexos-backup.json") };
  await makeBackup(c.srv.db, key, c.id, folder, day(1), opts);
  // The picture is deleted in the app: it stays while a kept backup lists it, and leaves with the last of them.
  const r = await handleStorage(c.srv.db, c.claims, c.srv.files, "DELETE", "/storage/v1/object/uploads", {}, Buffer.from(JSON.stringify({ prefixes: [`${c.id}/nota.txt`] })));
  assert.equal(r.status, 200);
  for (let d = 2; d <= 7; d++) await makeBackup(c.srv.db, key, c.id, folder, day(d), opts);
  assert.equal(blobs(store).length, 3, "day 1 still lists it");
  await makeBackup(c.srv.db, key, c.id, folder, day(8), opts);
  assert.equal(listBackups(folder, c.id).length, 7);
  assert.equal(readdirSync(folder).filter((f) => f.endsWith(".anexos")).length, 7, "the lists go with their backups");
  assert.equal(blobs(store).length, 2);
  // iCloud moved a blob off this Mac (".<id>.icloud"): it's not written again, and not removed as unknown.
  const one = blobs(store)[0], [sub, name] = one.split("/");
  renameSync(join(store, one), join(store, sub, `.${name}.icloud`));
  await makeBackup(c.srv.db, key, c.id, folder, day(9), opts);
  assert.ok(existsSync(join(store, sub, `.${name}.icloud`)) && !existsSync(join(store, one)));
  c.srv.server.close(); await c.srv.db.close();
});

test("limits: a file over the size stays out, and past the total the oldest stay out, each one named", async () => {
  const c = await computer(), key = randomBytes(32), folder = icloud();
  // Oldest to newest: praia, nota, foto.
  const f = (n: string) => join(c.srv.files, "uploads", c.id, ...n.split("/"));
  utimesSync(f("fotos/praia.png"), new Date("2026-01-01"), new Date("2026-01-01"));
  utimesSync(f("nota.txt"), new Date("2026-02-01"), new Date("2026-02-01"));
  utimesSync(f("foto.png"), new Date("2026-03-01"), new Date("2026-03-01"));
  await c.put("grande.bin", randomBytes(9000));
  const status = join(c.dir, "backup-status.json");
  const file = await makeBackup(c.srv.db, key, c.id, folder, day(1), { files: c.srv.files, status, maxFile: 8000, maxTotal: 3100 });
  const list = openAttachList(file, key)!;
  assert.deepEqual(list.files.map((x) => x.path.split("/").slice(2).join("/")), ["foto.png", "nota.txt"]);
  assert.deepEqual(list.skipped.map((x) => [x.path.split("/").slice(2).join("/"), x.why]), [["grande.bin", "too_big"], ["fotos/praia.png", "over_total"]]);
  assert.deepEqual([read(status).skipped, read(status).skipped_bytes], [2, 14000]);
  c.srv.server.close(); await c.srv.db.close();
});

test("Restaurar de um backup brings the attachments back where they were; one iCloud hasn't downloaded yet comes at a later start", async () => {
  const c = await computer(), key = randomBytes(32), folder = icloud(), store = attachStore(folder, c.id);
  const file = await makeBackup(c.srv.db, key, c.id, folder, day(1), { files: c.srv.files });
  c.srv.server.close(); await c.srv.db.close();
  // On the new Mac, one blob is still only in iCloud (a placeholder): asked for, and named as missing.
  const list = openAttachList(file, key)!, praia = list.files.find((x) => x.path.endsWith("praia.png"))!;
  const blob = join(store, praia.id.slice(0, 2), praia.id), away = `${blob}.longe`;
  renameSync(blob, away);
  writeFileSync(join(store, praia.id.slice(0, 2), `.${praia.id}.icloud`), "");
  const asked: string[][] = [];
  const dir = fresh();
  mkdirSync(join(dir, "arquivos", "velho"), { recursive: true });
  writeFileSync(join(dir, "arquivos", "velho", "x"), "de antes");
  writeFileSync(join(dir, "restaurar.json"), JSON.stringify({ file, user_id: c.id, email: "pessoa@test" }));
  const back = await startBolso({ dir, port: 0, keys: () => [key], fetchFromCloud: async (p) => { asked.push(p); } });
  const answer = read(join(dir, "restaurar-resultado.json"));
  assert.equal(answer.ok, true);
  assert.deepEqual([answer.files.restored, answer.files.missing], [2, [praia.path]]);
  assert.ok(asked[0].includes(blob), "iCloud was asked for the blob it moved away");
  // What was there before is set aside, not lost.
  const aside = readdirSync(dir).find((n) => n.startsWith("arquivos.antes-"))!;
  assert.equal(readFileSync(join(dir, aside, "velho", "x"), "utf8"), "de antes");
  // The pictures read back through the storage, with their rows from the restored database.
  const got = await handleStorage(back.db, c.claims, back.files, "GET", `/storage/v1/object/uploads/${c.id}/nota.txt`, {}, Buffer.alloc(0));
  assert.equal(got.status, 200);
  assert.equal(Buffer.from(got.body as Buffer).toString(), "segredo da Lupa");
  assert.equal((await handleStorage(back.db, c.claims, back.files, "GET", `/storage/v1/object/uploads/${c.id}/fotos/praia.png`, {}, Buffer.alloc(0))).status, 404);
  assert.ok(existsSync(join(dir, "anexos-faltando.json")));
  back.server.close(); await back.db.close();

  // iCloud finished downloading it: the next start brings it, and stops trying.
  renameSync(away, blob);
  const again = await startBolso({ dir, port: 0, keys: () => [key], fetchFromCloud: async () => {} });
  for (let i = 0; i < 50 && existsSync(join(dir, "anexos-faltando.json")); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(!existsSync(join(dir, "anexos-faltando.json")));
  assert.deepEqual(readFileSync(join(again.files, "uploads", c.id, "fotos", "praia.png")), c.pics["fotos/praia.png"]);
  again.server.close(); await again.db.close();
});

test("a backup from before the attachments still restores (the database alone)", async () => {
  const c = await computer(), key = randomBytes(32), folder = icloud();
  const file = await makeBackup(c.srv.db, key, c.id, folder, day(1));
  c.srv.server.close(); await c.srv.db.close();
  const dir = fresh();
  writeFileSync(join(dir, "restaurar.json"), JSON.stringify({ file, user_id: c.id, email: "pessoa@test" }));
  const back = await startBolso({ dir, port: 0, keys: () => [key] });
  assert.deepEqual([read(join(dir, "restaurar-resultado.json")).ok, read(join(dir, "restaurar-resultado.json")).files.restored], [true, 0]);
  back.server.close(); await back.db.close();
});

/** A link to a fake central point: which accounts this computer has a key for, and what it was told. */
function fakeLink(linked: string[], status = 200) {
  const calls: { user: string; path: string; body: unknown }[] = [];
  const link: CentralLink = {
    base: "https://central.test", has: (u) => linked.includes(u), enroll: async () => true, token: async () => "t",
    call: async (user, path, init) => { calls.push({ user, path, body: JSON.parse(String(init?.body ?? "null")) }); return new Response("{}", { status }); },
  };
  return { link, calls };
}

test("the central point hears once that the data came home: from the old server or a backup; never for a new account", async () => {
  const dir = fresh(), id = "2b7c1d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f";
  const active = (extra: object) => writeFileSync(join(dir, "ativo.json"), JSON.stringify({ user_id: id, email: "p@test", since: "x", ...extra }));
  assert.equal(cameHomeVia(dir), null);
  active({});
  assert.equal(cameHomeVia(dir), null, "a new account started empty: nothing came from anywhere");
  assert.equal(await reportMoved(dir, fakeLink([id]).link), false);
  active({ restored: "bots-2b7c1d3e-2026-11-01.bak" });
  assert.deepEqual(cameHomeVia(dir), { userId: id, via: "backup" });
  active({ counts: [{ table: "bots", server: 1, here: 1 }] });
  assert.deepEqual(cameHomeVia(dir), { userId: id, via: "server" });
  // Not linked yet (a new computer before the app signs in here), or the central point away: tried again later.
  assert.equal(await reportMoved(dir, fakeLink([]).link), false);
  assert.equal(await reportMoved(dir, null), false);
  const down = fakeLink([id], 503);
  assert.equal(await reportMoved(dir, down.link), false);
  const up = fakeLink([id]);
  assert.equal(await reportMoved(dir, up.link), true);
  assert.deepEqual(up.calls, [{ user: id, path: "/computer/v1/moved", body: { via: "server" } }]);
  assert.equal(await reportMoved(dir, up.link), true);
  assert.equal(up.calls.length, 1, "once");
});

test("startBolso says it as soon as this computer is linked", async () => {
  const dir = fresh(), id = "3b7c1d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f";
  writeFileSync(join(dir, "ativo.json"), JSON.stringify({ user_id: id, email: "p@test", since: "x", counts: [] }));
  const linked: string[] = [];
  const f = fakeLink(linked);
  const srv = await startBolso({ dir, port: 0, link: f.link });
  assert.equal(await srv.movedSaid(), false, "not linked yet");
  linked.push(id);
  assert.equal(await srv.movedSaid(), true);
  assert.deepEqual(f.calls.map((x) => x.body), [{ via: "server" }]);
  srv.stopMoved(); srv.server.close(); await srv.db.close();
});
