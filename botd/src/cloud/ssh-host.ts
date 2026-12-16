// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Plain SSH hosts as a CloudProvider: machines that are simply always on and reached with a key of
// ours (Oracle Cloud's Always Free, a VPS, a spare computer). The way out of InstaBox when its free
// machines end: BOTS_CLOUD_PROVIDER=ssh and BOTS_CLOUD_HOSTS="botd=ubuntu@1.2.3.4,pc1=ubuntu@5.6.7.8:22"
// (names first; "botd" is the supervisor's own machine), the key in BOTS_CLOUD_SSH_KEY (a file).
// Nothing to wake or pause; no public ports from the provider (open one in the host's firewall).

import { spawn } from "node:child_process";
import type { CloudProvider, ExecResult, Machine, SshAccess } from "./provider.ts";

type Host = { name: string; user: string; host: string; port: number };

export function parseHosts(spec: string): Host[] {
  return spec.split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^([a-z0-9-]+)=([^@\s]+)@([^:\s]+)(?::(\d+))?$/i.exec(s);
    if (!m) throw new Error(`BOTS_CLOUD_HOSTS: "${s}" isn't name=user@host[:port]`);
    return { name: m[1], user: m[2], host: m[3], port: Number(m[4] ?? 22) };
  });
}

export class SshHostProvider implements CloudProvider {
  readonly name = "ssh";
  private hosts: Host[];
  private keyFile: string | undefined;
  constructor(spec: string, keyFile = process.env.BOTS_CLOUD_SSH_KEY) { this.hosts = parseHosts(spec); this.keyFile = keyFile; }

  private host(id: string) {
    const h = this.hosts.find((x) => x.name === id);
    if (!h) throw new Error(`no host named ${id} in BOTS_CLOUD_HOSTS`);
    return h;
  }
  private machine(h: Host): Machine { return { id: h.name, name: h.name, state: "running", metadata: { role: h.name === "botd" ? "botd" : "computers" } }; }

  async list(metadata?: Record<string, string>) {
    return this.hosts.map((h) => this.machine(h)).filter((m) => Object.entries(metadata ?? {}).every(([k, v]) => m.metadata[k] === v));
  }
  async get(id: string) { const h = this.hosts.find((x) => x.name === id); return h ? this.machine(h) : null; }
  async create(): Promise<Machine> { throw new Error("SSH hosts are added by hand to BOTS_CLOUD_HOSTS"); }
  async wake() {}
  async pause() { return false; }
  async keepAwake() { return true; }
  async publishPort() { return null; }
  async setLabels() {} // the names say it: "botd" is the supervisor's, the rest keep computers

  async exec(id: string, cmd: string, opts: { timeoutMs?: number; stdin?: string } = {}): Promise<ExecResult> {
    const h = this.host(id);
    const args = ["-p", String(h.port), ...(this.keyFile ? ["-i", this.keyFile] : []), "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", `${h.user}@${h.host}`, "bash", "-lc", `'${cmd.replace(/'/g, `'\\''`)}'`];
    return new Promise((done) => {
      const child = spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", (b: Buffer) => { stdout += b; });
      child.stderr.on("data", (b: Buffer) => { stderr += b; });
      const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 60_000);
      child.on("close", (code) => { clearTimeout(timer); done({ stdout, stderr, exitCode: code ?? -1 }); });
      child.on("error", (e) => { clearTimeout(timer); done({ stdout, stderr: e.message, exitCode: -1 }); });
      child.stdin.end(opts.stdin ?? "");
    });
  }

  async sshAccess(id: string): Promise<SshAccess> {
    const h = this.host(id);
    return { host: h.host, port: h.port, username: h.user };
  }
}
