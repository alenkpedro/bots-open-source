// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// InstaBox (instabox.sh) as a CloudProvider, over its HTTP API (https://api.instabox.sh/v1, an
// ibk_… key in X-API-Key). No SDK: a few calls, and a fetch that tests can fake. What we learned from
// its docs (20/10/2026):
//  - Changes (create, resume, suspend, start) answer 202 with an operation: followed with
//    GET /v1/operations/{id}?wait=25s until "succeeded" or "failed"; they need an Idempotency-Key.
//  - exec runs `bash -lc` as the machine's user, up to 10 minutes, stdin up to 1 MiB, no streaming.
//  - connections signs our SSH key for a while (the machine's ID is the SSH user; the host CA comes back).
//  - A machine pauses itself after 30 idle minutes (kept unless the account has "manual lifecycle");
//    exec, SSH, or a visit to one of its public port URLs wakes it.
//  - The free plan makes machines from the agent-browser template only (standard: desktop, Chromium,
//    docker, node), 4 vCPU / 8 GB.

import { randomUUID } from "node:crypto";
import { caKnownHostsLine, type CloudProvider, type CreateOptions, type ExecResult, type Machine, type MachineState, type SshAccess } from "./provider.ts";

/** InstaBox's snapshot families as API templates (20/10: /v1/templates lists agent-browser, universal,
 *  herdr, orca): "standard" is agent-browser (desktop, Chromium), "basic" the one without a screen. */
export const TEMPLATES = { standard: "agent-browser", basic: process.env.INSTABOX_BASIC_TEMPLATE ?? "universal" } as const;
export const SIZES = { small: { vcpus: 2, memMiB: 4096 }, medium: { vcpus: 4, memMiB: 8192 }, large: { vcpus: 8, memMiB: 16384 } } as const;

type Fetch = typeof fetch;
type Operation = { id: string; machineId?: string; state: string; error?: { message?: string; code?: string } | string | null };

export class InstaBoxError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

const STATES = new Set(["creating", "starting", "running", "stopping", "stopped", "suspending", "suspended", "resuming", "deleting", "deleted", "error"]);
function toMachine(m: Record<string, unknown>): Machine {
  const state = String(m.state ?? "unknown");
  return { id: String(m.id), name: String(m.name ?? ""), state: (STATES.has(state) ? state : "unknown") as MachineState, metadata: (m.metadata as Record<string, string>) ?? {} };
}

export class InstaBox implements CloudProvider {
  readonly name = "instabox";
  private key: string;
  private base: string;
  private fetch: Fetch;
  /** The template new machines start from (the free plan allows agent-browser only). */
  template: string;

  constructor(key: string, apiUrl = "https://api.instabox.sh", opts: { fetch?: Fetch; template?: string } = {}) {
    this.key = key;
    this.base = apiUrl.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1";
    this.fetch = opts.fetch ?? fetch;
    this.template = opts.template ?? process.env.INSTABOX_TEMPLATE ?? "agent-browser";
  }

  private async call<T>(method: string, path: string, body?: unknown, opts: { idempotent?: boolean; timeoutMs?: number } = {}): Promise<T> {
    const headers: Record<string, string> = { "X-API-Key": this.key, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.idempotent) headers["Idempotency-Key"] = randomUUID();
    // 429 (the account's 32 requests at once) and 503 (no capacity) are worth a few more tries.
    for (let attempt = 0; ; attempt++) {
      const r = await this.fetch(`${this.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) });
      if (r.status === 204) return undefined as T;
      const text = await r.text();
      let json: Record<string, unknown> = {};
      try { json = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
      if (r.ok) return json as T;
      const err = (json.error ?? {}) as { code?: string; message?: string; retryable?: boolean };
      if ((r.status === 429 || r.status === 503 || err.retryable) && attempt < 4) { await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt)); continue; }
      throw new InstaBoxError(r.status, err.code ?? String(r.status), `InstaBox ${method} ${path}: ${err.message ?? text.slice(0, 200)}`);
    }
  }

  /** Follows an operation to its end (long polls of up to 25 s). */
  private async finish(op: Operation, timeoutMs = 10 * 60_000): Promise<Operation> {
    const until = Date.now() + timeoutMs;
    let cur = op;
    while (cur.state !== "succeeded" && cur.state !== "failed") {
      if (Date.now() > until) throw new Error(`InstaBox: operation ${op.id} didn't finish in time`);
      cur = await this.call<Operation>("GET", `/operations/${op.id}?wait=25s`, undefined, { timeoutMs: 40_000 });
    }
    if (cur.state === "failed") {
      const e = cur.error;
      throw new Error(`InstaBox: ${typeof e === "string" ? e : e?.message ?? "operation failed"}`);
    }
    return cur;
  }

  async list(metadata?: Record<string, string>): Promise<Machine[]> {
    const out: Machine[] = [];
    let cursor: string | null = null;
    do {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(metadata ?? {})) q.append("metadata", `${k}:${v}`);
      if (cursor) q.set("cursor", cursor);
      const page: { machines?: Record<string, unknown>[]; nextCursor?: string | null } = await this.call("GET", `/machines${q.size ? `?${q}` : ""}`);
      out.push(...(page.machines ?? []).map(toMachine));
      cursor = page.nextCursor ?? null;
    } while (cursor);
    return out;
  }

  async get(id: string): Promise<Machine | null> {
    try { return toMachine(await this.call("GET", `/machines/${id}`)); }
    catch (e) { if (e instanceof InstaBoxError && e.status === 404) return null; throw e; }
  }

  async create(opts: CreateOptions): Promise<Machine> {
    const body = (templateId: string) => ({ name: opts.name, templateId, metadata: opts.metadata ?? {}, ...SIZES[opts.size ?? "medium"] });
    const wanted = opts.kind ? TEMPLATES[opts.kind] : this.template;
    let op: Operation;
    try { op = await this.call<Operation>("POST", "/machines", body(wanted), { idempotent: true }); }
    catch (e) {
      // The free plan makes machines from agent-browser only: the same size from it, then (a botd machine
      // doesn't need its screen; it just sits there unused).
      if (!(e instanceof InstaBoxError && e.code === "template_not_allowed") || wanted === TEMPLATES.standard) throw e;
      console.error(`InstaBox: ${wanted} isn't allowed on this plan; making ${opts.name} from ${TEMPLATES.standard}`);
      op = await this.call<Operation>("POST", "/machines", body(TEMPLATES.standard), { idempotent: true });
    }
    const done = await this.finish(op);
    const m = await this.get(done.machineId ?? op.machineId ?? "");
    if (!m) throw new Error("InstaBox: the new machine isn't there");
    return m;
  }

  async wake(id: string): Promise<void> {
    for (let i = 0; i < 3; i++) {
      const m = await this.get(id);
      if (!m) throw new Error(`InstaBox: machine ${id} doesn't exist`);
      if (m.state === "running") return;
      const action = m.state === "stopped" ? "start" : m.state === "suspended" ? "resume" : null;
      try {
        if (action) await this.finish(await this.call<Operation>("POST", `/machines/${id}/${action}`, undefined, { idempotent: true }));
        else await new Promise((r) => setTimeout(r, 3_000)); // in the middle of a change: wait for it
      } catch (e) {
        if (!(e instanceof InstaBoxError && e.code === "operation_conflict")) throw e;
        await new Promise((r) => setTimeout(r, 3_000));
      }
    }
    const m = await this.get(id);
    if (m?.state !== "running") throw new Error(`InstaBox: machine ${id} is ${m?.state ?? "gone"}`);
  }

  async pause(id: string): Promise<boolean> {
    try { await this.finish(await this.call<Operation>("POST", `/machines/${id}/suspend`, undefined, { idempotent: true })); return true; }
    catch { return false; }
  }

  async exec(id: string, cmd: string, opts: { timeoutMs?: number; stdin?: string } = {}): Promise<ExecResult> {
    const timeoutSeconds = Math.min(600, Math.max(1, Math.round((opts.timeoutMs ?? 60_000) / 1000)));
    const r = await this.call<{ stdout?: string; stderr?: string; exitCode?: number }>("POST", `/machines/${id}/exec`,
      { cmd, timeoutSeconds, ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}) }, { timeoutMs: (timeoutSeconds + 30) * 1000 });
    return { stdout: r.stdout ?? "", stderr: r.stderr ?? "", exitCode: r.exitCode ?? -1 };
  }

  async sshAccess(id: string, publicKey: string, ttlSeconds = 6 * 3600): Promise<SshAccess> {
    const r = await this.call<{ host: string; port: number; username: string; certificate: string; expiresAt?: string; hostTrust?: { type?: string; publicKey?: string }; knownHostsLine?: string }>(
      "POST", `/machines/${id}/connections`, { publicKey: publicKey.trim(), ttlSeconds }, { idempotent: true });
    const known = r.knownHostsLine ?? (r.hostTrust?.publicKey ? caKnownHostsLine(r.host, r.port, r.hostTrust.publicKey) : undefined);
    return { host: r.host, port: r.port, username: r.username, certificate: r.certificate, knownHostsLine: known, expiresAt: r.expiresAt };
  }

  async publishPort(id: string, port: number, name: string): Promise<string | null> {
    const r = await this.call<{ url?: string }>("POST", `/machines/${id}/ports`, { port, name });
    return r.url ?? null;
  }

  async setLabels(id: string, metadata: Record<string, string>): Promise<void> {
    await this.call("PATCH", `/machines/${id}`, { metadata }, { idempotent: true });
  }

  async keepAwake(id: string): Promise<boolean> {
    const m = await this.call<{ autoSuspendAfterSeconds?: number | null }>("PATCH", `/machines/${id}`, { autoSuspendAfterSeconds: 0 }, { idempotent: true });
    return !m.autoSuspendAfterSeconds;
  }
}
