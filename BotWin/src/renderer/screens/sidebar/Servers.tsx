// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Servers like Discord's (Alex, 12/11; BotKitUI Servers.swift, BotMac SidebarView.serverRail, NewBotViews.swift
// ServerSheet, BrainMenu.swift PlansGauge): a narrow column of tiles left of the list, "Mensagens diretas" first, then
// each server (its photo, letter or emoji in its colour) and Novo servidor; at its foot how much of the plans is used and
// Configurações. A server is a folder with an icon, a colour and the project's context its Bots read.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useApp, openServer, createServer, editServer, type MenuItem } from "../../lib/store.ts";
import {
  serverEntries, openServer as openServerOf, folders, folderOf, folderOfTeam, groupTitle, members, myBots, ownTeams, primaryBot, planRows, planName, fullestPlanWindow,
} from "../../lib/derive.ts";
import { engineLogoDomain, limitLine, limitName, type Conversation, type EngineLimits } from "../../lib/models.ts";
import {
  entryId, railBar, serverA11y, serverCount, serverGlyph, serverHue, serverPhoto, hueOfPixels, planMissing, planTint,
  PHOTO_SIDE, SERVER_NAME_LIMIT, SERVER_ABOUT_LIMIT, type ServerEntry,
} from "../../lib/sidebarExtra.ts";
import { native } from "../../lib/native.ts";
import { menuHandler } from "../../ui/AppMenu.tsx";
import { IconButton, Button } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { BotAvatar, GroupAvatar } from "../../ui/Avatar.tsx";
import { HUES, HUE_INK_DARK, HUE_INK_LIGHT } from "../../ui/Mascot.tsx";
import { Sheet } from "../create/parts.tsx";
import "./servers.css";

/** What a dragged Bot or channel row carries (its conversation id). */
export const DRAG_ROW = "application/x-bots-row";
/** Layout.serverIcon. */
const ICON = 48;
const radius = (size: number) => Math.round(size * 0.3);

/** A server's square: its photo, else its letter or emoji in its colour on a soft fill; the DMs' is two speech bubbles. */
export function ServerTile({ entry, size = ICON, selected = false }: { entry: Pick<ServerEntry, "serverId" | "glyph" | "hue" | "photo">; size?: number; selected?: boolean }) {
  const dark = useApp((s) => s.dark);
  const r = radius(size);
  if (entry.serverId == null && !entry.glyph) {
    return (
      <span className="server-tile dms" style={{ width: size, height: size, borderRadius: r }} aria-hidden>
        <Icon name="bubble.left.and.bubble.right.fill" size={Math.round(size * 0.36)} weight="semibold" color={selected ? "var(--text)" : "var(--text-muted)"} />
      </span>
    );
  }
  const hue = HUES[entry.hue] ? entry.hue : 0;
  const color = HUES[hue];
  const photo = serverPhoto(entry.photo);
  if (photo) {
    return (
      <span className="server-tile" style={{ width: size, height: size, borderRadius: r, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} ${selected ? 70 : 35}%, transparent)` }} aria-hidden>
        <img src={photo} alt="" draggable={false} style={{ borderRadius: r }} />
      </span>
    );
  }
  return (
    <span className="server-tile" aria-hidden style={{
      width: size, height: size, borderRadius: r, fontSize: Math.round(size * 0.44), color: (dark ? HUE_INK_DARK : HUE_INK_LIGHT)[hue],
      background: `color-mix(in srgb, ${color} ${selected ? 30 : 18}%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} ${selected ? 55 : 28}%, transparent)`,
    }}>{entry.glyph}</span>
  );
}

/** The amber count of what waits on you: up to 9, then "9+". */
export const WaitingCount = ({ n, inline }: { n: number; inline?: boolean }) => <span className={`waiting-count${inline ? " inline" : ""}`} aria-hidden>{serverCount(n)}</span>;

/** One tile of the rail: the square, a thin bar at the left edge (tall when open, a dot when there's something new), the amber count. */
function ServerRailItem({ entry, selected, dropTarget, onOpen, menu, dropZone }: {
  entry: ServerEntry; selected: boolean; dropTarget: boolean; onOpen: () => void; menu?: () => MenuItem[]; dropZone: React.HTMLAttributes<HTMLElement>;
}) {
  const [hover, setHover] = useState(false);
  const bar = railBar(selected, hover, entry);
  return (
    <button type="button" className="server-item" title={entry.name} aria-label={serverA11y(entry.name, selected, entry.unread, entry.waiting)} aria-pressed={selected}
      onClick={onOpen} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onContextMenu={menu ? menuHandler(menu) : undefined} {...dropZone}>
      <span className="server-bar" style={{ height: Math.max(bar, 1), opacity: bar > 0 ? 1 : 0 }} aria-hidden />
      <span className="tile-wrap">
        <ServerTile entry={entry} selected={selected || hover} />
        {dropTarget && <span className="drop-ring" aria-hidden />}
        {entry.waiting > 0 && <WaitingCount n={entry.waiting} />}
      </span>
    </button>
  );
}

/**
 * The rail's column: room for the window's buttons on top, then the DMs, a line, every server and Novo servidor right
 * after the last one; at its foot the plans' gauge and Configurações (Alex, 14/11). A click opens one; a Bot or a channel
 * dropped on a tile moves into that server (on the DMs: out of its server); the right click edits or deletes it.
 */
export function ServerRail({ folderMenu, onDropRow, onOpened, children }: {
  folderMenu: (f: Conversation) => MenuItem[]; onDropRow: (rowId: string, folder: Conversation | undefined) => void;
  /** After a tile opened its server (the folded rail widens to the list). */
  onOpened?: (changed: boolean) => void; children?: ReactNode;
}) {
  const s = useApp();
  const entries = serverEntries(s);
  const open = openServerOf(s)?.id ?? null;
  const [dropServer, setDropServer] = useState<string | null>(null);
  const pick = (id: string | null) => { const changed = id !== open; openServer(id); onOpened?.(changed); };
  const dropZone = (key: string, folder: Conversation | undefined): React.HTMLAttributes<HTMLElement> => ({
    onDragOver: (e) => { if (!e.dataTransfer.types.includes(DRAG_ROW)) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dropServer !== key) setDropServer(key); },
    onDragLeave: () => setDropServer((d) => (d === key ? null : d)),
    onDrop: (e) => { e.preventDefault(); setDropServer(null); const id = e.dataTransfer.getData(DRAG_ROW); if (id) onDropRow(id, folder); },
  });
  return (
    <nav className="server-rail" aria-label="Servidores">
      <div className="drag" style={{ height: 52, flexShrink: 0 }} />
      <div className="server-rail-scroll">
        {entries[0] && <ServerRailItem entry={entries[0]} selected={open == null} dropTarget={dropServer === "all"} onOpen={() => pick(null)} dropZone={dropZone("all", undefined)} />}
        {entries.length > 1 && <span className="server-rail-divider" aria-hidden />}
        {entries.slice(1).map((e) => {
          const f = e.serverId ? s.conversations[e.serverId] : undefined;
          if (!f) return null;
          return <ServerRailItem key={entryId(e)} entry={e} selected={open === f.id} dropTarget={dropServer === f.id} onOpen={() => pick(f.id)} menu={() => folderMenu(f)} dropZone={dropZone(f.id, f)} />;
        })}
        <button type="button" className="new-server" title="Novo servidor" aria-label="Novo servidor" onClick={() => useApp.setState({ showNewFolder: true })}>
          <Icon name="plus" size={16} weight="semibold" />
        </button>
      </div>
      <div className="server-rail-foot">
        <PlansGauge />
        <IconButton icon="gearshape" label="Configurações" size={36} onClick={() => useApp.setState({ showConnectors: false, showSettings: true })} />
        {children}
      </div>
    </nav>
  );
}

// ── the plans' use ──────────────────────────────────────────────────────────

/**
 * At the rail's foot: a ring filled up to the fullest window of any plan, its percent inside; the pointer on it (or a
 * click) shows every plan's meters beside it. Nothing when no engine says its use.
 */
export function PlansGauge() {
  const fullest = useApp(fullestPlanWindow);
  const [shown, setShown] = useState(false);
  const over = useRef({ gauge: false, panel: false });
  const ref = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // Open while the pointer is on the gauge or its panel; a moment's grace to cross from one to the other.
  const settle = () => {
    if (timer.current) clearTimeout(timer.current);
    if (over.current.gauge || over.current.panel) { setShown(true); return; }
    timer.current = setTimeout(() => { if (!over.current.gauge && !over.current.panel) setShown(false); }, 250);
  };
  if (!fullest) return null;
  const used = fullest.used ?? 0;
  const pct = Math.round(used);
  const r = 15, c = 2 * Math.PI * r;
  const rect = shown ? ref.current?.getBoundingClientRect() : null;
  return (
    <>
      <button ref={ref} type="button" className="plans-gauge" aria-label={`Uso dos planos: ${pct}% de ${limitName(fullest.kind).toLowerCase()}`} aria-expanded={shown}
        onClick={() => setShown((v) => !v)} onMouseEnter={() => { over.current.gauge = true; settle(); }} onMouseLeave={() => { over.current.gauge = false; settle(); }}>
        <svg width={34} height={34} viewBox="0 0 34 34" aria-hidden>
          <circle cx={17} cy={17} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={4} />
          {used > 0 && <circle cx={17} cy={17} r={r} fill="none" stroke={planTint(used)} strokeWidth={4} strokeLinecap="round" strokeDasharray={`${Math.min(1, used / 100) * c} ${c}`} />}
        </svg>
        <span style={{ color: used >= 80 ? planTint(used) : "var(--text-muted)" }}>{pct}</span>
      </button>
      {shown && rect && createPortal(
        <div className="plans-panel" role="dialog" aria-label="Uso dos planos" style={{ left: rect.right + 8, bottom: Math.max(8, window.innerHeight - rect.bottom) }}
          onMouseEnter={() => { over.current.panel = true; settle(); }} onMouseLeave={() => { over.current.panel = false; settle(); }}>
          <div className="t-callout" style={{ color: "var(--text)" }}>Uso dos planos</div>
          <PlansList />
        </div>, document.body)}
    </>
  );
}

/** Every plan this computer's engines report: the engine's logo and name, then its meters (or why there's no number yet). */
export function PlansList() {
  const s = useApp();
  return (
    <div className="plans-list">
      {planRows(s).map((p, i) => (
        <div key={`${p.engine.id}-${p.limits?.account ?? i}`} className="col" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 4 }}>
            <AppLogo domain={engineLogoDomain(p.engine)} size={16} fallback="cpu" />
            <span className="t-small semibold one-line" style={{ color: "var(--text)" }}>{planName(p.engine, p.limits)}</span>
          </div>
          {p.limits ? <PlanMeters limits={p.limits} /> : <span className="t-caption muted" style={{ fontWeight: 400 }}>{planMissing(p.engine.id)}</span>}
        </div>
      ))}
    </div>
  );
}

/** One plan's use: a thin bar per window (5 horas, Semana), its percent and when it starts over. Amber from 80%, red from 95%. */
export function PlanMeters({ limits }: { limits: EngineLimits }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      {limits.windows.map((w) => {
        const line = limitLine(w);
        return (
          <div key={w.kind} className="plan-meter" role="img" aria-label={`${limitName(w.kind)}: ${line}`}>
            <div className="row" style={{ gap: 4 }}>
              <span className="t-caption muted">{limitName(w.kind)}</span>
              <span className="t-caption" style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums", color: (w.used ?? 0) >= 80 ? planTint(w.used) : "var(--text-subtle)" }}>{line}</span>
            </div>
            <div className="limit-bar"><span style={{ width: `${Math.min(100, w.used ?? 0)}%`, minWidth: (w.used ?? 0) > 0 ? 3 : 0, background: planTint(w.used) }} /></div>
          </div>
        );
      })}
    </div>
  );
}

// ── the list's top while a server is open ───────────────────────────────────

/** Its tile, its name and what the project is (two lines at most), or the link to say it; the pencil edits it. */
export function ServerHeader({ entry, onEdit, menu }: { entry: ServerEntry; onEdit: () => void; menu: () => MenuItem[] }) {
  const about = entry.about?.trim();
  return (
    <div className="server-header" onContextMenu={menuHandler(menu)}>
      <ServerTile entry={entry} size={32} />
      <div className="col grow" style={{ gap: 2, minWidth: 0 }}>
        <span className="t-callout one-line" style={{ color: "var(--text)" }}>{entry.name}</span>
        {about ? <span className="t-caption muted two-lines" style={{ fontWeight: 400 }}>{about}</span>
          : <span className="t-caption muted" style={{ fontWeight: 400 }}><button type="button" className="link" onClick={onEdit}>Diga do que é o projeto</button>: os Bots dele leem isso.</span>}
      </div>
      <IconButton icon="pencil" label="Editar servidor" size={28} onClick={onEdit} />
    </div>
  );
}

// ── Novo servidor / Editar servidor ─────────────────────────────────────────

/** The palette's hue a picture shows most, read from a 40 px copy of it (null when it can't be read). */
function hueOfPicture(url: string): Promise<number | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => {
      try {
        const side = 40, w = Math.max(1, Math.round(side * Math.min(1, img.width / img.height))), h = Math.max(1, Math.round(side * Math.min(1, img.height / img.width)));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return done(null);
        ctx.drawImage(img, 0, 0, w, h);
        done(hueOfPixels(ctx.getImageData(0, 0, w, h).data, w, h));
      } catch { done(null); }
    };
    img.onerror = () => done(null);
    img.src = url;
  });
}

/**
 * Novo servidor / Editar servidor: the name, the icon (a click on the tile picks a photo; without one, the name's first
 * letter or emoji), the colour from the Bots' hues and "Sobre o projeto"; a new one also takes teams and Bots.
 */
export function ServerSheet({ editing, onClose }: { editing: Conversation | null; onClose: () => void }) {
  const s = useApp();
  const [name, setName] = useState(editing?.title ?? "");
  const [icon, setIcon] = useState(editing?.team?.icon ?? "");
  const [photo, setPhoto] = useState<string | null>(serverPhoto(editing?.team?.photo));
  const [hue, setHue] = useState(() => {
    if (editing) return serverHue(editing.team?.hue, editing.id);
    // A colour no server has yet, so tiles side by side don't look alike.
    const used = new Set(folders(useApp.getState()).map((f) => serverHue(f.team?.hue, f.id)));
    return Math.max(0, HUES.findIndex((_, i) => !used.has(i)));
  });
  const [about, setAbout] = useState(editing?.team?.about ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [bots, setBots] = useState<string[]>(() => { const b = useApp.getState().newFolderWith; return !editing && b ? [b] : []; });
  const [teams, setTeams] = useState<string[]>(() => { const t = useApp.getState().newFolderTeam; return !editing && t ? [t] : []; });
  const main = primaryBot(s)?.id;
  const allBots = editing ? [] : myBots(s).filter((b) => !b.hidden && b.id !== main).sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }));
  const allTeams = editing ? [] : ownTeams(s);
  const picked = allTeams.filter((t) => teams.includes(t.id));
  const botIds = [...new Set([...bots, ...picked.flatMap((t) => t.bot_ids).filter((b) => b !== main)])];
  const teamOf = (id: string) => picked.find((t) => t.bot_ids.includes(id)) ?? null;
  const summary = !teams.length && !botIds.length ? "Dá para arrastar Bots para ele depois"
    : [teams.length ? `${teams.length} ${teams.length === 1 ? "equipe" : "equipes"}` : null, `${botIds.length} ${botIds.length === 1 ? "Bot" : "Bots"}`].filter(Boolean).join(" · ");
  const ok = !!name.trim() && about.length <= SERVER_ABOUT_LIMIT;
  const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const usePicture = async (path: string | null | undefined) => {
    if (!path) return;
    try {
      const url = serverPhoto(await native.files.imageDataURL(path, PHOTO_SIDE, "jpeg"));
      if (!url) throw new Error("no photo");
      setProblem(null); setPhoto(url);
      // The colour follows the photo (Alex, 14/11): the palette's hue it shows most; still yours to change.
      const h = await hueOfPicture(url);
      if (h != null) setHue(h);
    } catch { setProblem("Não consegui abrir essa imagem. Tente outra."); }
  };
  const choose = async () => {
    const [p] = await native.files.pickFiles({ images: true, message: "Escolha uma foto para o servidor", buttonLabel: "Usar foto" });
    await usePicture(p);
  };
  const tileMenu = (): MenuItem[] => [
    { kind: "item", icon: "photo", title: photo ? "Trocar foto" : "Escolher foto", action: () => void choose() },
    ...(photo || icon ? [{ kind: "item", icon: "xmark.circle", title: "Usar a letra do nome", destructive: true, action: () => { setIcon(""); setPhoto(null); } } as MenuItem] : []),
  ];
  const save = () => {
    if (!ok) return;
    if (editing) void editServer(editing, { name, icon, photo, hue, about });
    else void createServer({ name, icon, photo, hue, about, botIds });
    close();
  };
  const close = () => { useApp.setState({ newFolderWith: null, newFolderTeam: null }); onClose(); };
  const swatch = (i: number): CSSProperties => ({ background: HUES[i] });
  return (
    <Sheet width={480} onClose={close} className="folder-sheet" onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); save(); } }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="folder-sheet-title">{editing ? "Editar servidor" : "Novo servidor"}</div>
        <button type="button" className="icon-btn" aria-label="Fechar" onClick={close}><Icon name="xmark" size={13} weight="semibold" color="var(--text-muted)" /></button>
      </div>
      <div className="folder-pick" style={{ gap: 16, maxHeight: 560 }}>
        <div className="col" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 12 }}>
            <button type="button" className={`server-form-tile${dropping ? " dropping" : ""}`} title="Escolher uma foto para o servidor"
              aria-label={photo ? "Trocar a foto do servidor" : "Escolher uma foto para o servidor"} onClick={() => void choose()} onContextMenu={menuHandler(tileMenu)}
              onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }} onDragLeave={() => setDropping(false)}
              onDrop={(e) => { e.preventDefault(); setDropping(false); const f = e.dataTransfer.files[0]; if (f) void usePicture(window.bots.pathForFile(f)); }}>
              <ServerTile entry={{ serverId: "new", glyph: serverGlyph(icon, name), hue, photo }} size={56} selected />
              <span className="pen" aria-hidden><Icon name="pencil" size={10} weight="bold" /></span>
            </button>
            <label className="folder-name grow">
              <input value={name} placeholder="Nome do servidor" aria-label="Nome do servidor" autoFocus maxLength={SERVER_NAME_LIMIT} onChange={(e) => setName(e.target.value)} />
            </label>
          </div>
          {problem ? <div className="t-small" style={{ color: "var(--danger)" }}>{problem}</div>
            : !photo && <div className="t-small muted">Clique no ícone ou arraste uma imagem nele. Sem foto, vale a primeira letra ou emoji do nome.</div>}
        </div>
        <div className="col" style={{ gap: 4 }}>
          <div className="t-caption subtle">Cor</div>
          <div className="hue-picker" role="radiogroup" aria-label="Cor">
            {HUES.map((_, i) => (
              <button key={i} type="button" role="radio" aria-checked={hue === i} aria-label={`Cor ${i + 1}`} className={`hue-swatch${hue === i ? " on" : ""}`} onClick={() => setHue(i)}>
                <span style={swatch(i)} />
              </button>
            ))}
          </div>
        </div>
        <div className="col" style={{ gap: 4 }}>
          <div className="t-caption subtle">Sobre o projeto</div>
          <textarea className="server-about" value={about} maxLength={SERVER_ABOUT_LIMIT} placeholder="Para quem é, o tom, o que é. Uma ou duas frases." onChange={(e) => setAbout(e.target.value)} />
          <div className="t-small muted">Cada Bot deste servidor lê isso antes de trabalhar.</div>
        </div>
        {allTeams.length > 0 && (
          <>
            <div className="t-small semibold muted">Equipes</div>
            <div className="panel-group">
              {allTeams.map((t) => {
                const on = teams.includes(t.id);
                const f = folderOfTeam(s, t);
                return (
                  <button key={t.id} type="button" className="folder-row" aria-pressed={on} onClick={() => toggle(teams, setTeams, t.id)}>
                    <GroupAvatar members={members(s, t)} person="" size={28} cutout="var(--surface-2)" />
                    <span className="col grow" style={{ minWidth: 0 }}>
                      <span className="t-body one-line">{groupTitle(s, t)}</span>
                      <span className="t-caption subtle one-line">{[f ? `no servidor ${f.title ?? ""}` : null, `${t.bot_ids.length} Bots`].filter(Boolean).join(" · ")}</span>
                    </span>
                    <Icon name={on ? "checkmark.circle.fill" : "circle"} size={18} color={on ? "var(--accent)" : "var(--text-subtle)"} />
                  </button>
                );
              })}
            </div>
          </>
        )}
        {allBots.length > 0 && (
          <>
            <div className="t-small semibold muted">Bots</div>
            <div className="panel-group">
              {allBots.map((b) => {
                const team = teamOf(b.id);
                const on = !!team || bots.includes(b.id);
                const f = folderOf(s, b.id);
                const detail = team ? `com a equipe ${groupTitle(s, team)}` : f ? `no servidor ${f.title ?? ""}` : null;
                return (
                  <button key={b.id} type="button" className="folder-row" aria-pressed={on} disabled={!!team} onClick={() => toggle(bots, setBots, b.id)}>
                    <BotAvatar seed={b.avatar_seed} photo={b.avatar_url} size={28} />
                    <span className="col grow" style={{ minWidth: 0 }}>
                      <span className="t-body one-line">{b.name}</span>
                      {detail && <span className="t-caption subtle one-line">{detail}</span>}
                    </span>
                    <Icon name={on ? "checkmark.circle.fill" : "circle"} size={18} color={on && !team ? "var(--accent)" : "var(--text-subtle)"} />
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        <span className="t-small muted grow">{editing ? "" : summary}</span>
        <Button variant="secondary" onClick={close}>Cancelar</Button>
        <Button variant="primary" disabled={!ok} onClick={save}>{editing ? "Salvar" : "Criar servidor"}</Button>
      </div>
    </Sheet>
  );
}

