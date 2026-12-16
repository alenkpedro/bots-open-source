// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Sets up and looks after Bots na nuvem from this Mac (the owner's). The provider's key comes from the
// Keychain (botclone.instabox) or INSTABOX_API_KEY; nothing here asks for it.
//   node scripts/nuvem.ts status            machines, their state and labels, the account's use
//   node scripts/nuvem.ts setup [--botd NAME] [--botd-size small|medium] [--computers N] [--dry-run]
//        labels (or makes) the botd machine and the computer machines, ships the code, builds the
//        images, writes the supervisor's settings and starts it, publishes the wake port, and prints
//        the SQL for cloud_config (the owner runs it in the SQL Editor). Safe to run again.
//   node scripts/nuvem.ts deploy            ships the code again, rebuilds, restarts the supervisor
//   node scripts/nuvem.ts logs              the supervisor's last lines
//   node scripts/nuvem.ts botds             each person's cloud botd: its container and its last lines
// With BOTS_CLOUD_PROVIDER=ssh and BOTS_CLOUD_HOSTS (ssh-host.ts) the same works on plain SSH hosts.

import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { systemSecret, dataDir } from "../src/platform.ts";
import { loadConfig } from "../src/supabase-auth.ts";
import { providerFromEnv, type CloudProvider, type Machine } from "../src/cloud/provider.ts";
import { newSupervisorKeys } from "../src/cloud/seal.ts";

const REPO = join(import.meta.dirname, "..", "..");
const SRC = "/data/bots-src";   // on the machines: /data survives pauses and restarts
const WAKE_PORT = 47900;
const MAX_EXEC_STDIN = 700_000; // InstaBox takes 1 MiB of stdin per exec; base64 chunks well under it

const args = process.argv.slice(2);
const cmd = args[0] ?? "status";
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const dryRun = args.includes("--dry-run");

const say = (s: string) => console.log(s);

async function provider(): Promise<CloudProvider> {
  if ((process.env.BOTS_CLOUD_PROVIDER ?? "instabox") === "instabox" && !process.env.INSTABOX_API_KEY) {
    const key = systemSecret("botclone.instabox");
    if (!key) {
      console.error("A chave da InstaBox não está no Chaves deste Mac. Coloque com:\n  security add-generic-password -U -s botclone.instabox -a botd -w 'SUA_CHAVE'");
      process.exit(1);
    }
    process.env.INSTABOX_API_KEY = key;
  }
  return providerFromEnv();
}

/** The code the machines run: botd (without node_modules and tests) and cloud/, as tar.gz from this checkout. */
export function sourceBundle(): Buffer {
  const tar = execFileSync("tar", ["--no-xattrs", "-C", REPO, "--exclude", "node_modules", "--exclude", "botd/test", "--exclude", ".DS_Store", "-cf", "-", "botd", "cloud"], { maxBuffer: 256 << 20, env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return gzipSync(tar);
}

/** Splits base64 into pieces that fit one exec's stdin. */
export function chunks(b64: string, size = MAX_EXEC_STDIN): string[] {
  const out: string[] = [];
  for (let i = 0; i < b64.length; i += size) out.push(b64.slice(i, i + size));
  return out;
}

async function sh(p: CloudProvider, m: Machine, script: string, opts: { stdin?: string; timeoutMs?: number; quiet?: boolean } = {}) {
  if (dryRun) { say(`  [${m.name}] $ ${script.split("\n")[0]}${script.includes("\n") ? " …" : ""}`); return { stdout: "", stderr: "", exitCode: 0 }; }
  const r = await p.exec(m.id, script, { timeoutMs: opts.timeoutMs ?? 10 * 60_000, stdin: opts.stdin });
  if (r.exitCode !== 0 && !opts.quiet) throw new Error(`[${m.name}] failed (${r.exitCode}): ${(r.stderr || r.stdout).trim().slice(-600)}`);
  return r;
}

/** Ships the code to a machine into SRC (in pieces, then unpacked over the old). */
async function ship(p: CloudProvider, m: Machine, bundle: Buffer) {
  const parts = chunks(bundle.toString("base64"));
  say(`  [${m.name}] enviando o código (${Math.round(bundle.length / 1024)} KB em ${parts.length} parte(s))`);
  await sh(p, m, `rm -f /tmp/bots-src.b64`);
  for (const part of parts) await sh(p, m, `cat >> /tmp/bots-src.b64`, { stdin: part });
  await sh(p, m, `sudo -n mkdir -p ${SRC} && sudo -n chown "$(id -u):$(id -g)" ${SRC} && base64 -d /tmp/bots-src.b64 | tar xzf - -C ${SRC} && rm /tmp/bots-src.b64 && echo ok`);
}

/** A build in the background (exec has 10 minutes; builds can take longer), followed until it ends. */
async function buildInBackground(p: CloudProvider, m: Machine, name: string, command: string) {
  const log = `/tmp/bots-build-${name}.log`;
  await sh(p, m, `nohup bash -c ${JSON.stringify(`(${command}) > ${log} 2>&1; echo "exit=$?" >> ${log}`)} >/dev/null 2>&1 &`);
  say(`  [${m.name}] construindo ${name} (pode levar uns minutos)…`);
  if (dryRun) return;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 15_000));
    const r = await sh(p, m, `tail -n 3 ${log}`, { quiet: true });
    const end = /exit=(\d+)/.exec(r.stdout);
    if (end) {
      if (end[1] !== "0") throw new Error(`[${m.name}] ${name} failed:\n${(await sh(p, m, `tail -n 30 ${log}`, { quiet: true })).stdout}`);
      say(`  [${m.name}] ${name} pronto`);
      return;
    }
  }
  throw new Error(`[${m.name}] ${name} took more than 30 minutes`);
}

/** The supervisor's settings on the botd machine (root only). */
export function supervisorEnv(o: { supabaseUrl: string; supabaseKey: string; secret: string; providerEnv: Record<string, string> }): string {
  return [
    `SUPABASE_URL=${o.supabaseUrl}`, `SUPABASE_PUBLISHABLE_KEY=${o.supabaseKey}`,
    `BOTS_SUPERVISOR_SECRET=${o.secret}`, `BOTS_SUPERVISOR_KEY_FILE=/etc/bots-nuvem/supervisor.pem`,
    `BOTS_STATE_DIR=/data/bots-nuvem`, `BOTS_WAKE_PORT=${WAKE_PORT}`,
    ...Object.entries(o.providerEnv).map(([k, v]) => `${k}=${v}`),
  ].join("\n") + "\n";
}

/** What the owner runs once in Supabase's SQL Editor (after migration 0042). */
export function configSql(o: { publicKey: string; secret: string; wakeUrl: string | null }): string {
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const rows = [
    `('supervisor_public_key', ${q(o.publicKey)})`,
    `('supervisor_secret_sha256', ${q(createHash("sha256").update(o.secret).digest("hex"))})`,
    ...(o.wakeUrl ? [`('wake_url', ${q(o.wakeUrl)})`] : []),
  ];
  return `create extension if not exists pg_net;  -- acordar a máquina quando chega trabalho\n` +
    `insert into public.cloud_config (key, value) values\n  ${rows.join(",\n  ")}\non conflict (key) do update set value = excluded.value;`;
}

const SERVICE = `[Unit]
Description=Bots na nuvem: supervisor
After=network-online.target docker.service
Wants=network-online.target
[Service]
EnvironmentFile=/etc/bots-nuvem/env
ExecStart=/opt/node24/bin/node ${SRC}/botd/src/cloud/supervisor.ts
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
`;

const NODE24 = `if ! /opt/node24/bin/node -v 2>/dev/null | grep -q '^v24'; then
  a=$(uname -m); case "$a" in x86_64) a=x64;; aarch64) a=arm64;; esac
  v=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | grep -o "node-v24[^ ]*-linux-$a.tar.xz" | head -1)
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$v" -o /tmp/node24.tar.xz && sudo -n mkdir -p /opt/node24 && sudo -n tar xJf /tmp/node24.tar.xz -C /opt/node24 --strip-components=1
fi
/opt/node24/bin/node -v`;

async function machinesByRole(p: CloudProvider) {
  const all = await p.list();
  return { all, botd: all.filter((m) => m.metadata.role === "botd"), computers: all.filter((m) => m.metadata.role === "computers") };
}

async function status(p: CloudProvider) {
  const { all } = await machinesByRole(p);
  say(`Provedor: ${p.name}. ${all.length} máquina(s):`);
  for (const m of all) say(`  ${m.name.padEnd(20)} ${m.id.padEnd(32)} ${m.state.padEnd(10)} ${m.metadata.role ?? "(sem papel)"}`);
}

async function setup(p: CloudProvider) {
  // Alex, 20/10: the botd machine is a "basic" one (no screen), small unless memory says otherwise; the
  // computers are "standard-medium" (desktop and Chromium), agent-browser-1 first. 5 machines in all on
  // the free plan: 1 basic + 4 standard; new standard ones only once his own case works (--computers).
  const wantComputers = Number(flag("computers") ?? 1);
  const { all, botd, computers } = await machinesByRole(p);
  // 1. The botd machine: the one labeled, else the one named (--botd), else a new basic one.
  let botdMachine = botd[0] ?? (flag("botd") ? all.find((m) => m.name === flag("botd") || m.id === flag("botd")) : undefined);
  if (!botdMachine) {
    const size = flag("botd-size") === "medium" ? "medium" : "small";
    say(`Criando a máquina do botd (bots-nuvem, basic-${size})…`);
    botdMachine = dryRun ? { id: "m_dry", name: "bots-nuvem", state: "running", metadata: {} } : await p.create({ name: "bots-nuvem", kind: "basic", size, metadata: { role: "botd" } });
  }
  if (botdMachine.metadata.role !== "botd" && !dryRun) await p.setLabels(botdMachine.id, { ...botdMachine.metadata, role: "botd" });
  say(`Máquina do botd: ${botdMachine.name} (${botdMachine.id})`);
  // 2. The computer machines.
  const free = all.filter((m) => m.id !== botdMachine!.id && !m.metadata.role);
  for (const m of free) { if (computers.length >= wantComputers) break; if (!dryRun) await p.setLabels(m.id, { ...m.metadata, role: "computers" }); computers.push(m); }
  for (let i = computers.length + 1; computers.length < wantComputers; i++) {
    const name = `bots-pc-${i}`;
    say(`Criando ${name}…`);
    try { computers.push(dryRun ? { id: `m_dry${i}`, name, state: "running", metadata: { role: "computers" } } : await p.create({ name, kind: "standard", size: "medium", metadata: { role: "computers" } })); }
    catch (e) { say(`  não deu para criar mais máquinas: ${(e as Error).message}`); break; }
  }
  say(`Máquinas dos computadores: ${computers.map((m) => m.name).join(", ") || "nenhuma"}`);
  // 3. Always on? (InstaBox: only with manual lifecycle, a paid plan; otherwise the wake port covers it.)
  const awake = dryRun ? false : await p.keepAwake(botdMachine.id).catch(() => false);
  say(awake ? "A máquina do botd não pausa mais sozinha." : "A máquina do botd ainda pausa após 30 min parada (plano grátis): o endereço de acordar cobre isso.");

  // 4. The code and the images.
  const bundle = sourceBundle();
  for (const m of [botdMachine, ...computers]) { if (!dryRun) await p.wake(m.id); await ship(p, m, bundle); }
  await sh(p, botdMachine, `command -v socat >/dev/null && command -v nsenter >/dev/null || { sudo -n apt-get update -q >/dev/null; sudo -n DEBIAN_FRONTEND=noninteractive apt-get install -y -q socat util-linux >/dev/null; }; ${NODE24}`);
  await Promise.all([
    buildInBackground(p, botdMachine, "bots-botd", `sudo -n docker build -t bots-botd:latest -f ${SRC}/cloud/botd/Dockerfile ${SRC}/botd`),
    ...computers.map((m) => buildInBackground(p, m, "bots-computer", `sudo -n docker build -t bots-computer:latest ${SRC}/cloud/computer`)),
  ]);

  // 5. The supervisor: its keys, settings and service.
  const existing = dryRun ? "" : (await sh(p, botdMachine, `sudo -n cat /etc/bots-nuvem/public.key 2>/dev/null || true`, { quiet: true })).stdout.trim();
  let publicKey = existing, secret = "";
  const config = loadConfig(dataDir());
  if (!config) throw new Error("Supabase isn't configured on this Mac (supabase.json)");
  if (!existing) {
    const keys = newSupervisorKeys();
    publicKey = keys.publicKey; secret = randomBytes(32).toString("hex");
    const env = supervisorEnv({ supabaseUrl: config.url, supabaseKey: config.publishable_key, secret, providerEnv: {
      BOTS_CLOUD_PROVIDER: p.name, ...(process.env.INSTABOX_API_KEY ? { INSTABOX_API_KEY: process.env.INSTABOX_API_KEY } : {}),
      ...(process.env.BOTS_CLOUD_HOSTS ? { BOTS_CLOUD_HOSTS: process.env.BOTS_CLOUD_HOSTS } : {}),
    } });
    await sh(p, botdMachine, `sudo -n install -d -m 700 /etc/bots-nuvem && sudo -n tee /etc/bots-nuvem/env >/dev/null && sudo -n chmod 600 /etc/bots-nuvem/env`, { stdin: env });
    await sh(p, botdMachine, `sudo -n tee /etc/bots-nuvem/supervisor.pem >/dev/null && sudo -n chmod 600 /etc/bots-nuvem/supervisor.pem`, { stdin: keys.privateKey });
    await sh(p, botdMachine, `sudo -n tee /etc/bots-nuvem/public.key >/dev/null`, { stdin: publicKey });
  } else say("O supervisor já tem chaves (mantidas; o segredo também).");
  await sh(p, botdMachine, `sudo -n tee /etc/systemd/system/bots-nuvem.service >/dev/null && sudo -n systemctl daemon-reload && sudo -n systemctl enable --now bots-nuvem && sudo -n systemctl restart bots-nuvem && echo ok`, { stdin: SERVICE });

  // 6. The wake address.
  const wakeUrl = dryRun ? "https://47900-dry.instabox.tech" : await p.publishPort(botdMachine.id, WAKE_PORT, "Bots: acordar");
  say(`\nEndereço de acordar: ${wakeUrl ?? "(este provedor não publica portas: abra a 47900 no firewall)"}`);
  if (secret) {
    say("\nRode no SQL Editor do Supabase (depois da migration 20261020000042_nuvem.sql):\n");
    say(configSql({ publicKey, secret, wakeUrl: wakeUrl ? `${wakeUrl.replace(/\/$/, "")}/wake` : null }));
  } else if (wakeUrl) say(`\n(cloud_config já tem a chave; se o endereço mudou: update public.cloud_config set value = '${wakeUrl.replace(/\/$/, "")}/wake' where key = 'wake_url';)`);
}

async function deploy(p: CloudProvider) {
  const { botd, computers } = await machinesByRole(p);
  if (!botd[0]) throw new Error("no botd machine yet: run setup");
  const bundle = sourceBundle();
  for (const m of [botd[0], ...computers]) { await p.wake(m.id); await ship(p, m, bundle); }
  await Promise.all([
    buildInBackground(p, botd[0], "bots-botd", `sudo -n docker build -t bots-botd:latest -f ${SRC}/cloud/botd/Dockerfile ${SRC}/botd`),
    ...computers.map((m) => buildInBackground(p, m, "bots-computer", `sudo -n docker build -t bots-computer:latest ${SRC}/cloud/computer`)),
  ]);
  // New botd containers from the new image (their data stays); the supervisor restarts with the new code.
  await sh(p, botd[0], `for c in $(sudo -n docker ps -a --format '{{.Names}}' | grep '^botd-'); do sudo -n docker rm -f "$c" >/dev/null; done; sudo -n systemctl restart bots-nuvem && echo ok`);
  say("Pronto: o supervisor recria os botd na próxima volta (15 s). Os computadores pegam a imagem nova quando forem recriados.");
}

async function logs(p: CloudProvider) {
  const { botd } = await machinesByRole(p);
  if (!botd[0]) throw new Error("no botd machine yet");
  say((await sh(p, botd[0], `sudo -n journalctl -u bots-nuvem -n 120 --no-pager`, { quiet: true })).stdout);
}

/** Each person's cloud botd (read only): whether its container runs, how often it restarted, its last lines. */
async function botds(p: CloudProvider) {
  const { botd } = await machinesByRole(p);
  if (!botd[0]) throw new Error("no botd machine yet");
  say((await sh(p, botd[0], `sudo -n docker ps -a --filter name=botd- --format '{{.Names}} {{.Status}} restarts={{.RunningFor}}'; for c in $(sudo -n docker ps -a --format '{{.Names}}' | grep '^botd-'); do echo; echo "== $c ($(sudo -n docker inspect -f '{{.RestartCount}}' "$c") reinícios)"; sudo -n docker logs --tail 60 --timestamps "$c" 2>&1; done`, { quiet: true })).stdout);
}

if (process.argv[1] && process.argv[1].endsWith("nuvem.ts")) {
  if (!existsSync(join(REPO, "cloud", "computer", "Dockerfile"))) throw new Error("run from the repository");
  const p = await provider();
  try {
    if (cmd === "status") await status(p);
    else if (cmd === "setup") await setup(p);
    else if (cmd === "deploy") await deploy(p);
    else if (cmd === "logs") await logs(p);
    else if (cmd === "botds") await botds(p);
    else { console.error(`unknown command ${cmd}`); process.exit(2); }
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
