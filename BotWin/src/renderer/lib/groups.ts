// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Grupos com colegas (Alex, 22/10; GroupPeople.swift): a group of yours, with your Bots, that other people
// with a Bots account join by an invite link (migration 49). The rows stay the owner's, so his botd answers;
// each member reads the group and writes through the group's functions (group_send, group_answer…). What's
// written there is sealed with the group's key (e2e.ts, "g1:"), which reaches each member sealed to their
// account. Pure: types and rules the store and derive.ts use.

/** Someone in a group: the owner, an admin (invites and removes) or a member (talks). */
export interface GroupPerson {
  conversationId: string; userId: string;
  role: "owner" | "admin" | "member" | string;
  name: string; lastReadAt: string | null;
  /** Their profile picture (a small data URL), when the group's photos could be read (migration 52). */
  photo: string | null;
}
export const personId = (p: GroupPerson) => `${p.conversationId}:${p.userId}`;
export const isOwner = (p: GroupPerson) => p.role === "owner";
export const canInvite = (p: GroupPerson | null | undefined) => p?.role === "owner" || p?.role === "admin";
/** The tag beside their name in the group: who made it, who invites. */
export const roleTag = (p: GroupPerson) => (p.role === "owner" ? "Dono" : p.role === "admin" ? "Admin" : null);

/** One Bot's own freedoms over the group's ("Sempre neste grupo" on a card). */
export interface GroupBotOwn { computer?: boolean | null; commands?: boolean | null; relay?: boolean | null; files?: boolean | null; team?: boolean | null; connectors?: string[] | null }
/** What the owner frees for the group, besides talking and searching the web (group_settings.permissions). */
export interface GroupPermissions {
  /** The team's board, roles and notes: always the members' now (botd). */
  team?: boolean | null; computer?: boolean | null; commands?: boolean | null; connectors?: string[] | null;
  /** Your WhatsApp chats (the key is still "relay", as stored) and files outside the group's folder (Alex, 25/10). */
  relay?: boolean | null; files?: boolean | null;
  bots?: Record<string, GroupBotOwn> | null;
}
/** What a Bot has, in words ("conversas do WhatsApp, comandos no Mac"). `apps`: connector id → name. */
export function ownWords(own: GroupBotOwn, apps: Record<string, string>, host = "Mac"): string[] {
  return [own.relay ? "conversas do WhatsApp" : null, own.commands ? `comandos no ${host}` : null, own.computer ? "computador dos Bots" : null,
    own.files ? "arquivos fora da pasta" : null].filter((x): x is string => !!x).concat((own.connectors ?? []).map((id) => apps[id]).filter((x): x is string => !!x));
}
/** That tool freed for that Bot ("relay", "commands", "computer", "files", "team", "connectors" with its id). A copy. */
export function freeFor(p: GroupPermissions, use: string, connector: string | null, botId: string): GroupPermissions {
  const own: GroupBotOwn = { ...(p.bots?.[botId] ?? {}) };
  switch (use) {
    case "relay": own.relay = true; break;
    case "commands": own.commands = true; break;
    case "computer": own.computer = true; break;
    case "files": own.files = true; break;
    case "team": own.team = true; break;
    case "connectors": if (connector && !(own.connectors ?? []).includes(connector)) own.connectors = [...(own.connectors ?? []), connector]; break;
    default: return p;
  }
  return { ...p, bots: { ...(p.bots ?? {}), [botId]: own } };
}

/** A group with colleagues: who's in it and what's freed there. */
export interface GroupInfo { conversationId: string; ownerId: string; people: GroupPerson[]; permissions: GroupPermissions }
export const groupPerson = (g: GroupInfo, userId: string | null | undefined) => g.people.find((p) => p.userId === (userId ?? g.ownerId)) ?? null;
export const roleOf = (g: GroupInfo, userId: string | null | undefined) => (userId ? g.people.find((p) => p.userId === userId)?.role ?? null : null);
/** How someone shows in the group: their name, "Você" for you, "Colega" without one. */
export function personLabel(g: GroupInfo, userId: string | null | undefined, me: string | null): string {
  const id = userId ?? g.ownerId;
  if (id === me) return "Você";
  return groupPerson(g, id)?.name.trim() || "Colega";
}
/** The people of a group, the owner first and you last, the rest A to Z. */
export function sortedPeople(g: GroupInfo, me: string | null): GroupPerson[] {
  return [...g.people].sort((a, b) => {
    if (isOwner(a) !== isOwner(b)) return isOwner(a) ? -1 : 1;
    if ((a.userId === me) !== (b.userId === me)) return b.userId === me ? -1 : 1;
    return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
  });
}
/** Pessoas: the owner, then admins, then members, by name (GroupPeopleSection's order). */
export function peopleByRole(g: GroupInfo): GroupPerson[] {
  const rank = (p: GroupPerson) => (isOwner(p) ? 0 : p.role === "admin" ? 1 : 2);
  return [...g.people].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
/** The line under a person in Pessoas. */
export const personRoleLine = (p: GroupPerson, me: string | null) =>
  isOwner(p) ? (p.userId === me ? "Dono · os Bots são seus" : "Dono · os Bots são dele") : p.role === "admin" ? "Admin · convida e remove" : "Membro";
/** The owner makes admins; the owner or an admin takes someone out (an admin, only members). */
export function canManage(target: GroupPerson, mine: string | null, me: string | null) {
  return target.userId !== me && !isOwner(target) && (mine === "owner" || (mine === "admin" && target.role === "member"));
}

/**
 * The invite link: a normal web address whose page hands the code to the app as "bots-app://grupo/<code>".
 * The code rides after the "#", so it never reaches the server. Either link, or the code alone, works.
 */
export const GROUP_LINK_PAGE = "https://updates.example.invalid/grupo.html";
/** Links sent before the site moved to Cloudflare Pages (23/10) still open the group. */
export const GROUP_LINK_OLD_PAGE = "https://updates.example.invalid/bots/grupo.html";
export const groupLink = (code: string) => `${GROUP_LINK_PAGE}#${code}`;
/** The code in a link (either one, or bots-app://grupo/<code>), or in what someone pasted; null when there's none. */
export function groupCode(text: string): string | null {
  const t = text.trim();
  if (t.includes("://")) {
    let u: URL;
    try { u = new URL(t); } catch { return null; }
    if (u.protocol === "bots-app:" && u.hostname === "grupo") return groupCode(u.pathname.split("/").filter(Boolean).pop() ?? "");
    if ([GROUP_LINK_PAGE, GROUP_LINK_OLD_PAGE].some((p) => t.startsWith(p)) && u.hash.length > 1) return groupCode(u.hash.slice(1));
    return null;
  }
  const c = t.toLowerCase();
  return /^[0-9a-f]{16}$/.test(c) ? c : null;
}
/** How long an invite lasts (InviteLink: "Vale 3 dias"). */
export const INVITE_HOURS = 72;

/** What went wrong with a group, in words (AppModel.groupError). */
export function groupError(e: unknown): string {
  const text = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  if (text.includes("invite not valid")) return "Este convite expirou ou foi cancelado. Peça um novo a quem te convidou.";
  if (text.includes("not approved")) return "Sua conta ainda espera aprovação para usar o Bots.";
  if (text.includes("join_group") || text.includes("schema cache")) return "Equipes com colegas ainda não estão ligados no servidor.";
  return `Não deu certo: ${text}`;
}
/** A group whose key hasn't reached this device: nothing goes out until it has (SupabaseStore.groupKeyReady). */
export const GROUP_KEY_MISSING = "A chave deste grupo ainda não chegou neste aparelho, então ninguém leria a mensagem. Ela chega quando o computador de quem criou o grupo estiver ligado; tente de novo em um minuto.";
/** In someone else's group, how many Bots it may hold (AppModel.addGroupMember). */
export const SHARED_GROUP_MAX_BOTS = 12;
