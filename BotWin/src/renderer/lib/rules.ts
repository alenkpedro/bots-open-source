// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Pure rules from AppModel.swift and Extras.swift that need no state: what "Sempre permitir" would
// cover, who a team message is for, the search key, and what a working Bot is doing. Pure, so the
// tests can run them (derive.ts and store.ts call them with the state).

import type { ApprovalRow } from "./models.ts";

/** Accents and case off, only letters and digits: "vice" finds "Vice-Chefe" (AppModel.searchKey). */
export const searchKey = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/**
 * A message to the whole group: "Parabéns pessoal!", "bom dia, time", "galera, …", "todo mundo". Only the group
 * called at the start or the end (like botd's toEveryone): in the middle of a sentence "todos", "time" or "vocês"
 * are ordinary words ("revise todos os arquivos") and used to wake the whole team (Pessoa1, 19/10).
 */
export function forEveryone(body: string): boolean {
  const t = fold(body).replace(/[^\p{L}\p{N}\s,!?.:;-]/gu, " ").replace(/\s+/g, " ").trim();
  const greeting = "(oi+|ola|opa|e ai|eai|fala|salve|bom dia|boa tarde|boa noite|hey|hi|hello|parabens|obrigad[oa]|valeu)";
  const group = "(pessoal|galera|gente|turma|time|equipe|todos|todas|everyone|guys|team|all)";
  const clear = "(pessoal|galera|turma|everyone|guys)";
  const b = (x: string) => `(?<![\\p{L}\\p{N}_])${x}(?![\\p{L}\\p{N}_])`;
  const patterns = [
    b("(todo mundo|todos voces|voces todos|todos vcs|vcs todos|cada um de voces|all of you|todos os bots|voces dois|voces tres)"),
    `^(${greeting}[\\s,!.]*)?(${group}\\s*([,!:;.?]|$)|${b(clear)})`,
    `(,\\s*${group}|${b(clear)})[\\s!?.]*$`,
    b("(sejam|deem|digam oi|cumprimentem|se apresentem|recebam|boas[ -]?vindas)"),
    "^(oi+|ola|opa|e ai|eai|fala|salve|bom dia|boa tarde|boa noite|hey|hi|hello)[\\s!?.,]*$", // a greeting alone
  ];
  return patterns.some((p) => new RegExp(p, "u").test(t));
}

/**
 * "@name", any case: not followed by a letter, digit or "_" ("@Anabel" isn't "@Ana"), and not inside a word or
 * an address ("joao@ana.com" isn't "@Ana"). Every "@name" in the text counts (SupabaseStore.mentions).
 */
export function mentions(body: string, name: string): boolean {
  if (!name) return false;
  const text = body.toLowerCase(), target = "@" + name.toLowerCase();
  for (let i = text.indexOf(target); i >= 0; i = text.indexOf(target, i + 1)) {
    const before = i > 0 ? text[i - 1] : "";
    if (before && /[\p{L}\p{N}_.@-]/u.test(before)) continue;
    const next = text[i + target.length];
    if (next !== undefined && /[\p{L}\p{N}_]/u.test(next)) continue;
    return true;
  }
  return false;
}
/**
 * A Bot called by name without @ ("Rui, …", "pode Rui?"): the name written as a name (its capital: "o som" isn't
 * the Bot Som), as a whole word. Not `anywhere`: only calling it, at the start or the end (AppModel.calls).
 */
export function calls(body: string, name: string, anywhere: boolean): boolean {
  const n = name.trim();
  const first = n[0];
  if (!first || (first !== first.toUpperCase() || first === first.toLowerCase()) && /\p{L}/u.test(first)) return false;
  const word = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const edge = `(?<![\\p{L}\\p{N}_@.-])${word}(?![\\p{L}\\p{N}_])`;
  const lead = "(?:(?i:oi|ei|ô|olá|e aí|fala|ok|okay|beleza|blz|certo|show|perfeito|ótimo|valeu|obrigado|então|agora|bom)[\\s,!.]+)?";
  const pattern = anywhere ? edge
    : `^\\s*${lead}${word}(?:\\s*[,:!?.]|\\s*$)|(?:^|[\\s,])${word}[\\s!?.…]*$`;
  return new RegExp(pattern, "u").test(body);
}

export type AlwaysRule = { rule: string; label: string; explains: string };

/** Programs that run what you give them: "Sempre permitir" for one of them is only commands like that one. */
export const RUNS_ANYTHING = new Set(["python", "python3", "python2", "node", "deno", "bun", "ruby", "perl", "php", "bash", "sh", "zsh", "fish",
  "env", "xargs", "find", "osascript", "eval", "exec", "command", "nohup", "time", "timeout", "watch",
  "npx", "bunx", "uvx", "pipx", "make", "ssh", "docker", "open", "launchctl", "defaults", "security", "crontab",
  "nice", "caffeinate", "arch", "stdbuf", "unbuffer", "script", "npm", "pnpm", "yarn", "xcrun", "sudo", "doas",
  // Windows' own (the same idea): they run whatever comes after them.
  "cmd", "cmd.exe", "powershell", "powershell.exe", "pwsh", "pwsh.exe", "wsl", "wsl.exe", "start", "runas", "py"]);
export const likeExplains = (bot: string) =>
  `“Sempre permitir comandos como este” libera, só para ${bot}, este mesmo comando das próximas vezes, mudando só números, datas, ids e textos entre aspas. Outro programa, script ou opção volta a perguntar. Dá para desfazer em Ajustes › Suas regras.`;
/** A folder as one path: no "..", no separator at the end (AppModel.cleanFolder; Windows paths too). */
export function cleanFolder(path: string): string {
  const win = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
  const sep = win ? "\\" : "/";
  const head = win ? (path.startsWith("\\\\") ? "\\\\" : path.slice(0, 2) + "\\") : path.startsWith("/") ? "/" : "";
  const parts: string[] = [];
  for (const p of path.slice(win && !path.startsWith("\\\\") ? 3 : head.length).split(/[\\/]+/)) {
    if (!p || p === ".") continue;
    if (p === "..") parts.pop(); else parts.push(p);
  }
  return head + parts.join(sep) || head;
}
/**
 * A folder that can be released for every Bot (AppModel.canRelease): never your home folder (or anyone's), a
 * hidden one (.ssh, .aws, .config…), the disk's root or the system's. `home`: this user's folder.
 */
export function canRelease(folder: string, home = ""): boolean {
  const win = /^[A-Za-z]:[\\/]/.test(folder);
  if (!win && !folder.startsWith("/")) return false;
  const parts = (win ? folder.slice(3) : folder).split(/[\\/]/).filter(Boolean);
  if (parts.length < 2 && !(win && parts.length === 1 && !WIN_SYSTEM.has(parts[0].toLowerCase()) && parts[0].toLowerCase() !== "users")) return false;
  if (parts.some((p) => p.startsWith("."))) return false;
  if (win) {
    if (WIN_SYSTEM.has(parts[0].toLowerCase())) return false;
    if (parts[0].toLowerCase() === "users" && (parts.length < 3 || parts[2].toLowerCase() === "appdata")) return false;
  } else {
    if (["System", "Library", "Applications", "private", "etc", "var", "usr", "bin", "sbin", "opt", "cores", "dev", "tmp", "Network"].includes(parts[0])) return false;
    // /Users/<someone>, /home/<someone> and /Volumes/<disk> themselves; inside them is fine.
    if (["Users", "Volumes", "home"].includes(parts[0]) && parts.length < 3) return false;
    // Your home's Library (keychains, cookies, app data).
    if (parts[0] === "Users" && parts.length >= 3 && parts[2] === "Library") return false;
  }
  if (home && samePath(cleanFolder(home), folder)) return false;
  return true;
}
const WIN_SYSTEM = new Set(["windows", "program files", "program files (x86)", "programdata", "$recycle.bin", "system volume information", "recovery", "perflogs"]);

const isAbsolute = (p: string) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("\\\\");
const parentOf = (p: string) => { const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")); return i <= 0 ? p.slice(0, 1) : /^[A-Za-z]:$/.test(p.slice(0, i)) ? p.slice(0, i + 1) : p.slice(0, i); };
const leafOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

/**
 * What "Sempre permitir" would cover for this card (AppModel.alwaysRule): a command's first word
 * ("ffmpeg"), the exact command when it's chained, a folder for file tools, or the app's action.
 * null when it can't be said safely (sudo, rm, nothing to name). `home`: this user's folder.
 */
export function alwaysRule(a: ApprovalRow, botName: string | undefined, home: string): AlwaysRule | null {
  const bot = botName ?? "este Bot";
  // A tool not freed in a group with colleagues (botd askOwner): free it for this Bot there.
  const groupUse = a.payload?.group_use ?? a.payload?.groupUse;
  if (typeof groupUse === "string") {
    return { rule: `group:${groupUse}`, label: "Sempre neste grupo", explains: `“Sempre neste grupo” libera isto para ${bot}, só neste grupo. Os outros Bots continuam pedindo. Dá para tirar nos ajustes do grupo.` };
  }
  const tool = typeof a.payload?.tool === "string" ? a.payload.tool : a.kind === "shell" ? "Bash" : "";
  if (tool === "Bash" || a.kind === "shell") {
    const cmd = (typeof a.payload?.command === "string" ? a.payload.command : "").trim();
    if (!cmd || /\bsudo\b|\brm\b/.test(cmd)) return null;
    // Chained (&&, |, ;…): commands like this one (the same programs and options; only numbers, dates, ids and
    // text in quotes change: botd's commandShape). With `…` or $(…) in it, only this exact command.
    if (/[;&|<>`\n]|\$\(/.test(cmd)) {
      if (/`|\$\(/.test(cmd)) {
        return { rule: `exact:${cmd}`, label: "Sempre permitir este comando", explains: `“Sempre permitir este comando” libera, só para ${bot}, exatamente este comando, igual, das próximas vezes. Dá para desfazer em Ajustes › Suas regras.` };
      }
      return { rule: `like:${cmd}`, label: "Sempre permitir comandos como este", explains: likeExplains(bot) };
    }
    const first = cmd.split(/\s+/).filter(Boolean)[0];
    if (!first) return null;
    // A program that runs whatever comes after it, or NAME=value first: "starts with" would let anything through.
    if (first.includes("=") || RUNS_ANYTHING.has(leafOf(first).toLowerCase())) return { rule: `like:${cmd}`, label: "Sempre permitir comandos como este", explains: likeExplains(bot) };
    return { rule: first, label: `Sempre permitir para ${bot}`, explains: `“Sempre permitir” libera, só para ${bot}, os comandos que começam com “${first}”. Dá para desfazer em Ajustes › Suas regras.` };
  }
  // A file outside the Bot's folder: release its folder for every Bot.
  const fileTools = new Set(["Read", "Edit", "Write", "MultiEdit", "Glob", "Grep", "LS", "NotebookRead", "NotebookEdit"]);
  const path = typeof a.payload?.path === "string" ? a.payload.path : "";
  if (fileTools.has(tool) && path && isAbsolute(path)) {
    const folder = cleanFolder(["Glob", "Grep", "LS"].includes(tool) ? path : parentOf(path));
    if (!canRelease(folder, home)) return null;
    return { rule: `folder:${folder}`, label: `Liberar a pasta ${leafOf(folder)}`, explains: `“Liberar a pasta” deixa todos os Bots lerem e editarem arquivos em ${folder} sem perguntar. Dá para tirar em Ajustes › Pastas liberadas.` };
  }
  if (!tool.startsWith("mcp__")) return null;
  return { rule: `tool:${tool}`, label: `Sempre permitir para ${bot}`, explains: `“Sempre permitir” libera esta ação do app, só para ${bot}. Dá para desfazer em Ajustes › Suas regras.` };
}

/** What a working Bot is doing, in a few words, like the original (Extras.swift Activity). */
export const ACTIVITY = {
  thinking: ["Pensando bem", "Refletindo", "Juntando as peças"],
  working: ["Resolvendo", "Avançando", "Trabalhando nisso", "Cuidando disso", "Avançando aos poucos"],
  searchingWeb: "Investigando", readingWeb: "Lendo um pouco", readingFile: "Lendo o arquivo", draftingFile: "Anotando",
  onYourComputer: "Trabalhando no seu computador", runningCommands: "Executando alguns comandos", organizingFiles: "Movendo arquivos",
  waitingOnCommand: "Aguardando resultados", generatingPhoto: "Esboçando algo", generatingVideo: "Gravando um clipe", coding: "Escrevendo código",
  waitingForYou: "Precisa da sua resposta", onItsComputer: "Clicando por aí", messagingAssistant: "Consultando outro Bot",
  messaging: "Enviando uma mensagem", connectingApp: "Trabalhando em um app conectado", browsingWeb: "Navegando pelas páginas", checkingUsage: "Verificando seu uso",
} as const;
export const lowerFirst = (s: string) => s.slice(0, 1).toLowerCase() + s.slice(1);

/** botd's step name (cli-agent stepLabel) → the kind of work it is (AppModel.activityPhrase). */
export function activityPhrase(step: string): string | null {
  const s = step.toLowerCase();
  const code = [".swift", ".ts", ".tsx", ".js", ".py", ".go", ".rs", ".rb", ".java", ".kt", ".c", ".cpp", ".h", ".cs", ".php", ".sh", ".sql", ".css", ".html", ".vue", ".jsx"];
  const A = ACTIVITY;
  if (s.startsWith("pediu para você") || s.startsWith("fez uma pergunta")) return A.waitingForYou;
  if (s.includes("navegador")) return s.startsWith("abriu") ? A.browsingWeb : A.onItsComputer;
  if (s.startsWith("clicou") || s.startsWith("preencheu") || s.startsWith("mostrou a tela")) return A.onItsComputer;
  if (s.startsWith("rodou no computador")) return A.runningCommands;
  if (s.startsWith("rodou")) {
    const cmd = s.replace("rodou: ", "");
    if (["mv ", "cp ", "rsync ", "mkdir ", "unzip ", "zip "].some((p) => cmd.startsWith(p))) return A.organizingFiles;
    if (["sleep ", "wait", "curl ", "npm install", "brew install"].some((p) => cmd.startsWith(p))) return A.waitingOnCommand;
    if (cmd.includes("ffmpeg") && (cmd.includes(".mp4") || cmd.includes(".mov"))) return A.generatingVideo;
    return A.onYourComputer;
  }
  if (s.startsWith("leu") || s.startsWith("procurou")) return A.readingFile;
  if (s.startsWith("criou") || s.startsWith("editou")) return code.some((c) => s.endsWith(c)) ? A.coding : A.draftingFile;
  if (s.startsWith("buscou na web") || s.includes("x search")) return A.searchingWeb;
  if (s.startsWith("abriu")) return A.readingWeb;
  if (s.startsWith("chamou") || s.startsWith("escreveu no grupo")) return A.messagingAssistant;
  if (s.startsWith("escreveu um rascunho") || s.includes("send voice memo")) return A.messaging;
  if (s.includes("imagem") || s.includes("image")) return A.generatingPhoto;
  if (s.startsWith("google:") || s.includes("frame.io") || s.includes("relay")) return A.connectingApp;
  // A connected app ("notion: search pages").
  const colon = step.indexOf(":");
  if (colon >= 0 && colon < 24) return A.connectingApp;
  return null;
}

/** A steady pick from a list for one run (Swift used the id's hash). */
export function pickFor(id: string, list: readonly string[]): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return list[Math.abs(h) % list.length];
}

/**
 * A rule of "Sempre permitido" in parts, for its row (AppModel.ruleParts): the tag ("igual", "como",
 * "começa com", "app"), the command without the "cd <folder> &&" in front, that folder's name, and the rule whole.
 */
export function ruleParts(rule: string): { tag: string; command: string; folder: string | null; whole: string } {
  if (rule.startsWith("tool:")) {
    const whole = rule.slice(5);
    const action = whole.split("__").pop() ?? whole;
    return { tag: "app", command: action.replace(/_/g, " "), folder: null, whole };
  }
  const exact = rule.startsWith("exact:"), like = rule.startsWith("like:");
  const whole = exact ? rule.slice(6) : like ? rule.slice(5) : rule;
  let command = whole.trim();
  let folder: string | null = null;
  const m = /^cd\s+("([^"]+)"|(\S+))\s*(&&|;)\s*/.exec(command);
  if (m) { folder = leafOf(m[2] ?? m[3] ?? ""); command = command.slice(m[0].length); }
  return { tag: exact ? "igual" : like ? "como" : "começa com", command, folder, whole };
}

/**
 * Requests dangerous enough to slide for (BotKitUI ApprovalRisk): deleting, overwriting history, running as the
 * administrator, wiping a disk, paying. Read from the command and from what the Bot said.
 */
export function isDangerous(command: string, title: string): boolean {
  const c = " " + command.toLowerCase().split(/\s+/).filter(Boolean).join(" ") + " ";
  const commands = [" rm ", " rm -", " rmdir ", " sudo ", " mkfs", " dd if=", " shred ", " git push --force", " git push -f",
    " git reset --hard", " git clean -f", " drop table", " drop database", " delete from", " truncate ",
    " kill -9", " killall ", " shutdown", " reboot", " diskutil erase", " launchctl unload", " chmod -r", " chown -r",
    "|rm ", ";rm ", "&&rm ", "> /dev/", " trash ", " srm ", " -delete", " -exec rm", "rmtree", "os.remove", "unlink(",
    "fs.rm", "| sh", "| bash", "| zsh", "|sh ", "|bash "];
  if (commands.some((x) => c.includes(x))) return true;
  // Each program by its own name, wherever it lives ("/bin/rm", "command rm").
  const programs = new Set(["rm", "rmdir", "sudo", "shred", "srm", "dd", "killall", "shutdown", "reboot", "trash", "unlink", "eval"]);
  if (c.split(/[ ;&|()`$"']/).filter(Boolean).some((t) => programs.has(t.split("/").pop()!) || t.startsWith("mkfs"))) return true;
  // Code written into the command (python -c, node -e, bash -c): what it does isn't in sight.
  if (/\b(python3?|node|ruby|perl|php|bash|sh|zsh|osascript|deno|bun)\s+(-[a-z]*[ce]\b)/.test(c)) return true;
  const t = title.toLowerCase();
  return ["apagar", "excluir", "deletar", "remover", "comprar", "pagar", "pagamento", "transferir", "transferência",
    "cancelar a assinatura", "formatar", "delete", "remove", "purchase", "pay "].some((w) => t.includes(w));
}
/** Allowed with one tap (a notification, the waiting list): not a terminal command, nothing that deletes, pays or transfers. */
export function oneTap(kind: string | null | undefined, command: string | null | undefined, tool: string | null | undefined, title: string): boolean {
  const cmd = (command ?? "").trim();
  const shell = kind === "shell" || tool === "Bash" || (!tool && !!cmd);
  return !shell && !isDangerous(cmd, title);
}
