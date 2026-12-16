// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Preparar este PC": the installers and sign-ins the Mac does with zsh scripts (MacSetup.script,
// SetupInstaller), as PowerShell here. One job at a time, in order; a job keeps running when the
// sheet closes. Scripts print "▸ step" lines (shown in the app), "✗ reason" on failure, and
// percentages that become a progress bar.

import { spawn, execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, openSync, closeSync, writeFileSync, appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { handle, emit } from "../ipc.ts";
import { botComputer, dataPath, IS_WINDOWS, logsDir, resources, workspace } from "../paths.ts";
import { DISTRO, distroDir } from "./computer.ts";
import { engineExe } from "./accounts.ts";

export type JobKind = "brain" | "codex" | "computer" | "free" | "voice";
export type Job = { kind: JobKind; status: "waiting" | "running" | "done" | "failed"; step: string | null; progress: number | null; error: string | null; startedAt: number | null; lines: string[] };

const jobs = new Map<JobKind, Job>();
const queue: JobKind[] = [];
let running = false;
const snapshot = () => Object.fromEntries([...jobs].map(([k, j]) => [k, { ...j, lines: j.lines.slice(-20) }]));
const changed = () => emit("setup:jobs", snapshot());

const ps = (s: string) => s.replace(/'/g, "''");
const LOCAL_BIN = join(homedir(), ".local", "bin");

/** Shared PowerShell prelude: step/fail helpers and TLS 1.2 for old Windows 10 builds. */
const PRELUDE = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Step($t) { Write-Output "▸ $t" }
function Fail($t) { Write-Output "✗ $t"; exit 1 }
function Download($url, $out) {
  $req = [Net.HttpWebRequest]::Create($url); $req.UserAgent = 'Bots'
  $res = $req.GetResponse(); $total = $res.ContentLength; $in = $res.GetResponseStream()
  $fs = [IO.File]::Create($out); $buf = New-Object byte[] 1048576; $done = 0; $last = -1
  while (($n = $in.Read($buf, 0, $buf.Length)) -gt 0) { $fs.Write($buf, 0, $n); $done += $n
    if ($total -gt 0) { $pct = [int](100 * $done / $total); if ($pct -ne $last) { Write-Output "$pct%"; $last = $pct } } }
  $fs.Close(); $in.Close(); $res.Close()
}
`;

function script(kind: JobKind): string {
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  switch (kind) {
    case "brain": return PRELUDE + `
Step 'Baixando o Claude Code (instalador oficial da Anthropic)…'
try { Invoke-RestMethod https://claude.ai/install.ps1 | Invoke-Expression } catch { Fail 'Não deu para baixar o Claude Code. Veja sua internet e tente de novo.' }
if (-not (Test-Path '${ps(join(LOCAL_BIN, "claude.exe"))}')) { Fail 'O instalador terminou, mas o Claude Code não apareceu em .local\\bin.' }
if (-not (Get-Command git -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramFiles\\Git\\bin\\bash.exe")) {
  Step 'Instalando o Git (o Claude Code precisa dele no Windows)…'
  try { winget install --id Git.Git -e --silent --accept-package-agreements --accept-source-agreements | Out-Null } catch { Fail 'Não deu para instalar o Git. Instale pelo site git-scm.com e tente de novo.' }
}
`;
    case "codex": return PRELUDE + `
$bin = '${ps(LOCAL_BIN)}'; $home2 = '${ps(dataPath("codex"))}'
New-Item -ItemType Directory -Force -Path $bin, $home2 | Out-Null
if (-not (Test-Path "$bin\\codex.exe")) {
  Step 'Baixando o Codex (da OpenAI, versão oficial)…'
  $name = if ('${arch}' -eq 'arm64') { 'codex-aarch64-pc-windows-msvc.exe.zip' } else { 'codex-x86_64-pc-windows-msvc.exe.zip' }
  $zip = Join-Path $env:TEMP $name
  try { Download "https://github.com/openai/codex/releases/latest/download/$name" $zip } catch { Fail 'Não deu para baixar o Codex. Veja sua internet e tente de novo.' }
  $tmp = Join-Path $env:TEMP 'codex-unzip'; Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $exe = Get-ChildItem $tmp -Filter *.exe -Recurse | Select-Object -First 1
  if (-not $exe) { Fail 'O pacote do Codex veio sem o programa.' }
  Copy-Item $exe.FullName "$bin\\codex.exe" -Force
}
if (-not (Test-Path "$home2\\config.toml")) { Set-Content -Path "$home2\\config.toml" -Value '# Codex for Bots: no routers or plugins; the ChatGPT sign-in lives in this folder.' }
if (-not (Test-Path "$home2\\use-mac-account") -and -not (Test-Path "$home2\\auth.json")) {
  Step 'Entre com a sua conta do ChatGPT no navegador que abriu…'
  $env:CODEX_HOME = $home2
  & "$bin\\codex.exe" login
  if (-not (Test-Path "$home2\\auth.json")) { Fail 'O login do ChatGPT não terminou. Tente de novo.' }
}
`;
    case "computer": return PRELUDE + `
# 'Continue' here: under 'Stop', PowerShell 5 turns any line WSL writes to stderr (a warning, a notice) into an
# error that ends the script, "Não deu certo (computer)" with nothing to go on (Pessoa11, 26/10). Every wsl call
# below checks its exit code instead.
$ErrorActionPreference = 'Continue'
$distro = '${DISTRO}'; $dir = '${ps(distroDir())}'
$ws = '${ps(workspace())}'; $shared = '${ps(join(botComputer(), "vm-shared"))}'; $setup = '${ps(resources("setup", "wsl-setup.sh"))}'
New-Item -ItemType Directory -Force -Path $ws, $shared, $dir | Out-Null
$wslExe = "$env:SystemRoot\\System32\\wsl.exe"
& $wslExe --status *> $null
if ($LASTEXITCODE -ne 0) {
  Step 'Ligando o WSL do Windows (o programa que roda o computador; pede sua permissão)…'
  try { Start-Process -FilePath $wslExe -ArgumentList '--install','--no-distribution' -Verb RunAs -Wait } catch { Fail 'O Windows não ligou o WSL. Tente de novo e aceite o pedido de permissão.' }
  & $wslExe --status *> $null
  if ($LASTEXITCODE -ne 0) { Fail 'O WSL foi instalado. Reinicie o PC e toque em Criar computador de novo.' }
}
& $wslExe --set-default-version 2 *> $null
$pw = Join-Path $shared 'vnc-password'
if (-not (Test-Path $pw) -or -not (Get-Content $pw -Raw)) {
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  -join (1..16 | ForEach-Object { $chars | Get-Random }) | Set-Content -Path $pw -NoNewline
}
$env:WSL_UTF8 = '1'
$have = (& $wslExe --list --quiet) -replace "\`0", '' | ForEach-Object { $_.Trim() }
if ($have -notcontains $distro) {
  Step 'Baixando o Linux dos Bots (uns 50 MB)…'
  $branch = if ('${arch}' -eq 'arm64') { 'dist-arm64v8' } else { 'dist-amd64' }
  $xz = Join-Path $env:TEMP 'bots-debian-rootfs.tar.xz'; $tar = Join-Path $env:TEMP 'bots-debian-rootfs.tar.gz'
  # Debian's artifacts moved the image to oci/blobs/rootfs.tar.gz (already what wsl --import takes; the
  # old rootfs.tar.xz gives 404 since 10/2026). The old path stays as a second try.
  $base = "https://github.com/debuerreotype/docker-debian-artifacts/raw/$branch/bookworm"
  try { Download "$base/oci/blobs/rootfs.tar.gz" $tar } catch {
    try { Download "$base/rootfs.tar.xz" $xz } catch { Fail 'Não deu para baixar o Linux dos Bots. Veja sua internet e tente de novo.' }
    & "$env:SystemRoot\\System32\\tar.exe" -czf $tar "@$xz"
    if ($LASTEXITCODE -ne 0) { Fail 'Não deu para preparar o Linux dos Bots.' }
  }
  Step 'Criando o computador…'
  # wsl's own words go to the log and to the message: "veja a virtualização" alone sent testers to a BIOS
  # that was already on (25/10). The usual cause then is Windows' Virtual Machine Platform being off.
  # 'Continue' while reading its errors: under 'Stop', PowerShell 5 turns a native program's stderr into a throw.
  $ErrorActionPreference = 'Continue'
  $out = (& $wslExe --import $distro $dir $tar --version 2 2>&1 | Out-String) -replace "\`0", ''
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($code -ne 0) {
    $out -split "\r?\n" | Where-Object { $_.Trim() } | ForEach-Object { Write-Output "wsl: $_" }
    if ($out -match 'HCS_E_HYPERV_NOT_INSTALLED|0x80370102|VirtualMachinePlatform|Virtual Machine Platform|Plataforma de M') {
      Step 'Ligando a Plataforma de Máquina Virtual do Windows (pede sua permissão)…'
      try { Start-Process -FilePath $wslExe -ArgumentList '--install','--no-distribution' -Verb RunAs -Wait } catch { }
      Fail 'Liguei a Plataforma de Máquina Virtual do Windows. Reinicie o PC e toque em Criar computador de novo.'
    }
    $why = ($out -split "\r?\n" | Where-Object { $_.Trim() } | Select-Object -Last 2) -join ' '
    Fail "O WSL não criou o computador: $why"
  }
  Remove-Item $xz, $tar -Force -ErrorAction SilentlyContinue
}
Step 'Arrumando a tela e o navegador dele (alguns minutos)…'
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($setup))
$wsUnix = $ws -replace '\\\\', '/'; $sharedUnix = $shared -replace '\\\\', '/'
& $wslExe -d $distro -u root --exec bash -c "echo $b64 | base64 -d > /tmp/wsl-setup.sh && bash /tmp/wsl-setup.sh '$wsUnix' '$sharedUnix'"
if ($LASTEXITCODE -ne 0) { Fail 'Não deu para arrumar o computador. Veja sua internet e tente de novo.' }
Step 'Ligando o computador pela primeira vez…'
& $wslExe --terminate $distro *> $null
Start-Process -FilePath $wslExe -ArgumentList '-d',$distro,'--exec','sleep','120' -WindowStyle Hidden
for ($i = 0; $i -lt 60; $i++) { try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:47080/).StatusCode -eq 200) { exit 0 } } catch {} ; Start-Sleep 2 }
Fail 'O computador ligou, mas a tela dele não respondeu.'
`;
    case "free": return script("computer").replace(/\nFail 'O computador ligou[^\n]*\n$/, "\n") + `
Step 'Instalando o cérebro grátis no computador…'
& $wslExe -d $distro --exec bash -lc 'test -x ~/.opencode/bin/opencode || curl -fsSL https://opencode.ai/install | bash'
if ($LASTEXITCODE -ne 0) { Fail 'Não deu para instalar o cérebro grátis. Tente de novo.' }
# The free brain reaches botd on this PC: WSL's "mirrored" network makes the PC's 127.0.0.1 its own.
$cfg = Join-Path $env:USERPROFILE '.wslconfig'
$text = if (Test-Path $cfg) { Get-Content $cfg -Raw } else { '' }
if ($text -notmatch 'networkingMode') {
  Step 'Ligando a rede compartilhada do WSL…'
  if ($text -match '\\[wsl2\\]') { $text = $text -replace '\\[wsl2\\]', "[wsl2]\`r\`nnetworkingMode=mirrored" } else { $text += "\`r\`n[wsl2]\`r\`nnetworkingMode=mirrored\`r\`n" }
  Set-Content -Path $cfg -Value $text
  & $wslExe --shutdown
}
`;
    case "voice": return PRELUDE + `
$dir = '${ps(dataPath("Voz local"))}'; $server = '${ps(resources("setup", "kokoro-server.py"))}'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv -and (Test-Path "$env:USERPROFILE\\.local\\bin\\uv.exe")) { $uv = "$env:USERPROFILE\\.local\\bin\\uv.exe" }
if (-not $uv) {
  Step 'Instalando o uv (gerenciador de Python, instalador oficial)…'
  try { $env:UV_NO_MODIFY_PATH = '1'; Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression } catch { Fail 'Não deu para instalar o uv. Veja sua internet e tente de novo.' }
  $uv = "$env:USERPROFILE\\.local\\bin\\uv.exe"
}
if (-not (Get-Command espeak-ng -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramFiles\\eSpeak NG\\espeak-ng.exe")) {
  Step 'Instalando o eSpeak NG (a voz precisa dele para o português)…'
  try { winget install --id eSpeak-NG.eSpeak-NG -e --silent --accept-package-agreements --accept-source-agreements | Out-Null } catch {}
}
Step 'Copiando o servidor de voz'
Copy-Item $server "$dir\\kokoro-server.py" -Force
# UTF-8 without a BOM: Set-Content wrote the ANSI code page, and a name like Pessoa3 came back as "Aur�lio".
[IO.File]::WriteAllText("$dir\\uv-path.txt", $uv, (New-Object Text.UTF8Encoding $false))
Step 'Preparando (na primeira vez baixa uns 800 MB e leva alguns minutos)'
& $uv run --quiet --script "$dir\\kokoro-server.py" --check
if ($LASTEXITCODE -ne 0) { Fail 'Não deu para preparar a voz. Veja sua internet e tente de novo.' }
`;
  }
}

function runNext() {
  if (running) return;
  const kind = queue.shift();
  if (!kind) return;
  running = true;
  const job = jobs.get(kind)!;
  Object.assign(job, { status: "running", startedAt: Date.now(), step: null, progress: null, error: null, lines: [] });
  changed();
  const finish = (ok: boolean, error?: string) => {
    job.status = ok ? "done" : "failed";
    if (ok) job.progress = 1;
    job.error = ok ? null : error ?? `Não deu certo (${job.step ?? kind}). Veja sua internet e tente de novo.`;
    running = false;
    if (ok && kind === "voice") void startVoice();
    changed();
    runNext();
  };
  if (!IS_WINDOWS) { finish(false, "Este instalador é do Windows."); return; }
  // A .ps1 file with a BOM, not stdin: PowerShell 5 reads stdin in the console's code page (the ▸ and
  // the accents broke the script) and runs it line by line (an if { … } across lines never ended).
  mkdirSync(logsDir(), { recursive: true });
  const file = join(logsDir(), `preparar-${kind}.ps1`);
  writeFileSync(file, "\ufeff[Console]::OutputEncoding = [Text.Encoding]::UTF8\n" + script(kind), "utf8");
  const log = join(logsDir(), "preparar.log");
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, BOTS_IN_APP: "1", PATH: `${LOCAL_BIN};${process.env.PATH ?? ""}` },
  });
  appendFileSync(log, `\n[${new Date().toISOString()}] ${kind}\n`);
  let buf = "", failLine: string | null = null, errLine: string | null = null;
  // PowerShell's own error (a command it couldn't run): its first line goes on the card when no "✗" said why.
  let errBuf = "";
  const onErr = (b: Buffer) => {
    errBuf += b.toString("utf8");
    const first = errBuf.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !/^(At |No |En |\+|~|CategoryInfo|FullyQualifiedErrorId)/.test(l));
    if (!errLine && first) errLine = first.slice(0, 240);
  };
  const onData = (b: Buffer) => {
    buf += b.toString("utf8");
    const parts = buf.split(/[\r\n]/);
    buf = parts.pop() ?? "";
    for (const raw of parts) {
      const line = raw.trim();
      if (!line) continue;
      job.lines.push(line);
      try { appendFileSync(log, line + "\n"); } catch { /* the log is only for us */ }
      if (line.startsWith("▸ ")) { job.step = line.slice(2); job.progress = null; }
      else if (line.startsWith("✗ ")) failLine = line.slice(2);
      const pct = /(\d{1,3}(?:[.,]\d+)?)\s?%/.exec(line);
      if (pct) job.progress = Math.min(1, Number(pct[1].replace(",", ".")) / 100);
    }
    changed();
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", (b: Buffer) => { onErr(b); onData(b); });
  child.on("error", (e) => finish(false, `Não deu para começar: ${e.message}`));
  child.on("close", (code) => finish(code === 0, failLine ?? (errLine ? `Não deu certo (${job.step ?? kind}): ${errLine}` : undefined)));
}

export function start(kind: JobKind) {
  const j = jobs.get(kind);
  if (j && (j.status === "waiting" || j.status === "running")) return;
  jobs.set(kind, { kind, status: "waiting", step: null, progress: null, error: null, startedAt: null, lines: [] });
  queue.push(kind);
  changed();
  runNext();
}

// ── sign-ins in a console window (Terminal on the Mac) ─────────────────────

export function openConsole(title: string, command: string, env: Record<string, string> = {}) {
  const sets = Object.entries(env).map(([k, v]) => `$env:${k}='${ps(v)}';`).join(" ");
  // cmd's start opens the window (a detached PowerShell had none: the sign-in ran hidden and never ended,
  // holding the account's folder, testers 25/10). The script goes base64 (-EncodedCommand), so no quote, &
  // or % in it is read by cmd; we write the line ourselves (verbatim), or Node would re-quote the title.
  const script = `$Host.UI.RawUI.WindowTitle = '${ps(title)}'; ${sets} ${command}`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const name = title.replace(/[^\p{L}\p{N} ]/gu, "").trim() || "Bots";
  const line = `start "${name}" powershell.exe -NoExit -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
  spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true }).unref();
}
const claudeExe = () => join(LOCAL_BIN, "claude.exe");

// ── local voice (Kokoro), supervised like botd ─────────────────────────────

const VOICE_PORT = 8881;
async function voiceRunning() {
  try { return (await fetch(`http://127.0.0.1:${VOICE_PORT}/v1/audio/voices`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
}
function voiceInstalled() { return existsSync(dataPath("Voz local", "uv-path.txt")); }
async function startVoice() {
  if (!voiceInstalled() || (await voiceRunning())) return;
  const dir = dataPath("Voz local");
  // Older installs wrote the path in the ANSI code page (accents broke it): the usual place is the fallback.
  const saved = readFileSync(join(dir, "uv-path.txt"), "utf8").replace(/^\ufeff/, "").trim();
  const uv = [saved, join(LOCAL_BIN, "uv.exe")].find((p) => p && existsSync(p));
  if (!uv) return;
  mkdirSync(logsDir(), { recursive: true });
  const log = openSync(join(logsDir(), "voz-local.log"), "a");
  // Not detached: on Windows that leaves uv with no console, and the Python it starts got a new, visible one (a
  // terminal opening with the app, Pessoa3 26/10). With windowsHide its hidden console is inherited instead.
  const child = spawn(uv, ["run", "--quiet", "--script", join(dir, "kokoro-server.py"), "--port", String(VOICE_PORT)], { cwd: dir, windowsHide: true, stdio: ["ignore", log, log] });
  // Without a listener a failed start was an uncaught error: the app didn't open at all (Pessoa3, 26/10).
  child.on("error", (e) => console.error("voz local:", e.message));
  child.unref();
  closeSync(log);
}

export function refreshVoiceIfInstalled() { void startVoice().catch((e) => console.error("voz local:", e)); }

handle("setup", {
  jobs: () => snapshot(),
  start: (kind: JobKind) => { start(kind); return true; },
  claudeInstalled: () => existsSync(claudeExe()),
  signInClaude: (ownAccount: boolean) => {
    const env: Record<string, string> = ownAccount ? { CLAUDE_CONFIG_DIR: dataPath("claude") } : {};
    openConsole("Entrar no Claude", `Write-Host 'Entre na sua conta do Claude. Quando terminar, pode fechar esta janela.'; & '${ps(claudeExe())}' auth login`, env);
    return true;
  },
  signInCodex: () => {
    // Already signed in to Codex on this PC (~/.codex): the Bots use that sign-in, as "Login deste PC" in
    // Preparar does, instead of asking for the account again (testers, 25/10: "mesmo logado no CLI").
    if (existsSync(join(homedir(), ".codex", "auth.json"))) {
      mkdirSync(dataPath("codex"), { recursive: true });
      writeFileSync(dataPath("codex", "use-mac-account"), "");
      return true;
    }
    // The Codex this PC has: the one Preparar installed, else one from npm or winget (testers, 25/10).
    const exe = engineExe("codex");
    if (!exe) return false;
    openConsole("Entrar no Codex", `Write-Host 'Entre com a sua conta do ChatGPT; o login termina no navegador.'; & '${ps(exe)}' login`, { CODEX_HOME: dataPath("codex") });
    return true;
  },
  codexPCSignedIn: () => existsSync(join(homedir(), ".codex", "auth.json")),
  voiceRunning,
  voiceInstalled,
  startVoice,
  /** winget is how the voice and Git get installed; old Windows 10 builds may lack it. */
  hasWinget: () => new Promise((done) => execFile("winget", ["--version"], { windowsHide: true }, (e) => done(!e))),
});

