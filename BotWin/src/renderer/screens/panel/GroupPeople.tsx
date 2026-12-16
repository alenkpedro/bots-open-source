// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A team's people, a group with colleagues (GroupPeople.swift GroupPeopleSection, InviteLink, GroupFreedom;
// migration 49 and 53): who's in it, the invite link with its QR code, roles (Tornar admin, Remover da equipe),
// and what your Bots may use there. Before it's shared, the pitch and the way to invite.
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useApp, useDerived, inviteLink, leaveGroup, setMemberRole, removeMember, setGroupPermissions, myName, myPhoto } from "../../lib/store.ts";
import type { Conversation } from "../../lib/models.ts";
import { group, myRole, members as membersOf } from "../../lib/derive.ts";
import { peopleByRole, personLabel, roleTag, canManage, groupError, type GroupPerson, type GroupPermissions } from "../../lib/groups.ts";
import { peopleCount, ownLines, withoutBot, withConnector } from "../../lib/panelExtra.ts";
import { HOST, native } from "../../lib/native.ts";
import { Button, Confirm, Popover, Toggle, useCopied } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar, PersonAvatar } from "../../ui/Avatar.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { catalogDomain } from "../connectors/catalog.ts";
import { SheetGroup, SheetRow, SheetTile } from "./PanelParts.tsx";

/** The line under a person, beside their tag (Dono, Admin): what that means here (Iago, 26/10). */
const personLine = (p: GroupPerson, me: string | null) =>
  p.role === "owner" ? (p.userId === me ? "Os Bots do grupo são seus" : "Os Bots do grupo são dele") : p.role === "admin" ? "Convida e remove" : "Membro";

export function GroupPeopleSection({ conversation }: { conversation: Conversation }) {
  const g = useApp((s) => group(s, conversation.id));
  const mine = useApp((s) => myRole(s, conversation.id));
  const me = useApp((s) => s.me);
  const photo = useApp((s) => myPhoto(s));
  const [link, setLink] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [menu, setMenu] = useState<{ at: DOMRect; userId: string; admin: boolean } | null>(null);
  const invite = async () => {
    setWorking(true);
    try { setLink(await inviteLink(conversation.id)); } catch (e) { useApp.setState({ lastError: groupError(e) }); }
    setWorking(false);
  };
  if (!g) return link ? <InviteLink url={link} again={() => void invite()} /> : <Pitch conversation={conversation} working={working} invite={() => void invite()} />;
  // Iago's redesign (approved by Alex 26/10): the invite is a row of the list beside the people, not a big button.
  const mayInvite = mine === "owner" || mine === "admin";
  return (
    <div className="col" style={{ gap: 16 }}>
      <SheetGroup title={peopleCount(g.people.length)}>
        {peopleByRole(g).map((p) => {
          const label = personLabel(g, p.userId, me);
          const tag = roleTag(p);
          return (
            <SheetRow key={p.userId} leading={<PersonAvatar name={label} size={32} photo={p.userId === me ? photo : p.photo} />}
              title={label} tags={tag ? <span className="sheet-tag">{tag}</span> : null} detail={personLine(p, me)}>
              {/* The owner makes admins; the owner or an admin takes someone out (an admin, only members). */}
              {canManage(p, mine, me) && (
                <button type="button" className="sheet-more" aria-label={`Opções para ${label}`} title="Opções"
                  onClick={(e) => setMenu({ at: (e.currentTarget as HTMLElement).getBoundingClientRect(), userId: p.userId, admin: p.role === "admin" })}>
                  <Icon name="ellipsis" size={14} />
                </button>
              )}
            </SheetRow>
          );
        })}
        {mayInvite && (
          <SheetRow leading={<SheetTile icon="person.badge.plus" tint="var(--link)" size={32} />} title={<span className="sheet-row-title link">{working ? "Gerando o link…" : "Convidar pessoas"}</span>}
            detail="Link ou QR, vale 3 dias" disabled={working} onClick={() => void invite()}>
            <Icon name="chevron.right" size={11} weight="semibold" color="var(--text-subtle)" />
          </SheetRow>
        )}
      </SheetGroup>
      {link && <InviteLink url={link} again={() => void invite()} />}
      {mine === "owner" && <GroupFreedom conversationId={conversation.id} permissions={g.permissions} />}
      {mine !== "owner" && (
        <div>
          <Button variant="ghost" destructive onClick={() => setLeaving(true)}>
            <span className="row" style={{ gap: 6 }}><Icon name="rectangle.portrait.and.arrow.right" size={13} />Sair da equipe</span>
          </Button>
        </div>
      )}
      {menu && (
        <Popover anchor={menu.at} onClose={() => setMenu(null)} align="end">
          <div className="menu-card" style={{ minWidth: 200 }}>
            {mine === "owner" && (
              <button type="button" className="menu-row" onClick={() => { setMenu(null); void setMemberRole(conversation.id, menu.userId, !menu.admin); }}>
                <span className="grow" style={{ paddingLeft: 6 }}>{menu.admin ? "Tirar de admin" : "Tornar admin"}</span>
              </button>
            )}
            <button type="button" className="menu-row destructive" onClick={() => { setMenu(null); void removeMember(conversation.id, menu.userId); }}>
              <span className="grow" style={{ paddingLeft: 6 }}>Remover da equipe</span>
            </button>
          </div>
        </Popover>
      )}
      {leaving && (
        <Confirm title="Sair da equipe?" message="Você deixa de ver a conversa. Para voltar, só com um convite novo." confirm="Sair" destructive
          onCancel={() => setLeaving(false)}
          onConfirm={() => { setLeaving(false); leaveGroup(conversation.id).catch((e) => useApp.setState({ lastError: groupError(e) })); }} />
      )}
    </div>
  );
}

/** Before anyone joined: you and your Bots with empty seats beside you, what a colleague gets, one button. */
function Pitch({ conversation, working, invite }: { conversation: Conversation; working: boolean; invite: () => void }) {
  const bots = useDerived((s) => membersOf(s, conversation));
  const name = useApp((s) => s.profile?.name ?? myName(s));
  const photo = useApp((s) => myPhoto(s));
  return (
    <div className="col" style={{ gap: 16, alignItems: "center", padding: "8px 0" }}>
      <div className="row pitch-faces" aria-hidden>
        <span className="pitch-seat"><PersonAvatar name={name || "Você"} size={48} photo={photo} /></span>
        {bots.slice(0, 3).map((b) => <span key={b.id} className="pitch-seat"><BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={48} /></span>)}
        {[0, 1].map((i) => <span key={i} className="pitch-empty"><Icon name="plus" size={15} weight="semibold" color="var(--text-muted)" /></span>)}
      </div>
      <div className="col" style={{ gap: 4, alignItems: "center", textAlign: "center" }}>
        <span className="t-title">Chame colegas para esta equipe</span>
        <span className="t-small muted">Quem tem conta no Bots entra por um link e conversa aqui com você e com os seus Bots.</span>
      </div>
      <div className="col" style={{ gap: 8, alignSelf: "stretch" }}>
        <Perk icon="eye" text="Vê a conversa toda, desde o começo" />
        <Perk icon="bubble.left.and.bubble.right" text="Pede coisas aos seus Bots, aqui na equipe" />
        <Perk icon="lock" text="Seus Bots só usam o que você liberar; o resto continua só seu" />
      </div>
      <Button variant="primary" wide disabled={working} onClick={invite}>
        <span className="row" style={{ gap: 6, justifyContent: "center" }}><Icon name="link" size={13} />{working ? "Gerando o link…" : "Gerar link de convite"}</span>
      </Button>
    </div>
  );
}

function Perk({ icon, text }: { icon: string; text: string }) {
  return (
    <div className="row" style={{ gap: 8 }}>
      <span className="perk-icon"><Icon name={icon} size={13} weight="semibold" color="var(--text-muted)" /></span>
      <span className="t-body">{text}</span>
    </div>
  );
}

/** The invite: its QR code to scan, the link to copy or send, good for 3 days. */
export function InviteLink({ url, again }: { url: string; again?: () => void }) {
  const [qr, setQR] = useState<string | null>(null);
  const [copied, copy] = useCopied();
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 0, width: 312, color: { dark: "#000000", light: "#ffffff" } })
      .then((u) => { if (alive) setQR(u); }).catch(() => { if (alive) setQR(null); });
    return () => { alive = false; };
  }, [url]);
  return (
    <div className="col" style={{ gap: 12, alignItems: "center", padding: "8px 0" }}>
      {qr && <img className="invite-qr" src={qr} alt="Código QR do convite" width={156} height={156} />}
      <div className="col" style={{ gap: 2, alignItems: "center", textAlign: "center" }}>
        <span className="t-title">Link de convite pronto</span>
        <span className="t-small muted">Vale 3 dias. Quem abrir precisa ter conta no Bots.</span>
      </div>
      <span className="invite-url mono one-line selectable" title={url}>{url}</span>
      <div className="row" style={{ gap: 8, alignSelf: "stretch" }}>
        <Button variant="primary" wide onClick={() => copy(url)}>
          <span className="row" style={{ gap: 6, justifyContent: "center" }}><Icon name={copied ? "checkmark" : "doc.on.doc"} size={13} />{copied ? "Copiado" : "Copiar"}</span>
        </Button>
        {/* Windows has no share sheet: Enviar opens an e-mail with the link (the Mac's ShareLink message). */}
        <Button wide onClick={() => void native.files.openExternal(`mailto:?subject=${encodeURIComponent("Entra na minha equipe no Bots")}&body=${encodeURIComponent(url)}`)}>
          <span className="row" style={{ gap: 6, justifyContent: "center" }}><Icon name="square.and.arrow.up" size={13} />Enviar</span>
        </Button>
      </div>
      {again && <Button size="sm" variant="ghost" onClick={again}>Gerar outro link</Button>}
    </div>
  );
}

/** What your Bots may use in this group besides talking and searching the web: off until you free it. */
function GroupFreedom({ conversationId, permissions }: { conversationId: string; permissions: GroupPermissions }) {
  const apps = useDerived((s) => Object.values(s.connectors).filter((c) => c.status === "connected").sort((a, b) => (a.display_name < b.display_name ? -1 : 1)));
  const names = useApp((s) => s.connectors);
  const bots = useApp((s) => s.bots);
  const save = (p: GroupPermissions) => void setGroupPermissions(conversationId, p);
  const toggle = (label: string, detail: string, icon: string, key: "computer" | "commands" | "relay" | "files") => (
    <SheetRow key={key} leading={<SheetTile icon={icon} />} title={label} detail={detail}>
      <WinSwitch label={label} on={permissions[key] === true} onChange={(v) => save({ ...permissions, [key]: v })} />
    </SheetRow>
  );
  const appNames = Object.fromEntries(Object.values(names).map((c) => [c.id, c.display_name]));
  // What each Bot got with "Sempre neste grupo": one line each, taken back with one click.
  const own = ownLines(permissions, appNames, (id) => bots[id]?.name ?? "Bot", HOST);
  return (
    <>
      <div className="col" style={{ gap: 6 }}>
        <SheetGroup title="O que os Bots usam sem pedir">
          {toggle("Computador dos Bots", "Navegar e usar sites", "globe", "computer")}
          {toggle(`Comandos no seu ${HOST}`, HOST === "PC" ? "Rodar comandos no PowerShell" : "Rodar comandos no Terminal", "terminal", "commands")}
          {toggle("WhatsApp", "Ler suas conversas", "bubble.left.and.bubble.right", "relay")}
          {toggle("Arquivos fora da pasta", "Abrir o que está fora do grupo", "folder", "files")}
        </SheetGroup>
        <span className="t-caption subtle" style={{ fontWeight: 400, padding: "0 2px" }}>Desligado, o Bot pede a você na hora, com um cartão no grupo.</span>
      </div>
      {apps.length > 0 && (
        <SheetGroup title="Apps conectados">
          {apps.map((c) => (
            <SheetRow key={c.id} leading={<span className="sheet-tile" style={{ width: 30, height: 30 }}><AppLogo domain={catalogDomain(c.catalog_id ?? c.provider)} size={18} fallback="puzzlepiece.extension" /></span>}
              title={c.display_name}>
              <WinSwitch label={c.display_name} on={(permissions.connectors ?? []).includes(c.id)} onChange={(v) => save(withConnector(permissions, c.id, v))} />
            </SheetRow>
          ))}
        </SheetGroup>
      )}
      {/* What each Bot got with "Sempre neste grupo": its face, what it got, taken back with one click. */}
      {own.length > 0 && (
        <SheetGroup title="Liberado só para um Bot">
          {own.map((o) => (
            <SheetRow key={o.id} leading={<BotAvatar seed={bots[o.id]?.avatar_seed ?? o.id} photo={bots[o.id]?.avatar_url ?? null} size={32} />} title={o.name} detail={o.words.join(", ")}>
              <Button size="sm" onClick={() => save(withoutBot(permissions, o.id))}>Tirar</Button>
            </SheetRow>
          ))}
        </SheetGroup>
      )}
    </>
  );
}

/** Windows 11's switch: "Ligado" or "Desligado" on its left, the accent when on. */
function WinSwitch({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="row win-switch" style={{ gap: 10 }}>
      <span className="t-small muted">{on ? "Ligado" : "Desligado"}</span>
      <Toggle checked={on} label={label} size="md" onChange={onChange} />
    </span>
  );
}
