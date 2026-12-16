// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The supervisor of Bots na nuvem: one process on the botd machine (machine 1), the only thing there
// that holds the provider's key. It:
//  - asks the database (cloud_supervisor_poll, with its secret) who turned the cloud on, and takes the
//    sealed hand-offs (seal.ts) to set up each person's standby botd: a container of their own
//    (botd-<id>, its own Docker network, BOTD_ROLE=cloud), signed in with the one-time sign-in;
//  - is each botd's way to its computer (exec-protocol.ts): a socket on 127.0.0.1:47998 inside that
//    botd's container (socat, entered into its network namespace) that runs commands only in that
//    person's computer, wakes it, and keeps its screens' ports open there, through SSH to the machine
//    that keeps it (bots-<id> container, a few per machine, placement.ts);
//  - answers on a public port (WAKE_PORT) so a visit wakes this machine when work arrives for someone
//    whose Mac is off (migration 0042's trigger; InstaBox pauses idle machines);
//  - puts computers to sleep when their person's Mac is back (the cloud copy isn't working).
// Run as root (nsenter, docker): node src/cloud/supervisor.ts, settings in the environment
// (/etc/bots-nuvem/env, see botd/scripts/nuvem.ts which sets it all up).

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createServer, type Server, type Socket } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { chownSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { openWith, type Handoff } from "./seal.ts";
import { DEFAULT_CENTRAL } from "../bolso/central.ts";
import { place, shortId, DEFAULT_CAPACITY, type Placement } from "./placement.ts";
import { providerFromEnv, type CloudProvider, type SshAccess } from "./provider.ts";
import { readRequest, frame, exitFrame, shJoin, shQuote, STDOUT, STDERR, FAIL, REPLY, EXEC_PORT, type Request } from "./exec-protocol.ts";

// ── settings ──────────────────────────────────────────────────────────────

export type Config = {
  stateDir: string;
  supabaseUrl: string; supabaseKey: string;
  secret: string; privateKeyPem: string;
  /** The central point (central/, Cloudflare), where each botd's state goes for the admin panel (/cloud/v1/health), and
   *  the token it takes there (its CLOUD_SUPERVISOR_TOKEN; by default this supervisor's secret, the same value). */
  centralUrl: string; centralToken: string;
  botdImage: string; computerImage: string;
  capacity: number; wakePort: number;
  /** The botd containers' user (the image's "bots"). */
  uid: number;
  /** Docker on the computer machines (the SSH user isn't root there). */
  remoteDocker: string;
};

export function configFromEnv(env = process.env): Config {
  const need = (k: string) => { const v = env[k]; if (!v) throw new Error(`${k} is missing`); return v; };
  const keyFile = need("BOTS_SUPERVISOR_KEY_FILE");
  return {
    stateDir: env.BOTS_STATE_DIR ?? "/srv/bots-nuvem",
    supabaseUrl: need("SUPABASE_URL").replace(/\/$/, ""), supabaseKey: need("SUPABASE_PUBLISHABLE_KEY"),
    secret: need("BOTS_SUPERVISOR_SECRET"), privateKeyPem: readFileSync(keyFile, "utf8"),
    centralUrl: (env.BOTD_CENTRAL ?? DEFAULT_CENTRAL).replace(/\/+$/, ""), centralToken: env.CLOUD_SUPERVISOR_TOKEN || need("BOTS_SUPERVISOR_SECRET"),
    botdImage: env.BOTS_BOTD_IMAGE ?? "bots-botd:latest", computerImage: env.BOTS_COMPUTER_IMAGE ?? "bots-computer:latest",
    capacity: Number(env.BOTS_COMPUTERS_PER_MACHINE ?? DEFAULT_CAPACITY), wakePort: Number(env.BOTS_WAKE_PORT ?? 47900),
    uid: Number(env.BOTS_BOTD_UID ?? 1000), remoteDocker: env.BOTS_REMOTE_DOCKER ?? "sudo -n docker",
  };
}

// ── small helpers ─────────────────────────────────────────────────────────

function run(bin: string, args: string[], opts: { input?: string; timeoutMs?: number } = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    const child = execFile(bin, args, { timeout: opts.timeoutMs ?? 120_000, maxBuffer: 16 << 20 }, (e, stdout, stderr) =>
      done({ code: e ? (typeof (e as { code?: unknown }).code === "number" ? (e as { code: number }).code : 1) : 0, out: String(stdout), err: String(stderr) }));
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}
const docker = (args: string[], opts?: { input?: string; timeoutMs?: number }) => run("docker", args, opts);
const alive = (c: ChildProcess | null | undefined) => !!c && c.exitCode === null && c.signalCode === null;

/** The ports a botd uses for screen n: noVNC 47079+n and DevTools 47221+n here, 6079+n and 9221+n in the computer. */
export function screenForwards(computerIp: string, screens = 8): string[] {
  const out: string[] = [];
  for (let n = 1; n <= screens; n++) {
    out.push("-L", `127.0.0.1:${47079 + n}:${computerIp}:${6079 + n}`, "-L", `127.0.0.1:${47221 + n}:${computerIp}:${9221 + n}`);
  }
  return out;
}

/** The computer container's `docker run` (systemd inside, like the Mac's VM; its home and /workspace kept in volumes). */
export function computerRunArgs(short: string, image: string): string[] {
  return ["run", "-d", "--name", `bots-${short}`, "--hostname", "bots-computer", "--network", `bc-${short}`, "--restart", "unless-stopped",
    // systemd as PID 1 needs a writable cgroup tree: on InstaBox (Docker 29, cgroup v2) only the host's,
    // bound in, works without --privileged (tried 20/10: private namespaces, SYS_ADMIN alone, exit at once).
    "--cgroupns", "host", "-v", "/sys/fs/cgroup:/sys/fs/cgroup:rw", "--tmpfs", "/run", "--tmpfs", "/run/lock", "--security-opt", "seccomp=unconfined", "--security-opt", "apparmor=unconfined",
    "--shm-size", "1g", "--memory", "2g", "--pids-limit", "2048",
    "-v", `bots-${short}-home:/home/bots`, "-v", `bots-${short}-work:/workspace`, image];
}

// ── SSH to a computer machine ─────────────────────────────────────────────

/** One machine's SSH: our key, its short certificate (InstaBox) and a shared connection (ControlMaster). */
class SshLink {
  readonly machine: string;
  private provider: CloudProvider;
  private dir: string;
  private access: SshAccess | null = null;
  private master: ChildProcess | null = null;
  constructor(machine: string, provider: CloudProvider, dir: string) { this.machine = machine; this.provider = provider; this.dir = dir; }

  private get key() { return join(this.dir, "id_ed25519"); }
  private get cert() { return join(this.dir, `${this.machine}-cert.pub`); }
  private get knownHosts() { return join(this.dir, `${this.machine}.known_hosts`); }
  private get sock() { return join(this.dir, `${this.machine}.sock`); }

  /** Ready to use: a key, a certificate good for a while more, the shared connection up. */
  async ready() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!existsSync(this.key)) {
      const r = await run("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "bots-nuvem", "-f", this.key]);
      if (r.code !== 0) throw new Error(`ssh-keygen: ${r.err}`);
    }
    const expires = this.access?.expiresAt ? Date.parse(this.access.expiresAt) : this.access ? Infinity : 0;
    if (expires - Date.now() < 30 * 60_000) {
      this.access = await this.provider.sshAccess(this.machine, readFileSync(`${this.key}.pub`, "utf8"), 6 * 3600);
      if (this.access.certificate) writeFileSync(this.cert, this.access.certificate.trim() + "\n", { mode: 0o600 });
      // By name, also from inside a botd's network (its resolver works there; the gateway's certificate
      // names the host, so an address by number wouldn't match it: tried 20/10).
      writeFileSync(this.knownHosts, (this.access.knownHostsLine ?? "") + "\n", { mode: 0o600 });
      if (this.master) { this.master.kill(); this.master = null; } // a new certificate: a new connection
    }
    if (!alive(this.master)) {
      rmSync(this.sock, { force: true });
      this.master = spawn("ssh", [...this.auth(), "-M", "-N", "-S", this.sock, "-o", "ControlPersist=no", "-o", "ServerAliveInterval=15", this.target()], { stdio: "ignore" });
      for (let i = 0; i < 40 && !existsSync(this.sock); i++) await new Promise((r) => setTimeout(r, 250));
      if (!existsSync(this.sock)) throw new Error(`can't reach machine ${this.machine} over SSH`);
    }
  }

  private auth(): string[] {
    const a = this.access!;
    const strict = a.knownHostsLine ? ["-o", `UserKnownHostsFile=${this.knownHosts}`, "-o", "StrictHostKeyChecking=yes"] : ["-o", "StrictHostKeyChecking=accept-new"];
    const identity = this.access?.certificate ? ["-i", this.key, "-o", `CertificateFile=${this.cert}`, "-o", "IdentitiesOnly=yes"] : process.env.BOTS_CLOUD_SSH_KEY ? ["-i", process.env.BOTS_CLOUD_SSH_KEY] : [];
    return ["-p", String(a.port), "-o", "BatchMode=yes", ...strict, ...identity];
  }
  private target() { return `${this.access!.username}@${this.access!.host}`; }

  /** A command on the machine over the shared connection (its stdio piped). */
  spawn(remote: string): ChildProcess {
    return spawn("ssh", [...this.auth(), "-S", this.sock, this.target(), "--", remote], { stdio: ["pipe", "pipe", "pipe"] });
  }
  async run(remote: string, opts: { input?: string; timeoutMs?: number } = {}) {
    await this.ready();
    return run("ssh", [...this.auth(), "-S", this.sock, this.target(), "--", remote], opts);
  }
  /** The ssh arguments for a separate connection (the tunnels, from inside a botd's network: its own login). */
  tunnelArgs(forwards: string[]): string[] {
    return [...this.auth(), "-N", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", ...forwards, this.target()];
  }
}

// ── the computers ─────────────────────────────────────────────────────────

type UserRec = { short: string; machine?: string; envHash?: string; lastUse?: number };
type State = { users: Record<string, UserRec> };

export class Supervisor {
  private cfg: Config;
  private provider: CloudProvider;
  private state: State;
  private links = new Map<string, SshLink>();
  private tunnels = new Map<string, { child: ChildProcess; pid: number; ip: string }>();
  private bridges = new Map<string, { child: ChildProcess; pid: number; server: Server }>();
  private stateCache = new Map<string, { at: number; value: "running" | "stopped" }>();
  private ensuring = new Map<string, Promise<{ ok: boolean; error?: string }>>();

  constructor(cfg: Config, provider: CloudProvider) {
    this.cfg = cfg; this.provider = provider;
    mkdirSync(join(cfg.stateDir, "users"), { recursive: true, mode: 0o700 });
    mkdirSync(join(cfg.stateDir, "run"), { recursive: true, mode: 0o700 });
    try { this.state = JSON.parse(readFileSync(this.stateFile, "utf8")) as State; } catch { this.state = { users: {} }; }
  }
  private get stateFile() { return join(this.cfg.stateDir, "state.json"); }
  private save() { writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2), { mode: 0o600 }); }
  private user(id: string): UserRec { return (this.state.users[id] ??= { short: shortId(id) }); }

  private link(machine: string) {
    let l = this.links.get(machine);
    if (!l) { l = new SshLink(machine, this.provider, join(this.cfg.stateDir, "ssh")); this.links.set(machine, l); }
    return l;
  }

  private async computerMachines(): Promise<string[]> {
    return (await this.provider.list({ role: "computers" })).map((m) => m.id).sort();
  }

  /** The machine that keeps this person's computer (placed the first time). */
  private async machineOf(userId: string): Promise<string> {
    const u = this.user(userId);
    const placement: Placement = Object.fromEntries(Object.entries(this.state.users).filter(([, r]) => r.machine).map(([id, r]) => [id, r.machine!]));
    const m = place(userId, placement, await this.computerMachines(), this.cfg.capacity);
    if (!m) throw new Error("every cloud machine is full");
    if (u.machine !== m) { u.machine = m; this.save(); }
    return m;
  }

  /** Wakes the person's computer: its machine, its container (made the first time), the tunnels to its screens. */
  ensure(userId: string): Promise<{ ok: boolean; error?: string }> {
    let p = this.ensuring.get(userId);
    if (!p) {
      p = this.doEnsure(userId).catch((e) => ({ ok: false, error: (e as Error).message })).finally(() => this.ensuring.delete(userId));
      this.ensuring.set(userId, p);
    }
    return p;
  }

  private async doEnsure(userId: string): Promise<{ ok: boolean; error?: string }> {
    const u = this.user(userId);
    u.lastUse = Date.now();
    const machine = await this.machineOf(userId);
    await this.provider.wake(machine);
    const link = this.link(machine);
    await link.ready();
    const D = this.cfg.remoteDocker, n = `bots-${u.short}`;
    const script = [
      `${D} image inspect ${shQuote(this.cfg.computerImage)} >/dev/null 2>&1 || { echo "no-image"; exit 3; }`,
      `${D} network inspect bc-${u.short} >/dev/null 2>&1 || ${D} network create bc-${u.short} >/dev/null`,
      `${D} container inspect ${n} >/dev/null 2>&1 || ${D} ${shJoin(computerRunArgs(u.short, this.cfg.computerImage))} >/dev/null`,
      `[ "$(${D} container inspect -f '{{.State.Running}}' ${n})" = true ] || ${D} start ${n} >/dev/null`,
      // Its first screen up (systemd brings it, a few seconds after starting).
      `for i in $(seq 1 90); do ${D} exec ${n} sh -c 'test -e /tmp/.X11-unix/X1' 2>/dev/null && break; sleep 1; done`,
      `${D} container inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' ${n}`,
    ].join("\n");
    const r = await link.run(script, { timeoutMs: 5 * 60_000 });
    if (r.out.includes("no-image")) return { ok: false, error: `the computer image isn't on ${machine} yet (botd/scripts/nuvem.ts setup)` };
    const ip = r.out.trim().split("\n").at(-1)?.trim() ?? "";
    if (r.code !== 0 || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return { ok: false, error: `couldn't start the computer: ${(r.err || r.out).trim().slice(-300)}` };
    await this.tunnel(userId, link, ip);
    this.stateCache.set(userId, { at: Date.now(), value: "running" });
    this.save();
    return { ok: true };
  }

  /** The computer's screens' ports on the botd's own 127.0.0.1 (an ssh inside the botd container's network). */
  private async tunnel(userId: string, link: SshLink, ip: string) {
    const u = this.user(userId);
    const pid = await this.botdPid(u.short);
    if (!pid) throw new Error("the cloud botd isn't running");
    const cur = this.tunnels.get(userId);
    if (cur && alive(cur.child) && cur.pid === pid && cur.ip === ip) return;
    cur?.child.kill();
    const child = spawn("nsenter", ["-t", String(pid), "-n", "ssh", ...link.tunnelArgs(screenForwards(ip))], { stdio: "ignore" });
    child.on("exit", (code) => { if (code) console.error(`tunnel ${u.short}: ssh ended (${code})`); });
    this.tunnels.set(userId, { child, pid, ip });
    await new Promise((r) => setTimeout(r, 1_500)); // the forwards listening before the first connection
  }

  async computerState(userId: string): Promise<"running" | "stopped"> {
    const hit = this.stateCache.get(userId);
    if (hit && Date.now() - hit.at < 10_000) return hit.value;
    const u = this.user(userId);
    let value: "running" | "stopped" = "stopped";
    if (u.machine) {
      const m = await this.provider.get(u.machine).catch(() => null);
      if (m?.state === "running") {
        const r = await this.link(u.machine).run(`${this.cfg.remoteDocker} container inspect -f '{{.State.Running}}' bots-${u.short} 2>/dev/null`, { timeoutMs: 30_000 }).catch(() => null);
        const t = this.tunnels.get(userId);
        value = r?.out.trim() === "true" && !!t && alive(t.child) && t.pid === (await this.botdPid(u.short)) ? "running" : "stopped";
      }
    }
    this.stateCache.set(userId, { at: Date.now(), value });
    return value;
  }

  async stopComputer(userId: string) {
    const u = this.user(userId);
    this.tunnels.get(userId)?.child.kill(); this.tunnels.delete(userId);
    this.stateCache.delete(userId);
    if (!u.machine) return;
    const m = await this.provider.get(u.machine).catch(() => null);
    if (m?.state !== "running") return; // asleep already: nothing running to stop
    await this.link(u.machine).run(`${this.cfg.remoteDocker} stop -t 20 bots-${u.short} >/dev/null 2>&1 || true`, { timeoutMs: 60_000 }).catch(() => {});
  }

  /** argv in the person's computer, as its user, in workdir (/workspace by default). */
  async execIn(userId: string, argv: string[], workdir?: string): Promise<ChildProcess> {
    const u = this.user(userId);
    if (!u.machine) throw new Error("the computer isn't set up yet");
    u.lastUse = Date.now();
    const link = this.link(u.machine);
    await link.ready();
    return link.spawn(`${this.cfg.remoteDocker} exec -i -u bots -e HOME=/home/bots -w ${shQuote(workdir ?? "/workspace")} bots-${u.short} ${shJoin(argv)}`);
  }

  // ── one botd's requests (exec-protocol.ts) ────────────────────────────

  async serve(userId: string, sock: Socket) {
    // A botd that hangs up first (its command timed out) left an EPIPE with no listener, and that
    // took the whole supervisor down every minute (20/10): a closed socket is just closed.
    sock.on("error", () => {});
    let request: Request, rest: Buffer;
    try { ({ request, rest } = await readRequest(sock)); } catch (e) { if (!sock.destroyed) sock.end(frame(FAIL, (e as Error).message)); return; }
    try {
      if (request.op === "state") return void sock.end(frame(REPLY, JSON.stringify({ state: await this.computerState(userId) })));
      if (request.op === "ensure") return void sock.end(frame(REPLY, JSON.stringify(await this.ensure(userId))));
      if (request.op === "stop") { await this.stopComputer(userId); return void sock.end(frame(REPLY, JSON.stringify({ ok: true }))); }
      const child = await this.execIn(userId, request.argv, request.workdir);
      pipeExec(sock, child, rest);
    } catch (e) {
      console.error(`supervisor: ${request.op} for ${userId.slice(0, 8)} failed: ${(e as Error).message}`);
      if (!sock.destroyed) sock.end(frame(FAIL, (e as Error).message));
    }
  }

  // ── the botd containers ───────────────────────────────────────────────

  private userDir(short: string) { return join(this.cfg.stateDir, "users", short); }

  private async botdPid(short: string): Promise<number | null> {
    const r = await docker(["container", "inspect", "-f", "{{.State.Running}} {{.State.Pid}}", `botd-${short}`]);
    const [running, pid] = r.out.trim().split(" ");
    return r.code === 0 && running === "true" && Number(pid) > 0 ? Number(pid) : null;
  }

  /** What the hand-off brings, as the cloud botd's files (0600, its user's). */
  writeHandoff(userId: string, h: Handoff) {
    const u = this.user(userId), base = this.userDir(u.short), data = join(base, "data", "botd");
    for (const d of [data, join(base, "data", "work"), join(base, "data", "home")]) mkdirSync(d, { recursive: true, mode: 0o700 });
    const put = (p: string, text: string) => { writeFileSync(p, text, { mode: 0o600 }); try { chownSync(p, this.cfg.uid, this.cfg.uid); } catch { /* not root (tests) */ } };
    put(join(data, "handoff.json"), JSON.stringify({ token_hash: h.token_hash }));
    put(join(data, "supabase.json"), JSON.stringify({ url: this.cfg.supabaseUrl, publishable_key: this.cfg.supabaseKey }));
    if (h.e2e_key) put(join(data, "e2e.key"), h.e2e_key); else rmSync(join(data, "e2e.key"), { force: true });
    put(join(data, "cloud-logins.key"), h.logins_key);
    const env = Object.entries(h.env ?? {}).filter(([k]) => /^[A-Z][A-Z0-9_]*$/.test(k)).map(([k, v]) => `${k}=${String(v).replace(/\n/g, "")}`).join("\n");
    writeFileSync(join(base, "env"), env + "\n", { mode: 0o600 });
    for (const d of [join(base, "data"), data, join(base, "data", "work"), join(base, "data", "home")]) { try { chownSync(d, this.cfg.uid, this.cfg.uid); } catch { /* tests */ } }
    u.envHash = createHash("sha256").update(env).digest("hex");
    this.save();
  }

  async startBotd(userId: string, fresh = false) {
    const u = this.user(userId), name = `botd-${u.short}`, base = this.userDir(u.short);
    if (!existsSync(join(base, "data", "botd"))) return; // never handed off
    if (fresh) await docker(["rm", "-f", name]);
    else if ((await docker(["container", "inspect", name])).code === 0) { await docker(["start", name]); return; }
    if ((await docker(["network", "inspect", `bn-${u.short}`])).code !== 0) await docker(["network", "create", `bn-${u.short}`]);
    const r = await docker(["run", "-d", "--name", name, "--restart", "always", "--network", `bn-${u.short}`, "--memory", "1536m", "--pids-limit", "1024",
      "--env-file", join(base, "env"),
      "-e", "BOTD_ROLE=cloud", "-e", "BOTD_COMPUTER=cloud", "-e", "BOTD_DATA_DIR=/data/botd", "-e", "BOTD_WORKSPACE=/data/work", "-e", "HOME=/data/home",
      "-e", `BOTD_CLOUD_EXEC_PORT=${EXEC_PORT}`,
      "-v", `${join(base, "data")}:/data`, this.cfg.botdImage]);
    if (r.code !== 0) console.error(`botd ${u.short}: ${r.err.trim()}`);
    else console.log(`botd ${u.short}: started`);
  }

  async removeBotd(userId: string) {
    const u = this.user(userId);
    await docker(["rm", "-f", `botd-${u.short}`]);
    await this.stopComputer(userId);
    const b = this.bridges.get(userId);
    if (b) { b.child.kill(); b.server.close(); this.bridges.delete(userId); }
    console.log(`botd ${u.short}: removed (the cloud was turned off)`);
  }

  /** The socket on 127.0.0.1:47998 inside each running botd's network, to its own requests only. */
  async bridge(userId: string) {
    const u = this.user(userId);
    const pid = await this.botdPid(u.short);
    const cur = this.bridges.get(userId);
    if (!pid) { if (cur) { cur.child.kill(); cur.server.close(); this.bridges.delete(userId); } return; }
    if (cur && alive(cur.child) && cur.pid === pid) return;
    if (cur) { cur.child.kill(); cur.server.close(); }
    // A new botd (it restarted): its old tunnels belonged to the old network.
    this.tunnels.get(userId)?.child.kill(); this.tunnels.delete(userId); this.stateCache.delete(userId);
    const path = join(this.cfg.stateDir, "run", `${u.short}.sock`);
    rmSync(path, { force: true });
    // Half-open: the botd ends its side when the command's stdin ends; the output still comes back.
    const server = createServer({ allowHalfOpen: true }, (s) => void this.serve(userId, s));
    await new Promise<void>((r) => server.listen(path, r));
    // -t: socat closes a connection 0.5 s after one side's end by default; the botd ends its side right
    // after the request, so every answer slower than that (waking the computer, a long command) was cut
    // off (EPIPE, 20/10: "o computador não abria"). Up to 2 hours to answer.
    const child = spawn("nsenter", ["-t", String(pid), "-n", "socat", "-t", "7200", `TCP-LISTEN:${EXEC_PORT},bind=127.0.0.1,reuseaddr,fork`, `UNIX-CONNECT:${path}`], { stdio: "ignore" });
    this.bridges.set(userId, { child, pid, server });
  }

  // ── the loop ──────────────────────────────────────────────────────────

  async poll(): Promise<PollRow[]> {
    const r = await fetch(`${this.cfg.supabaseUrl}/rest/v1/rpc/cloud_supervisor_poll`, {
      method: "POST", headers: { apikey: this.cfg.supabaseKey, "Content-Type": "application/json" },
      body: JSON.stringify({ p_secret: this.cfg.secret }), signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new Error(`cloud_supervisor_poll: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return (await r.json()) as PollRow[];
  }

  async round() {
    const rows = await this.poll();
    for (const row of rows) {
      const u = this.user(row.user_id);
      if (row.handoff) {
        const h = openWith(this.cfg.privateKeyPem, row.handoff) as Handoff | null;
        if (h?.token_hash && h.logins_key) {
          this.writeHandoff(row.user_id, h);
          console.log(`botd ${u.short}: hand-off from ${h.from}`);
          await this.startBotd(row.user_id, true); // signs in with it as it starts
        } else console.error(`botd ${u.short}: a hand-off that doesn't open with this supervisor's key`);
      }
      const cloudWorking = row.lease_kind === "cloud" && row.lease_expires_at && Date.parse(row.lease_expires_at) > Date.now();
      if (row.enabled) await this.startBotd(row.user_id);
      // Turned off: only once the cloud copy let go of the account (it finishes what's running and sends the
      // logins back to the Mac first). Removed at once, that hand-back and the work in progress were cut.
      else if (!cloudWorking && (await docker(["container", "inspect", `botd-${u.short}`])).code === 0) await this.removeBotd(row.user_id);
      await this.bridge(row.user_id);
      // The Mac has the account (or nobody's working in the cloud): its computer there sleeps after 10 minutes unused.
      if (!cloudWorking && u.machine && Date.now() - (u.lastUse ?? 0) > 10 * 60_000 && this.tunnels.has(row.user_id)) await this.stopComputer(row.user_id);
    }
    await this.watch(rows).catch((e) => console.error("watch:", (e as Error).message));
  }

  // ── health: each botd's state and log for the admin panel, and a dead sign-in replaced ──

  private reportedAt = 0;
  private signedInAt = new Map<string, number>();

  /** A botd whose sign-in died loops on "isn't signed in" until a new one comes. That used to need the
   *  person's Mac (its hand-off), the very thing the cloud is for not needing (Pessoa7, 22/10): the
   *  supervisor asks for a one-time sign-in itself (cloud-signin, with its secret) and restarts it.
   *  Once a minute, every botd's state and last lines go to the admin panel (the central point's /cloud/v1/health). */
  async watch(rows: PollRow[]) {
    const now = Date.now(), report = now - this.reportedAt > 60_000;
    const out: Array<{ key: string; user_id: string | null; state: string; restarts: number; started_at: string | null; log: string }> = [];
    for (const row of rows) {
      const u = this.user(row.user_id), name = `botd-${u.short}`;
      const i = await docker(["container", "inspect", "-f", "{{.State.Status}}|{{.RestartCount}}|{{.State.StartedAt}}", name]);
      if (i.code !== 0) { if (report) out.push({ key: `botd:${row.user_id}`, user_id: row.user_id, state: row.enabled ? "missing" : "off", restarts: 0, started_at: null, log: "" }); continue; }
      const [state, restarts, started] = i.out.trim().split("|");
      const logs = await run("sh", ["-c", `docker logs --tail ${report ? 100 : 12} --timestamps ${shQuote(name)} 2>&1`]);
      const tail = logs.out.trim().split("\n");
      if (row.enabled && signedOut(tail.slice(-3).join("\n")) && now - (this.signedInAt.get(row.user_id) ?? 0) > 10 * 60_000) {
        this.signedInAt.set(row.user_id, now);
        await this.signInAgain(row.user_id).catch((e) => console.error(`botd ${u.short}: signing in again failed: ${(e as Error).message}`));
      }
      if (report) out.push({ key: `botd:${row.user_id}`, user_id: row.user_id, state, restarts: Number(restarts) || 0, started_at: started?.startsWith("0001") ? null : started, log: scrubLog(logs.out) });
    }
    if (!report) return;
    this.reportedAt = now;
    const own = await run("journalctl", ["-u", "bots-nuvem", "-n", "80", "--no-pager", "-o", "short-iso"]);
    // First, so it stays when there are more botds than the central point takes in one report (45).
    out.unshift({ key: "supervisor", user_id: null, state: "running", restarts: 0, started_at: null, log: scrubLog(own.out) });
    const r = await fetch(...healthReport(this.cfg, out));
    if (!r.ok) console.error(`cloud health: ${r.status} ${(await r.text()).slice(0, 200)}`);
  }

  /** A new one-time sign-in for this person's botd (cloud-signin), then a restart that uses it. */
  async signInAgain(userId: string) {
    const u = this.user(userId), data = join(this.userDir(u.short), "data", "botd");
    if (!existsSync(data)) return;
    const r = await fetch(`${this.cfg.supabaseUrl}/functions/v1/cloud-signin`, {
      method: "POST", headers: { apikey: this.cfg.supabaseKey, "Content-Type": "application/json" },
      body: JSON.stringify({ secret: this.cfg.secret, user_id: userId }), signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new Error(`cloud-signin ${r.status} ${(await r.text()).slice(0, 200)}`);
    const { token_hash } = await r.json() as { token_hash?: string };
    if (!token_hash) throw new Error("cloud-signin gave no sign-in");
    // The server that gave the sign-in goes with it: a botd handed off before the move to the new server
    // kept the old address, where this sign-in can't work, and restarted in a loop (Pessoa7, 31/10).
    for (const [name, text] of [["handoff.json", JSON.stringify({ token_hash })], ["supabase.json", JSON.stringify({ url: this.cfg.supabaseUrl, publishable_key: this.cfg.supabaseKey })]]) {
      const p = join(data, name);
      writeFileSync(p, text, { mode: 0o600 });
      try { chownSync(p, this.cfg.uid, this.cfg.uid); } catch { /* not root (tests) */ }
    }
    await docker(["restart", `botd-${u.short}`]);
    console.log(`botd ${u.short}: its sign-in had ended; signed in again by the supervisor`);
  }

  /** Answers anything on the wake port (a visit is what wakes this machine) and polls at once. */
  wakeServer() {
    return createHttpServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" }); res.end("ok\n");
      if (req.url?.startsWith("/wake")) void this.round().catch((e) => console.error("round:", (e as Error).message));
    }).listen(this.cfg.wakePort, "0.0.0.0");
  }
}

/** The state of each botd for the admin panel's Nuvem, at the central point (central/src/notes.ts /cloud/v1/health,
 *  up to 45 rows). It used to go to the old server's cloud_supervisor_report. */
export function healthReport(cfg: Pick<Config, "centralUrl" | "centralToken">, rows: unknown[]): [string, RequestInit] {
  return [`${cfg.centralUrl}/cloud/v1/health`, {
    method: "POST", headers: { authorization: `Bearer ${cfg.centralToken}`, "content-type": "application/json" },
    body: JSON.stringify({ rows: rows.slice(0, 45) }), signal: AbortSignal.timeout(30_000),
  }];
}

/** A botd's last lines say it has no working sign-in. */
export function signedOut(lines: string): boolean {
  return /isn't signed in|session lost|app sign-in hand-off failed/.test(lines);
}

/** Tokens and keys out of a log before it leaves the machine (the admin panel shows it). */
export function scrubLog(text: string): string {
  return text
    .replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[token]")
    .replace(/\b(sk|pk|rk|ibk|xai|ghp|gho|ghs|github_pat|sb_secret|sb_publishable|AIza)[-_][\w-]{10,}/g, "[chave]")
    .replace(/(token_hash|refresh_token|access_token|password|secret|api[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1$2[oculto]")
    .slice(-60_000);
}

export type PollRow = { user_id: string; enabled: boolean; handoff: string | null; mac_seen: boolean; lease_kind: string | null; lease_expires_at: string | null };

/** A command's output as frames on the socket; the socket's bytes (after the request) as its stdin. */
export function pipeExec(sock: Socket, child: ChildProcess, firstStdin: Buffer = Buffer.alloc(0)) {
  if (firstStdin.length) child.stdin?.write(firstStdin);
  sock.on("data", (b) => child.stdin?.write(b));
  sock.on("end", () => child.stdin?.end());
  sock.on("error", () => child.kill());
  sock.on("close", () => { if (child.exitCode === null) child.kill(); });
  sock.resume();
  child.stdin?.on("error", () => {});
  child.stdout?.on("data", (b: Buffer) => sock.write(frame(STDOUT, b)));
  child.stderr?.on("data", (b: Buffer) => sock.write(frame(STDERR, b)));
  child.on("error", (e) => { if (!sock.destroyed) sock.end(frame(FAIL, e.message)); });
  child.on("close", (code) => { if (!sock.destroyed) sock.end(exitFrame(code ?? 255)); });
}


if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cfg = configFromEnv();
  const sup = new Supervisor(cfg, await providerFromEnv());
  sup.wakeServer();
  console.log(`bots-nuvem supervisor: wake port ${cfg.wakePort}, state in ${cfg.stateDir}`);
  const loop = async () => { try { await sup.round(); } catch (e) { console.error("round:", (e as Error).message); } };
  await loop();
  setInterval(loop, Number(process.env.BOTS_POLL_MS ?? 15_000));
}
