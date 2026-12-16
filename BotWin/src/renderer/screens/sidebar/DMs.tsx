// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The sidebar with no server open: DMs, like the iPhone's DMs tab (BotMac SidebarDMs.swift; Alex, 14/11). The faces you
// talk to most lately on top, the filters (Todos, Não lidas, Bots, Pessoas), then every chat out of a server, newest
// first: the face, the name, the last thing said, the count of what's new. And a channel's row (BotKitUI ChannelRows.swift).
import { useState } from "react";
import { useApp, select, type MenuItem } from "../../lib/store.ts";
import { dmItems, dmTiles, groupFace, isGuest, unreadCount, previewLine, type SidebarItem } from "../../lib/derive.ts";
import { hueIndex } from "../../lib/mascot.ts";
import { DM_FILTERS, dmEmptyLine, setDMFilter, useSidebarPrefs, channelName, channelCount, initials } from "../../lib/sidebarExtra.ts";
import { menuHandler } from "../../ui/AppMenu.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Mascot, HUES } from "../../ui/Mascot.tsx";
import { IconButton } from "../../ui/kit.tsx";
import { DRAG_ROW } from "./Servers.tsx";

/** "# canal-do-youtube" for a channel (a group named after its members keeps its name), else the chat's title. */
export function rowName(x: SidebarItem, guest: boolean): { name: string; channel: boolean } {
  if (x.kind !== "group" || guest) return { name: x.title, channel: false };
  const slug = x.conversation.title ? channelName(x.conversation.title) : "";
  return { name: slug || x.title, channel: true };
}

/** A chat's face, a rounded square as on the iPhone: the Bot's tile, a person's photo or initials, or a channel's #. */
function DMFace({ item, size }: { item: SidebarItem; size: number }) {
  const s = useApp();
  const r = Math.round(size * 0.28);
  const box = { width: size, height: size, borderRadius: r };
  if (item.kind === "group") {
    const person = isGuest(s, item.id) ? groupFace(s, item.id) : null;
    if (person) return <span className="dm-face" style={box} aria-hidden>{person.photo ? <img src={person.photo} alt="" /> : <span className="initials" style={{ fontSize: Math.round(size * 0.36) }}>{initials(person.name)}</span>}</span>;
    return <span className="dm-face" style={box} aria-hidden><Icon name="number" size={Math.round(size * 0.4)} weight="semibold" color="var(--text-muted)" /></span>;
  }
  const bot = item.bots[0];
  if (!bot) return <span className="dm-face" style={box} aria-hidden />;
  return (
    <span className="dm-face" style={{ ...box, background: bot.avatar_url ? undefined : `color-mix(in srgb, ${HUES[hueIndex(bot.avatar_seed)]} 20%, transparent)` }} aria-hidden>
      {bot.avatar_url ? <img src={bot.avatar_url} alt="" /> : <Mascot seed={bot.avatar_seed} size={Math.round(size * 0.64)} working={item.working} />}
    </span>
  );
}

export function SidebarDMs({ menu }: { menu: (x: SidebarItem) => MenuItem[] }) {
  const s = useApp();
  const filter = useSidebarPrefs((p) => p.dmFilter);
  const tiles = dmTiles(s);
  const list = dmItems(s, filter);
  const unread = unreadCount(s);
  const sel = s.selectedConversationId;
  return (
    <div className="col" style={{ minWidth: 0 }}>
      {tiles.length > 1 && (
        <div className="dm-tiles">
          {tiles.map((x) => {
            const hot = x.unread || x.waiting != null;
            const a11y = [x.title, x.waiting ? `esperando você: ${x.waiting}` : null, x.unread ? "não lida" : null].filter(Boolean).join(", ");
            return (
              <button key={x.id} type="button" className={`dm-tile${hot ? " hot" : ""}`} title={x.title} aria-label={a11y} onClick={() => select(x.id)} onContextMenu={menuHandler(() => menu(x))}>
                <span className="face-wrap">
                  <DMFace item={x} size={44} />
                  {x.waiting ? <span className="ask" aria-hidden>?</span> : x.unread ? <span className="dot" aria-hidden /> : null}
                </span>
                <span className="name one-line">{x.title}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="dm-pills" role="tablist" aria-label="Filtros">
        {DM_FILTERS.map((f) => {
          const n = f === "Não lidas" ? unread : 0;
          return (
            <button key={f} type="button" role="tab" aria-selected={f === filter} aria-label={n > 0 ? `${f}, ${n}` : f} className={`dm-pill${f === filter ? " on" : ""}`} onClick={() => setDMFilter(f)}>
              {f === "Bots" && <Icon name="bot.glyph" size={13} />}{f}{n > 0 && <b>{n}</b>}
            </button>
          );
        })}
      </div>
      {!list.length && <div className="inline-empty row" style={{ gap: 6 }}>{filter === "Bots" && <Icon name="bot.glyph" size={15} color="var(--text-subtle)" />}{dmEmptyLine(filter)}</div>}
      {list.map((x) => <DMRow key={x.id} item={x} selected={x.id === sel} menu={() => menu(x)} />)}
    </div>
  );
}

/** A DM row, Slack's density: the face, the name, the last thing said under it (amber when it waits on you), the count of what's new. */
function DMRow({ item, selected, menu }: { item: SidebarItem; selected: boolean; menu: () => MenuItem[] }) {
  const s = useApp();
  const hot = item.unread || item.waiting != null;
  const said = (item.waiting ?? previewLine(item)).trim();
  const { name, channel } = rowName(item, isGuest(s, item.id));
  const shown = said || (item.kind === "group" ? "Nenhuma mensagem ainda" : item.bots[0]?.label?.trim() || "Bot");
  const a11y = [channel ? `# ${name}` : name, item.waiting ? `esperando você: ${item.waiting}` : said || null, item.unread ? "não lida" : null].filter(Boolean).join(", ");
  return (
    <button type="button" className={`dm-row${selected ? " selected" : ""}${hot ? " hot" : ""}${item.unread ? " unread" : ""}`} aria-label={a11y} aria-pressed={selected}
      data-row-id={item.id} draggable onDragStart={(e) => { e.dataTransfer.setData(DRAG_ROW, item.id); e.dataTransfer.effectAllowed = "move"; }}
      onClick={() => select(item.id)} onContextMenu={menuHandler(menu)}>
      <DMFace item={item} size={34} />
      <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
        <span className="name one-line">{channel ? `# ${name}` : name}</span>
        <span className="row" style={{ gap: 4, minWidth: 0 }}>
          <span className={`said one-line grow${item.waiting ? " waiting" : ""}`}>{shown}</span>
          {hot && <span className={`count-badge${item.waiting ? " attention" : ""}`} aria-hidden>{channelCount(Math.max(item.unreadCount ?? 0, 1))}</span>}
        </span>
      </span>
    </button>
  );
}

/**
 * One channel in the list (ChannelRow): the # where a Bot's face would be (a green dot while a Bot works in it), the name,
 * and under it who said the last thing in bold and what (Alex, 14/11), or what a Bot wants in amber; on the right the
 * hand, the count of what's new or the pin; on hover its settings.
 */
export function ChannelRow({ item, selected, onOpen, onSettings, menu }: {
  item: SidebarItem; selected: boolean; onOpen: () => void; onSettings?: () => void; menu: () => MenuItem[];
}) {
  const s = useApp();
  const [hover, setHover] = useState(false);
  const count = item.unread ? Math.max(item.unreadCount ?? 0, 1) : 0;
  const bold = count > 0;
  const { name } = rowName(item, isGuest(s, item.id));
  const said = item.preview.trim();
  const a11y = [`Canal ${name}`, item.waiting ?? (said ? (item.author ? `${item.author}: ${said}` : said) : null),
    count ? (count === 1 ? "1 não lida" : `${channelCount(count)} não lidas`) : null, item.working ? "Trabalhando" : null, item.pinned ? "fixado" : null].filter(Boolean).join(", ");
  const actions = !!onSettings && (hover || selected);
  return (
    <div role="button" tabIndex={0} aria-label={a11y} aria-pressed={selected} className={`channel-row${selected ? " selected" : ""}${bold ? " bold" : ""}`}
      onClick={onOpen} onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onContextMenu={menuHandler(menu)}>
      <span className="hash" aria-hidden>
        <Icon name="number" size={15} weight={bold ? "bold" : "medium"} />
        {item.working && <span className="working-dot" />}
      </span>
      <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
        <span className="name one-line">{name}</span>
        {item.waiting ? <span className="said waiting one-line">{item.waiting}</span>
          : said ? <span className="said one-line">{item.author && <b>{item.author}: </b>}{said}</span>
          : <span className="said one-line">Nenhuma mensagem ainda</span>}
      </span>
      {actions ? (
        <span className="row" style={{ gap: 2 }} onClick={(e) => e.stopPropagation()}>
          <IconButton icon="gearshape" label="Ajustes do canal" size={28} onClick={onSettings} />
        </span>
      ) : item.waiting ? <Icon name="hand.raised.fill" size={11} color="var(--warning)" />
        : count ? <span className="count-badge" aria-hidden>{channelCount(count)}</span>
        : item.pinned ? <Icon name="pin.fill" size={10} color="var(--text-subtle)" /> : null}
    </div>
  );
}
