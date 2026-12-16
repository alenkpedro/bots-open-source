// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The pieces the Bot's and the group's panels share (DetailsPanel.swift): the actions under the face,
// the tabs (Detalhes / Biblioteca / Computador for a Bot, Info / Documentos / Links / Mídia for a team),
// the pills under the name, groups of rows with an icon, the Biblioteca and Documentos/Links/Mídia
// lists, and the window each part opens in.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useDerived, toggleLibraryPin, showMenu, type MenuItem } from "../../lib/store.ts";
import type { FileRow } from "../../lib/models.ts";
import { thread } from "../../lib/derive.ts";
import { bytes, relative } from "../../lib/text.ts";
import { isLocalLink, libraryFileLine, libraryGroups, isVoiceMessage } from "../../lib/panelExtra.ts";
import { foldTabs } from "../../lib/conversation14.ts";
import { native } from "../../lib/native.ts";
import { Button, Dialog, SegmentTabs, useLeave } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { menuHandler } from "../../ui/AppMenu.tsx";
import { fileMenu, openFile, useFileURL } from "../conversation/Cards.tsx";

export type PanelTab = "info" | "files" | "links" | "media";
export const GROUP_TABS: Array<{ id: PanelTab; title: string }> = [{ id: "info", title: "Info" }, { id: "files", title: "Documentos" }, { id: "links", title: "Links" }, { id: "media", title: "Mídia" }];

/** The width of an element, followed as it changes (the panel is resizable). */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const o = new ResizeObserver(() => setW(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, w];
}

/**
 * The tabs: tighter pills in a narrow panel, and they scroll sideways when even those don't fit (d6dd4e1). `fold`
 * (a Bot's page): at the panel's narrowest the last tab moves into "Mais" instead ("Atividade" showed as "Ati";
 * BotKitUI BotPageTabs, Alex 14/11); picked from there, "Mais" shows its name.
 */
export function PanelTabs<T extends string>({ tabs, value, onChange, width, fold }: {
  tabs: Array<{ id: T; title: string; icon?: string }>; value: T; onChange: (t: T) => void; width: number; fold?: boolean;
}) {
  const { shown, more } = fold ? foldTabs(tabs, width, 320) : { shown: tabs, more: [] };
  const picked = more.find((t) => t.id === value);
  return (
    <div className="panel-tabs">
      <div className="row" style={{ gap: 2 }}>
        <SegmentTabs tabs={shown} value={picked ? ("" as T) : value} onChange={onChange} compact={width > 0 && width < 330} />
        {more.length > 0 && (
          <button type="button" className={`segtab${picked ? " on" : ""}`} style={{ padding: "0 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
            aria-label={picked ? `Mais: ${picked.title}` : "Mais"}
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); showMenu(more.map((t) => ({ kind: "item" as const, icon: t.icon ?? "list.bullet.rectangle", title: t.title, action: () => onChange(t.id) })), { x: r.left, y: r.bottom + 4 }); }}>
            {picked?.title ?? "Mais"}<Icon name="chevron.down" size={8} weight="bold" />
          </button>
        )}
      </div>
    </div>
  );
}

/** A quiet capsule for a panel's facts under its name (a Bot's brain and state, a team's people and Bots). */
export function PanelPill({ children, label }: { children: ReactNode; label?: string }) {
  return <span className="panel-pill" aria-label={label}>{children}</span>;
}

/** One of the three actions under the face: an icon over a word, in a rounded tile. */
export function PanelAction({ title, icon, onClick }: { title: string; icon: string; onClick: () => void }) {
  return (
    <button type="button" className="panel-action" onClick={onClick}>
      <Icon name={icon} size={15} weight="medium" />
      <span className="t-caption one-line">{title}</span>
    </button>
  );
}

/** The live state under the name: a dot and a few words. */
export function PanelState({ text, color }: { text: string; color: string }) {
  return (
    <div className="row" style={{ gap: 4, marginTop: 4, justifyContent: "center" }}>
      <span style={{ width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0 }} />
      <span className="t-caption muted">{text}</span>
    </div>
  );
}

/** A group of rows: its name small above, the rows in one rounded card. */
export function PanelGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="col" style={{ gap: 4, minWidth: 0 }}>
      {title && <div className="t-small medium muted" style={{ paddingLeft: 2 }}>{title}</div>}
      <div className="panel-group">{children}</div>
    </div>
  );
}

/** One row: an icon in a tile, the title (and a line under it), a value or a control on the right. */
export function PanelRow({ icon, title, detail, value, chevron, tint, onClick, help, children }: {
  icon: string; title: string; detail?: string | null; value?: string | null; chevron?: boolean; tint?: string;
  onClick?: () => void; help?: string; children?: ReactNode;
}) {
  const label = (
    <>
      <span className="panel-row-icon"><Icon name={icon} size={12} weight="semibold" color={tint ?? "var(--text)"} /></span>
      <span className="col panel-row-text">
        <span className="t-small medium one-line" style={{ color: tint ?? "var(--text)" }}>{title}</span>
        {detail && <span className="t-caption muted two-lines" style={{ fontWeight: 400 }}>{detail}</span>}
      </span>
      <span className="grow" />
      {value && <span className="t-small muted one-line panel-row-value">{value}</span>}
      {chevron && <Icon name="chevron.right" size={10} weight="semibold" color="var(--text-subtle)" />}
    </>
  );
  return (
    <div className="panel-row" title={help}>
      {onClick ? <button type="button" className="panel-row-label" onClick={onClick}>{label}</button> : <span className="panel-row-label">{label}</span>}
      {children}
    </div>
  );
}

/** A line of text inside a group (an empty list, a note). */
export function PanelNote({ children, subtle }: { children: ReactNode; subtle?: boolean }) {
  return <div className={subtle ? "t-caption subtle" : "t-small muted"} style={{ padding: "4px 12px 6px", fontWeight: subtle ? 400 : undefined }}>{children}</div>;
}

/**
 * A part of the panel in a window of its own, in the frame of the app's other sheets (Iago's redesign, approved by
 * Alex 26/10): the title with a quiet line beside it ("2 Bots") and the X, the content in groups with a border,
 * Pronto at the bottom right. Windows corners of 8 px.
 */
export function PanelSheet({ title, subtitle, width = 480, height, onClose, done = "Fechar", children, footer }: {
  title: string; subtitle?: string | null; width?: number; height?: number; onClose: () => void; done?: string | null; children: ReactNode; footer?: ReactNode;
}) {
  return (
    <Dialog onClose={onClose} width={width} className="panel-sheet">
      <div className="col" style={{ gap: 14, height, minHeight: 0 }}>
        {title && (
          <div className="row panel-sheet-head">
            <span className="panel-sheet-title one-line">{title}</span>
            {subtitle && <span className="t-small muted one-line">{subtitle}</span>}
          </div>
        )}
        <div className="col grow panel-sheet-body" style={{ minHeight: 0, maxHeight: height ? undefined : 520, overflowY: "auto" }}>{children}</div>
        {(footer || done) && (
          <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
            {footer}
            {done && <SheetDone label={done} onClose={onClose} />}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** A PanelSheet's "Pronto": it leaves like the sheet's X (inside the Dialog, where useLeave finds it). */
function SheetDone({ label, onClose }: { label: string; onClose: () => void }) {
  const leave = useLeave();
  return <Button variant="primary" onClick={() => leave(onClose)}>{label}</Button>;
}

/** A group inside a PanelSheet: its name small above, the rows in one bordered card. */
export function SheetGroup({ title, aside, children }: { title?: string | null; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="col" style={{ gap: 6, minWidth: 0 }}>
      {(title || aside) && <div className="row sheet-group-title"><span className="grow one-line">{title}</span>{aside}</div>}
      <div className="sheet-group">{children}</div>
    </div>
  );
}

/** A row in a SheetGroup: a face or an icon tile, the name (with its tags) and a line under it, what's on the right. */
export function SheetRow({ leading, title, tags, detail, onClick, help, disabled, children }: {
  leading: ReactNode; title: ReactNode; tags?: ReactNode; detail?: ReactNode; onClick?: (e: React.MouseEvent<HTMLElement>) => void; help?: string; disabled?: boolean; children?: ReactNode;
}) {
  const body = (
    <>
      {leading}
      <span className="col grow" style={{ minWidth: 0, gap: 1 }}>
        <span className="row" style={{ gap: 6, minWidth: 0 }}><span className="sheet-row-title one-line">{title}</span>{tags}</span>
        {detail && <span className="t-small muted one-line">{detail}</span>}
      </span>
    </>
  );
  return (
    <div className="sheet-row" title={help}>
      {onClick ? <button type="button" className="sheet-row-main" disabled={disabled} onClick={onClick}>{body}</button> : <span className="sheet-row-main">{body}</span>}
      {children}
    </div>
  );
}

/** The square behind a row's symbol (Convidar pessoas, the permissions, the apps). */
export function SheetTile({ icon, tint, size = 30 }: { icon: string; tint?: string; size?: number }) {
  return <span className="sheet-tile" style={{ width: size, height: size }}><Icon name={icon} size={Math.round(size * 0.47)} color={tint ?? "var(--text-muted)"} /></span>;
}

// ── Documentos, Links, Mídia ───────────────────────────────────────────────

const isMedia = (f: FileRow) => f.mime.startsWith("image/") || f.mime.startsWith("video/");

/** What a Bot (or a group) made or got, the links said in the chat, and its photos and videos. */
export function PanelFiles({ kind, conversationId, botId, name }: { kind: Exclude<PanelTab, "info"> | "library"; conversationId: string | null; botId?: string; name: string }) {
  const all = useDerived((s) => Object.values(s.files)
    // A voice message's recording lives in its chat, not here (isVoiceMessage, Alex 14/11).
    .filter((f) => !isVoiceMessage(f) && ((botId != null && f.bot_id === botId) || (f.conversation_id != null && f.conversation_id === conversationId)))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)));
  if (kind === "links") return <PanelLinks conversationId={conversationId} />;
  if (kind === "library") return <PanelLibrary files={all} conversationId={conversationId} botId={botId} name={name} />;
  if (kind === "files") {
    const docs = all.filter((f) => !isMedia(f));
    if (!docs.length) return <PanelEmpty title="Nenhum arquivo ainda" detail={`Os arquivos que ${name} criar ou que você mandar aparecem aqui.`} icon="doc" />;
    return (
      <PanelGroup>
        {docs.map((f) => (
          <button key={f.id} type="button" className="panel-file" onClick={() => void openFile(f)} onContextMenu={menuHandler(() => fileMenu(f))}>
            <FileTypeTile name={f.name} />
            <span className="col grow" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
              <span className="t-small medium one-line" style={{ direction: "ltr" }}>{f.name}</span>
              <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{[bytes(f.size_bytes), relative(f.created_at)].join(" · ")}</span>
            </span>
          </button>
        ))}
      </PanelGroup>
    );
  }
  const items = all.filter(isMedia);
  if (!items.length) return <PanelEmpty title="Nenhuma imagem ou vídeo" detail="Fotos e vídeos desta conversa aparecem aqui." icon="photo" />;
  const photos = items.filter((f) => f.mime.startsWith("image/")).length, videos = items.length - photos;
  return (
    <div className="col" style={{ gap: 8, alignItems: "center" }}>
      <div className="media-grid">{items.map((f) => <MediaTile key={f.id} f={f} />)}</div>
      <span className="t-caption subtle" style={{ fontWeight: 400 }}>
        {[photos ? `${photos} ${photos === 1 ? "foto" : "fotos"}` : null, videos ? `${videos} ${videos === 1 ? "vídeo" : "vídeos"}` : null].filter(Boolean).join(", ")}
      </span>
    </div>
  );
}

/** The http(s) links in the conversation, newest first, each once. */
export function findLinks(bodies: string[]): URL[] {
  const seen = new Set<string>(), out: URL[] = [];
  for (const body of [...bodies].reverse()) {
    for (const m of body.matchAll(/https?:\/\/[^\s<>()"'`\]]+/g)) {
      const raw = m[0].replace(/[.,;:!?…]+$/, "");
      try { const u = new URL(raw); if (!seen.has(u.href)) { seen.add(u.href); out.push(u); } } catch { /* not a link */ }
    }
  }
  return out;
}
const site = (u: URL) => u.host.startsWith("www.") ? u.host.slice(4) : u.host || u.href;
const place = (u: URL) => { const p = u.pathname.split("/").filter(Boolean).slice(0, 5); return p.length ? p.map(decodeURIComponentSafe).join(" · ") : null; };
function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

/**
 * The Bot's Biblioteca, like the iPhone's: links, files and pictures together, newest first, by week
 * (Alex, 20/10: it only showed documents; the photos, prints and PDFs were missing).
 */
type LibraryItem = { kind: "link"; url: URL; at: string } | { kind: "file"; f: FileRow; at: string };
function PanelLibrary({ files, conversationId, botId, name }: { files: FileRow[]; conversationId: string | null; botId?: string; name: string }) {
  const msgs = useDerived((s) => (conversationId ? thread(s, conversationId) : []));
  // What you pinned on top, newest first: the same list on the Mac and the iPhone (painel de ideias, 26/10).
  const pins = useDerived((s) => (botId ? s.bots[botId]?.library_pins ?? null : null)) ?? NO_PINS;
  const allFiles = useDerived((s) => s.files);
  const items = useMemo(() => {
    const seen = new Set<string>(), out: LibraryItem[] = [];
    for (const { body, created_at: at } of [...msgs].reverse()) {
      for (const u of findLinks([body])) if (!isLocalLink(u.hostname) && !seen.has(u.href)) { seen.add(u.href); out.push({ kind: "link", url: u, at }); }
    }
    for (const f of files) out.push({ kind: "file", f, at: f.created_at });
    return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }, [msgs, files]);
  const pinned = useMemo(() => pins.flatMap((id): LibraryItem[] => {
    if (id.startsWith("f:")) { const f = allFiles[id.slice(2)]; return f ? [{ kind: "file", f, at: f.created_at }] : []; }
    try { return [{ kind: "link", url: new URL(id.slice(2)), at: "" }]; } catch { return []; }
  }), [pins, allFiles]);
  const rest = items.filter((x) => !pins.includes(itemId(x)));
  if (!rest.length && !pinned.length) return <PanelEmpty title="Nada ainda" detail={`Os links, arquivos e imagens de ${name} aparecem aqui: o que ele fizer e o que você mandar.`} icon="books.vertical" />;
  const pin = (x: LibraryItem): MenuItem[] => {
    if (!botId) return [];
    const on = pins.includes(itemId(x));
    return [{ kind: "item", icon: on ? "pin.slash" : "pin", title: on ? "Desafixar" : "Fixar no topo", action: () => void toggleLibraryPin(botId, itemId(x)) }, { kind: "divider" }];
  };
  const row = (x: LibraryItem) => x.kind === "link" ? (
    <button key={`l:${x.url.href}`} type="button" className="panel-file" title={x.url.href} onClick={() => void native.files.openExternal(x.url.href)}
      onContextMenu={menuHandler(() => [...pin(x), { kind: "item", icon: "doc.on.doc", title: "Copiar link", action: () => void native.files.clipboardWrite(x.url.href) }])}>
      <AppLogo domain={x.url.hostname} size={30} fallback="link" />
      <span className="col grow" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
        <span className="t-small medium one-line">{site(x.url)}</span>
        <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{place(x.url) ?? x.url.hostname}</span>
      </span>
      <Icon name="arrow.up.right" size={11} weight="semibold" color="var(--text-subtle)" />
    </button>
  ) : (
    <button key={`f:${x.f.id}`} type="button" className="panel-file" title={x.f.name} onClick={() => void openFile(x.f)} onContextMenu={menuHandler(() => [...pin(x), ...fileMenu(x.f)])}>
      {isMedia(x.f) ? <span className="lib-thumb"><MediaTile f={x.f} still /></span> : <FileTypeTile name={x.f.name} />}
      <span className="col grow" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
        <span className="t-small medium one-line" style={{ direction: "ltr" }}>{x.f.name.split(/[\\/]/).pop()}</span>
        <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{libraryFileLine(x.f.mime, bytes(x.f.size_bytes), x.f.origin === "user_upload", relative(x.f.created_at))}</span>
      </span>
    </button>
  );
  return (
    <div className="col" style={{ gap: 16 }}>
      {pinned.length > 0 && <PanelGroup title="Fixados">{pinned.map(row)}</PanelGroup>}
      {libraryGroups(rest, (x) => new Date(x.at)).map((g) => (
        <PanelGroup key={g.title} title={g.title}>{g.items.map(row)}</PanelGroup>
      ))}
    </div>
  );
}
const NO_PINS: string[] = [];   // one empty list: a fresh [] in a selector re-renders forever
/** The Library's own id for an item, the one pins keep: "f:<file id>" or "l:<url>". */
const itemId = (x: LibraryItem) => (x.kind === "file" ? `f:${x.f.id}` : `l:${x.url.href}`);

function PanelLinks({ conversationId }: { conversationId: string | null }) {
  const bodies = useDerived((s) => (conversationId ? thread(s, conversationId).map((m) => m.body) : []));
  const found = useMemo(() => findLinks(bodies), [bodies]);   // bodies keeps its identity until a message changes
  if (!found.length) return <PanelEmpty title="Nenhum link" detail="Os links que aparecerem na conversa ficam reunidos aqui." icon="link" />;
  return (
    <PanelGroup>
      {found.map((u) => (
        <button key={u.href} type="button" className="panel-file" title={u.href} onClick={() => void native.files.openExternal(u.href)}>
          <AppLogo domain={u.hostname} size={30} fallback="link" />
          <span className="col grow" style={{ gap: 1, minWidth: 0, textAlign: "left" }}>
            <span className="t-small medium one-line">{site(u)}</span>
            {place(u) && <span className="t-caption muted one-line" style={{ fontWeight: 400 }}>{place(u)}</span>}
          </span>
          <Icon name="arrow.up.right" size={11} weight="semibold" color="var(--text-subtle)" />
        </button>
      ))}
    </PanelGroup>
  );
}

export function PanelEmpty({ title, detail, icon }: { title: string; detail: string; icon: string }) {
  return (
    <div className="col" style={{ alignItems: "center", gap: 4, padding: "20px 0", textAlign: "center" }}>
      <Icon name={icon} size={26} color="var(--text-subtle)" style={{ marginBottom: 2 }} />
      <span className="t-body semibold">{title}</span>
      <span className="t-small muted">{detail}</span>
    </div>
  );
}

/** The file's extension in a small coloured tile: each type keeps its own colour. */
function FileTypeTile({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toUpperCase() : "";
  const fill = ext === "PDF" ? "rgb(191,56,43)" : ["CSV", "XLSX", "XLS", "NUMBERS"].includes(ext) ? "rgb(31,122,77)"
    : ["DOC", "DOCX", "PAGES"].includes(ext) ? "rgb(41,92,191)" : ["KEY", "PPT", "PPTX"].includes(ext) ? "rgb(204,107,26)" : "rgb(89,89,89)";
  return <span className="file-tile" style={{ background: fill, fontSize: ext.length > 3 ? 8 : 10 }} aria-hidden>{ext ? ext.slice(0, 4) : "DOC"}</span>;
}

/** One square of the Mídia grid: the picture, a play mark on videos. `still`: only the picture (the Biblioteca's small square). */
function MediaTile({ f, still }: { f: FileRow; still?: boolean }) {
  const video = f.mime.startsWith("video/");
  const url = useFileURL(video || f.mime.includes("svg") ? null : f);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (still) return url && !failed ? <img src={url} alt="" onError={() => setFailed(true)} /> : <Icon name={video ? "film" : "photo"} size={12} color="var(--text-subtle)" />;
  return (
    <button type="button" className="media-tile" title={f.name} onClick={() => void openFile(f)} onContextMenu={menuHandler(() => fileMenu(f))}>
      {url && !failed ? <img src={url} alt="" onError={() => setFailed(true)} /> : <Icon name={video ? "film" : "photo"} size={16} color="var(--text-subtle)" />}
      {video && <span className="media-play"><Icon name="play.fill" size={14} weight="bold" color="#fff" /></span>}
    </button>
  );
}
