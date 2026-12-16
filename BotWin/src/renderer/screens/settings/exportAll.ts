// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Exportar tudo": a port of AppModel.exportAll(into:) (BotMac/Sources/Extras.swift).
// Everything you have, in one folder inside `parent`: each conversation as Markdown, your Bots
// (job, memories, skills, routines) and their files. Returns the folder's path.
import { useApp } from "../../lib/store.ts";
import { native } from "../../lib/native.ts";
import { markdown, readable } from "../../lib/export.ts";
import { title, thread, engineLabel, memoriesOf, routinesOf } from "../../lib/derive.ts";
import { safeName } from "../../lib/text.ts";

/** Joins with the separator the parent path already uses (Windows "\" or "/"). */
export function joinPath(parent: string, ...parts: string[]) {
  const sep = parent.includes("\\") ? "\\" : "/";
  return [parent.replace(/[\\/]+$/, ""), ...parts].join(sep);
}
export const baseName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? p;

const pad = (n: number) => String(n).padStart(2, "0");

export async function exportAll(parent: string): Promise<string> {
  const s = useApp.getState();
  const now = new Date();
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  let root = joinPath(parent, `Bots ${day}`);
  let n = 2;
  while (await native.files.exists(root)) { root = joinPath(parent, `Bots ${day} ${n}`); n += 1; }
  const chats = joinPath(root, "Conversas"), filesDir = joinPath(root, "Arquivos");
  if (!(await native.files.mkdir(chats)) || !(await native.files.mkdir(filesDir))) throw new Error("não deu para criar a pasta");

  const used = new Set<string>();
  const unique = (base: string, ext: string) => {
    let name = `${base}.${ext}`, i = 2;
    while (used.has(name.toLowerCase())) { name = `${base} ${i}.${ext}`; i += 1; }
    used.add(name.toLowerCase());
    return name;
  };
  const at = (c: { last_message_at: string | null; created_at: string }) => c.last_message_at ?? c.created_at;
  const convs = Object.values(s.conversations).sort((a, b) => (at(a) > at(b) ? -1 : at(a) < at(b) ? 1 : 0));
  for (const conv of convs) {
    // A chat with nothing to read (only replies that never got their text) makes no file.
    if (!thread(s, conv.id).some(readable)) continue;
    const prefix = conv.kind === "group" ? "Grupo - " : conv.kind === "pair" ? "Entre Bots - " : "";
    const ok = await native.files.writeText(joinPath(chats, unique(safeName(prefix + title(s, conv)), "md")), markdown(conv.id));
    if (!ok) throw new Error("não deu para gravar as conversas");
  }

  let bots = "# Seus Bots\n";
  for (const b of Object.values(s.bots).sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))) {
    bots += `\n## ${b.name}${b.label ? ` · ${b.label}` : ""}\n\n${b.description ? b.description : "_Sem função escrita._"}\n`;
    bots += `\nMotor: ${engineLabel(s, b.model)}\n`;
    const mems = memoriesOf(s, b.id);
    if (mems.length) bots += "\n### Memórias\n" + mems.map((m) => `- ${m.text}`).join("\n") + "\n";
    const sk = Object.values(s.skills).filter((k) => k.bot_id === b.id);
    if (sk.length) bots += "\n### Habilidades\n" + sk.map((k) => `- /${k.slug}: ${k.name}. ${k.when_to_use}\n\n  ${k.instructions.replace(/\n/g, "\n  ")}`).join("\n") + "\n";
    const rs = routinesOf(s, b.id);
    if (rs.length) bots += "\n### Rotinas\n" + rs.map((r) => `- ${r.name} (${r.cron}, ${r.enabled ? "ligada" : "pausada"}): ${r.instructions}`).join("\n") + "\n";
  }
  if (!(await native.files.writeText(joinPath(root, "Bots.md"), bots))) throw new Error("não deu para gravar Bots.md");

  // Files: copied from the workspace when they're on this PC; otherwise downloaded from the cloud.
  const taken = new Set<string>();
  for (const f of Object.values(s.files)) {
    try {
      const folder = joinPath(filesDir, safeName((f.bot_id ? s.bots[f.bot_id]?.name : undefined) ?? "Enviados por você"));
      await native.files.mkdir(folder);
      let dest = joinPath(folder, safeName(f.name)), i = 2;
      while (taken.has(dest.toLowerCase()) || (await native.files.exists(dest))) {
        const dot = f.name.lastIndexOf(".");
        const stem = dot > 0 ? f.name.slice(0, dot) : f.name, ext = dot > 0 ? f.name.slice(dot + 1) : "";
        dest = joinPath(folder, safeName(`${stem} ${i}` + (ext ? `.${ext}` : ""))); i += 1;
      }
      taken.add(dest.toLowerCase());
      if (f.local_path && (await native.files.exists(f.local_path))) { await native.files.copy(f.local_path, dest); continue; }
      if (f.storage_path && s.db) {
        const data = await s.db.download(f.storage_path).catch(() => null);
        if (data) await native.files.writeBytes(dest, data);
      }
    } catch { /* one file failing doesn't stop the rest */ }
  }

  const when = `${now.toLocaleDateString("pt-BR", { dateStyle: "long" })} às ${now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  await native.files.writeText(joinPath(root, "LEIA-ME.txt"), [
    `Exportado do Bots em ${when}.`,
    "Conversas: um arquivo Markdown por conversa (abre em qualquer editor de texto).",
    "Bots.md: seus Bots, com função, memórias, habilidades e rotinas.",
    "Arquivos: o que os Bots fizeram e o que você mandou, por Bot.",
  ].join("\r\n")).catch(() => false);
  return root;
}
