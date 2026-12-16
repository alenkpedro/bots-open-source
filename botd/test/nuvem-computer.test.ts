// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Bots na nuvem, the computer side: the cloud botd's commands going through the supervisor's socket
// (stdin, stdout, stderr, exit code, as limactl shell gives them), placing computers on machines, the
// InstaBox API as the docs describe it, and the logins going to the cloud and back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { gzipSync } from "node:zlib";
import { execThrough, cloudCall } from "../src/cloud/exec-client.ts";
import { readRequest, frame, REPLY, shJoin, parseRequest } from "../src/cloud/exec-protocol.ts";
import { pipeExec, screenForwards, computerRunArgs } from "../src/cloud/supervisor.ts";
import { place, shortId } from "../src/cloud/placement.ts";
import { InstaBox } from "../src/cloud/instabox.ts";
import { parseHosts } from "../src/cloud/ssh-host.ts";
import { LoginsSync, packCommand, UNPACK_COMMAND, type SyncDeps, type LoginsMeta } from "../src/cloud/logins-sync.ts";
import { newKey, sealBytes } from "../src/e2e.ts";

/** A supervisor stand-in: exec runs argv here (bash), the rest answers as the real one does. */
async function fakeSupervisor() {
  const seen: unknown[] = [];
  const server = createServer({ allowHalfOpen: true }, async (sock) => {
    const { request, rest } = await readRequest(sock);
    seen.push(request);
    if (request.op !== "exec") return void sock.end(frame(REPLY, JSON.stringify(request.op === "state" ? { state: "running" } : { ok: true })));
    pipeExec(sock, spawn(request.argv[0], request.argv.slice(1), { cwd: request.workdir, stdio: ["pipe", "pipe", "pipe"] }), rest);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as AddressInfo).port, seen, close: () => server.close() };
}

function capture() {
  const out = new PassThrough(), err = new PassThrough();
  let o = "", e = "";
  out.on("data", (b) => { o += b; }); err.on("data", (b) => { e += b; });
  return { out, err, text: () => ({ o, e }) };
}

test("a command in the cloud computer: stdin in, stdout and stderr out apart, the exit code back", async () => {
  const sup = await fakeSupervisor();
  const io = capture();
  const stdin = new PassThrough();
  const done = execThrough(["bash", "-c", "tr a-z A-Z; echo oops >&2; exit 7"], "/tmp", { stdin, stdout: io.out, stderr: io.err }, sup.port);
  stdin.write("hello "); stdin.end("world\n");
  assert.equal(await done, 7);
  assert.deepEqual(io.text(), { o: "HELLO WORLD\n", e: "oops\n" });
  assert.deepEqual(sup.seen[0], { op: "exec", argv: ["bash", "-c", "tr a-z A-Z; echo oops >&2; exit 7"], workdir: "/tmp" });
  sup.close();
});

test("big output (a screenshot in base64) arrives whole", async () => {
  const sup = await fakeSupervisor();
  const io = capture();
  const stdin = new PassThrough(); stdin.end();
  assert.equal(await execThrough(["bash", "-c", "head -c 3000000 /dev/zero | base64 -w0"], undefined, { stdin, stdout: io.out, stderr: io.err }, sup.port), 0);
  assert.equal(io.text().o.trim().length, 4_000_000);
  sup.close();
});

test("control requests answer JSON; an unreachable supervisor answers null (the computer counts as off)", async () => {
  const sup = await fakeSupervisor();
  assert.deepEqual(await cloudCall({ op: "state" }, 5_000, sup.port), { state: "running" });
  assert.deepEqual(await cloudCall({ op: "ensure" }, 5_000, sup.port), { ok: true });
  sup.close();
  assert.equal(await cloudCall({ op: "state" }, 2_000, sup.port), null);
  const io = capture(); const stdin = new PassThrough(); stdin.end();
  assert.equal(await execThrough(["true"], undefined, { stdin, stdout: io.out, stderr: io.err }, sup.port), 255);
  assert.match(io.text().e, /can't reach/);
});

test("requests are checked; commands are quoted for the remote shell", () => {
  assert.throws(() => parseRequest('{"op":"exec","argv":[]}'), /argv/);
  assert.throws(() => parseRequest('{"op":"rm"}'), /unknown op/);
  assert.equal(shJoin(["bash", "-lc", "echo 'oi' && ls $HOME"]), `bash -lc 'echo '\\''oi'\\'' && ls $HOME'`);
  assert.equal(shJoin(["env", "DISPLAY=:2", "xdotool"]), "env DISPLAY=:2 xdotool");
});

test("the tunnel opens every screen's viewer and DevTools where botd expects them (as on the Mac)", () => {
  const f = screenForwards("172.18.0.2", 2);
  assert.deepEqual(f, ["-L", "127.0.0.1:47080:172.18.0.2:6080", "-L", "127.0.0.1:47222:172.18.0.2:9222", "-L", "127.0.0.1:47081:172.18.0.2:6081", "-L", "127.0.0.1:47223:172.18.0.2:9223"]);
  const run = computerRunArgs("abc123", "bots-computer:latest");
  assert.ok(run.includes("bots-abc123") && run.includes("bc-abc123") && run.includes("bots-abc123-home:/home/bots"));
  assert.ok(!run.includes("--privileged"), "the computer isn't privileged");
});

test("placing computers: each stays where it is, a new one goes where there's room, none when all are full", () => {
  const machines = ["m1", "m2"];
  assert.equal(place("a", {}, machines, 2), "m1");
  assert.equal(place("b", { a: "m1" }, machines, 2), "m2", "the emptier machine");
  assert.equal(place("a", { a: "m2", b: "m2" }, machines, 2), "m2", "stays");
  assert.equal(place("e", { a: "m1", b: "m1", c: "m2", d: "m2" }, machines, 2), null);
  assert.equal(place("a", { a: "gone" }, machines, 2), "m1", "its machine is gone: placed again");
  assert.equal(shortId("AAAAAAAA-bbbb-4ccc-8ddd-eeeeeeeeeeee"), "aaaaaaaabbbb");
});

/** InstaBox's API as its docs describe it, enough for the provider. */
function fakeInstaBox() {
  const calls: string[] = [];
  const machines: Record<string, any> = { m_1: { id: "m_1", name: "pc-1", state: "suspended", metadata: { role: "computers" } } };
  const ops: Record<string, any> = {};
  let n = 0;
  const fetch = async (url: string | URL | Request, init: RequestInit = {}) => {
    const u = new URL(String(url)), method = init.method ?? "GET", path = u.pathname;
    calls.push(`${method} ${path}${u.search}`);
    const headers = new Headers(init.headers);
    if (headers.get("x-api-key") !== "ibk_test") return Response.json({ error: { code: "unauthenticated", message: "bad key" } }, { status: 401 });
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const op = (type: string, machineId: string) => { const id = `op_${++n}`; ops[id] = { id, type, machineId, state: "queued" }; return Response.json(ops[id], { status: 202 }); };
    if (method === "POST" && /\/(resume|start|suspend)$|^\/v1\/machines$/.test(path) && !headers.get("idempotency-key")) return Response.json({ error: { code: "bad_request", message: "Idempotency-Key" } }, { status: 400 });
    let m;
    if (method === "GET" && path === "/v1/machines") return Response.json({ machines: Object.values(machines).filter((x) => !u.searchParams.getAll("metadata").some((kv) => { const [k, v] = kv.split(":"); return x.metadata[k] !== v; })), nextCursor: null });
    if ((m = /^\/v1\/machines\/(m_\w+)$/.exec(path)) && method === "GET") return machines[m[1]] ? Response.json(machines[m[1]]) : Response.json({ error: { code: "not_found", message: "no" } }, { status: 404 });
    if ((m = /^\/v1\/machines\/(m_\w+)\/resume$/.exec(path))) return op("resume", m[1]);
    if ((m = /^\/v1\/operations\/(op_\d+)$/.exec(path))) {
      const o = ops[m[1]]; o.state = "succeeded";
      if (o.type === "resume") machines[o.machineId].state = "running";
      if (o.type === "create") machines[o.machineId] = { id: o.machineId, name: "new", state: "running", metadata: {} };
      return Response.json(o);
    }
    if (method === "POST" && path === "/v1/machines") { const id = "m_new"; return op("create", id); }
    if ((m = /^\/v1\/machines\/(m_\w+)\/exec$/.exec(path))) return Response.json({ stdout: `ran: ${body.cmd} <${body.stdin ?? ""}>`, stderr: "", exitCode: 0 });
    if ((m = /^\/v1\/machines\/(m_\w+)\/connections$/.exec(path))) return Response.json({ host: "ssh.instabox.test", port: 2222, username: m[1], certificate: "ssh-ed25519-cert-v01@openssh.com AAA", expiresAt: "2026-10-21T00:00:00Z", hostTrust: { type: "ca", publicKey: "ssh-ed25519 CAKEY" } }, { status: 201 });
    if ((m = /^\/v1\/machines\/(m_\w+)\/ports$/.exec(path))) return Response.json({ port: body.port, url: `https://${body.port}-${m[1].slice(2)}.instabox.tech` }, { status: 201 });
    return Response.json({ error: { code: "not_found", message: path } }, { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls, machines };
}

test("InstaBox: lists by label, wakes a paused machine through its operation, runs commands, signs our SSH key, publishes a port", async () => {
  const api = fakeInstaBox();
  const ib = new InstaBox("ibk_test", "https://api.instabox.test", { fetch: api.fetch });
  assert.deepEqual((await ib.list({ role: "computers" })).map((m) => m.id), ["m_1"]);
  assert.deepEqual(await ib.list({ role: "botd" }), []);
  assert.ok(api.calls.includes("GET /v1/machines?metadata=role%3Acomputers"));
  await ib.wake("m_1");
  assert.equal((await ib.get("m_1"))?.state, "running");
  assert.ok(api.calls.some((c) => c.startsWith("GET /v1/operations/op_1?wait=25s")), "follows the operation");
  assert.deepEqual(await ib.exec("m_1", "echo oi", { stdin: "x" }), { stdout: "ran: echo oi <x>", stderr: "", exitCode: 0 });
  const ssh = await ib.sshAccess("m_1", "ssh-ed25519 AAAA me");
  assert.equal(ssh.username, "m_1");
  assert.equal(ssh.knownHostsLine, "@cert-authority [ssh.instabox.test]:2222 ssh-ed25519 CAKEY");
  assert.equal(await ib.publishPort("m_1", 47900, "wake"), "https://47900-1.instabox.tech");
  assert.equal(await ib.get("m_nope"), null);
  const made = await ib.create({ name: "bots-pc-2", metadata: { role: "computers" } });
  assert.equal(made.state, "running");
  await assert.rejects(new InstaBox("wrong", "https://api.instabox.test", { fetch: api.fetch }).list(), /bad key/);
});

test("SSH hosts (the way out to Oracle): parsed from one line", () => {
  assert.deepEqual(parseHosts("botd=ubuntu@1.2.3.4, pc1=opc@5.6.7.8:2200"), [
    { name: "botd", user: "ubuntu", host: "1.2.3.4", port: 22 }, { name: "pc1", user: "opc", host: "5.6.7.8", port: 2200 }]);
  assert.throws(() => parseHosts("nope"), /name=user@host/);
});

// ── the logins ──────────────────────────────────────────────────────────

/** Two computers (the Mac's and the cloud's) sharing one database row and one Storage file. */
function world() {
  const shared = { meta: null as LoginsMeta | null, blob: null as Uint8Array | null };
  const key = newKey();
  const side = (role: "host" | "cloud", logins: { value: string }) => {
    const applied: { at: string | null } = { at: null };
    const unpacked: string[] = [];
    const deps: SyncDeps = {
      role, key,
      running: async () => true, ensure: async () => true,
      // "pack": this side's logins as a gzip, in base64 (the real one is a tar.gz of the profiles).
      run: async (cmd) => ({ exit_code: 0, output: cmd.includes("Local Storage") || true ? gzipSync(Buffer.from(logins.value)).toString("base64") : "" }),
      pipe: async (cmd, input) => {
        assert.equal(cmd, UNPACK_COMMAND);
        logins.value = (await import("node:zlib")).gunzipSync(Buffer.from(input, "base64")).toString();
        unpacked.push(logins.value);
        return { exit_code: 0, output: "unpacked\n" };
      },
      readMeta: async () => shared.meta, writeMeta: async (m) => { shared.meta = m; },
      put: async (b) => { shared.blob = b; return true; }, get: async () => shared.blob,
      applied: { read: () => applied.at, write: (at) => { applied.at = at; } },
      idle: () => true,
    };
    return { sync: new LoginsSync(deps), unpacked, logins };
  };
  return { shared, side, key };
}

test("logins: the Mac's go to the cloud when it takes over, the cloud's come back to the Mac, each only when newer", async () => {
  const w = world();
  const mac = w.side("host", { value: "mac: google, whatsapp" });
  const cloud = w.side("cloud", { value: "" });
  assert.equal(await mac.sync.push(), "sent");
  assert.equal(w.shared.meta?.logins_origin, "host");
  assert.equal(await mac.sync.push(), "same", "unchanged: not sent again");
  assert.ok(!Buffer.from(w.shared.blob!).toString().includes("whatsapp"), "sealed in Storage");

  assert.equal(await cloud.sync.pull({ wake: true }), "applied");
  assert.equal(cloud.logins.value, "mac: google, whatsapp");
  assert.equal(await cloud.sync.pull(), "nothing new");

  await new Promise((r) => setTimeout(r, 5));
  cloud.logins.value = "mac: google, whatsapp + cloud: x.com";
  assert.equal(await cloud.sync.push(), "sent");
  assert.equal(w.shared.meta?.logins_origin, "cloud");

  // The Mac back: it doesn't send its older logins over the cloud's; it takes them first.
  mac.logins.value = "mac: google, whatsapp (old)";
  assert.equal(await mac.sync.push(), "theirs first");
  assert.equal(await mac.sync.pull(), "applied");
  assert.equal(mac.logins.value, "mac: google, whatsapp + cloud: x.com");
  assert.equal(await mac.sync.pull(), "nothing new");
});

test("logins: never applied under a working Bot, nor with a bundle sealed with another key", async () => {
  const w = world();
  const mac = w.side("host", { value: "mac" });
  await mac.sync.push();
  const busy = new LoginsSync({ ...(mac.sync as any).deps, role: "cloud", idle: () => false, applied: { read: () => null, write: () => {} } });
  assert.equal(await busy.pull(), "a Bot is working");
  const wrongKey = new LoginsSync({ ...(mac.sync as any).deps, role: "cloud", key: newKey(), applied: { read: () => null, write: () => {} } });
  assert.equal(await wrongKey.pull(), "couldn't open (another key?)");
  w.shared.blob = sealBytes(w.key, Buffer.from("x"));
});

test("the pack and unpack commands are real shell (bash -n) and keep to the profiles' login files", async () => {
  for (const cmd of [packCommand(true), packCommand(false), UNPACK_COMMAND]) {
    const r = spawn("bash", ["-n"], { stdio: ["pipe", "ignore", "pipe"] });
    let err = ""; r.stderr.on("data", (b) => { err += b; });
    r.stdin.end(cmd);
    assert.equal(await new Promise((res) => r.on("close", res)), 0, err);
  }
  assert.ok(!packCommand(false).includes("Local Storage"));
  assert.match(packCommand(true), /\.bot-chrome-b-\*/);
});
