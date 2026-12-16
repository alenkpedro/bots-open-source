// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Where the cloud machines come from (Bots na nuvem). The supervisor only needs a few things from a
// provider: find and make machines, wake them, run a command, an SSH way in, a public port. InstaBox
// (instabox.ts) is the first; a plain SSH host (ssh-host.ts: Oracle's Always Free, any VPS) is the way
// out when the free InstaBox machines end (1/12/2026: one machine free, then pay per use). Which one:
// BOTS_CLOUD_PROVIDER=instabox|ssh (instabox by default).

export type MachineState = "creating" | "starting" | "running" | "stopping" | "stopped" | "suspending" | "suspended" | "resuming" | "deleting" | "deleted" | "error" | "unknown";

export type Machine = { id: string; name: string; state: MachineState; metadata: Record<string, string> };

/** How to SSH in: the user and address, and (InstaBox) a short-lived certificate for our key. */
export type SshAccess = {
  host: string; port: number; username: string;
  /** OpenSSH certificate for the key we sent (saved as <key>-cert.pub). */
  certificate?: string;
  /** A known_hosts line that trusts the host (or its CA). */
  knownHostsLine?: string;
  expiresAt?: string;
};

export type ExecResult = { stdout: string; stderr: string; exitCode: number };

export type CreateOptions = { name: string; metadata?: Record<string, string>; kind?: "basic" | "standard"; size?: "small" | "medium" | "large" };

export interface CloudProvider {
  readonly name: string;
  /** Machines (with these labels, when given). */
  list(metadata?: Record<string, string>): Promise<Machine[]>;
  get(id: string): Promise<Machine | null>;
  /** A new machine, running, with these labels. kind: "basic" (no screen: the botd machine) or
   *  "standard" (desktop and Chromium: the computers); size: small (2 vCPU / 4 GB) or medium (4 / 8). */
  create(opts: CreateOptions): Promise<Machine>;
  /** Running when it returns (a paused one is resumed, a stopped one started). */
  wake(id: string): Promise<void>;
  /** Asks it to pause (memory kept) when nothing needs it. Providers that can't just say false. */
  pause(id: string): Promise<boolean>;
  /** Runs a shell command (bash -lc) and waits for it. */
  exec(id: string, cmd: string, opts?: { timeoutMs?: number; stdin?: string }): Promise<ExecResult>;
  /** An SSH way in for this public key. */
  sshAccess(id: string, publicKey: string, ttlSeconds?: number): Promise<SshAccess>;
  /** A public HTTPS address for a port in the machine (a visit wakes an idle-paused InstaBox machine). Null where there's none. */
  publishPort(id: string, port: number, name: string): Promise<string | null>;
  /** Turns the idle pause off (InstaBox: only with "manual lifecycle", a paid plan). Whether it took. */
  keepAwake(id: string): Promise<boolean>;
  /** Replaces the machine's labels (role=botd / role=computers is how the supervisor finds them). */
  setLabels(id: string, metadata: Record<string, string>): Promise<void>;
}

/** The known_hosts line that trusts an SSH certificate authority for [host]:port. */
export const caKnownHostsLine = (host: string, port: number, caKey: string) => `@cert-authority ${port === 22 ? host : `[${host}]:${port}`} ${caKey.trim()}`;

export async function providerFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<CloudProvider> {
  const which = env.BOTS_CLOUD_PROVIDER ?? "instabox";
  if (which === "ssh") return new (await import("./ssh-host.ts")).SshHostProvider(env.BOTS_CLOUD_HOSTS ?? "");
  if (which === "instabox") {
    const key = env.INSTABOX_API_KEY;
    if (!key) throw new Error("INSTABOX_API_KEY is missing");
    return new (await import("./instabox.ts")).InstaBox(key, env.INSTABOX_API_URL);
  }
  throw new Error(`unknown BOTS_CLOUD_PROVIDER ${which}`);
}
