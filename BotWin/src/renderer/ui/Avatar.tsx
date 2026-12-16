// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// BotAvatar, PersonAvatar, GroupAvatar and their badges (BotKitUI Avatar.swift, Team.swift; spec/design.md §2.5).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Mascot, mascotOutline, type Follow } from "./Mascot.tsx";
import { Icon } from "./Icon.tsx";
import type { BotRow } from "../lib/models.ts";
import { BotBirth, SleepyMascot } from "./Sleeping.tsx";
import { isDozing } from "../lib/shellExtra.ts";
import "./avatar.css";

/** Looked at again each minute while `on`, so a Bot falls asleep as time passes, not only when the list changes. */
function useMinute(on: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/**
 * A Bot's avatar: its photo if it has one, otherwise its mascot. `badge`: off where the row draws its own state dot
 * (two badges sat askew). `primary` (or `crowned`): your main Bot wears a king's crown on its head (it had a star
 * badge in the corner; Alex, 22/10). `idleSince`: left alone since then, after 20 minutes it dozes (eyes shut,
 * breathing, a few z's) and hops awake when that ends. `arriving`: a new Bot on its first turn, being born.
 */
export function BotAvatar({ seed, size, photo, working, follow, blinks, primary, crowned, badge = true, idleSince, arriving, style }: {
  seed: string; size: number; photo?: string | null; working?: boolean; follow?: Follow; blinks?: boolean; primary?: boolean; crowned?: boolean;
  badge?: boolean; idleSince?: number | null; arriving?: boolean; style?: CSSProperties;
}) {
  const crown = !!(crowned ?? primary);
  const now = useMinute(idleSince != null);
  const dozing = !working && !arriving && isDozing(idleSince, now);
  // Woken: one hop, as on the site.
  const [hop, setHop] = useState(false);
  const was = useRef(dozing);
  useEffect(() => {
    if (was.current && !dozing) { setHop(true); const t = setTimeout(() => setHop(false), 450); was.current = dozing; return () => clearTimeout(t); }
    was.current = dozing;
  }, [dozing]);
  const image = photo && photo.startsWith("data:image/");
  return (
    <span className="avatar" style={{ width: size, height: size, ...style }}>
      {image
        ? <img src={photo!} alt="" style={{ width: size, height: size, borderRadius: size * 0.32, objectFit: "cover", display: "block" }} />
        : arriving ? <BotBirth seed={seed} size={size} />
        : dozing ? <SleepyMascot seed={seed} size={size} crowned={crown} />
        : <span className={hop ? "avatar-hop" : undefined} style={{ display: "block" }}>
            <Mascot seed={seed} size={size} follow={follow} blinks={blinks} working={working} crowned={crown} />
          </span>}
      {working && badge ? <WorkingBadge size={size} /> : crown && image && !working ? <PrimaryBadge /> : null}
    </span>
  );
}

export function WorkingBadge({ size }: { size: number }) {
  const d = Math.max(7, size * 0.3);
  return (
    <span className="working-badge" style={{ width: d, height: d, right: -2, bottom: -2 }}>
      <span className="working-ring" />
    </span>
  );
}

/** The main Bot's mark where there's no mascot to crown (a photo): a crown in a warm dot. */
export function PrimaryBadge({ size = 13 }: { size?: number }) {
  return (
    <span className="primary-badge" style={{ width: size, height: size }} title="Bot principal" aria-label="Bot principal">
      <Icon name="crown.fill" size={size * 0.55} weight="bold" color="var(--bg)" />
    </span>
  );
}

/** A team's leader: the yellow star the main Bot used to wear (it has a crown now; the blue flag before; Alex, 22/10). */
export function LeaderBadge({ size = 13, style }: { size?: number; style?: CSSProperties }) {
  return (
    <span className="leader-star" style={{ width: size, height: size, ...style }} title="Líder da equipe" aria-label="Líder da equipe">
      <Icon name="star.fill" size={size * 0.55} weight="bold" color="var(--bg)" />
    </span>
  );
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? "").join("").toUpperCase();
}

export function PersonAvatar({ name, size, photo, style }: { name: string; size: number; photo?: string | null; style?: CSSProperties }) {
  if (photo) return <img src={photo} alt="" className="person-photo" style={{ width: size, height: size, ...style }} />;
  const ini = name && name !== "Você" ? initials(name) : "";
  return (
    <span className="person-avatar" style={{ width: size, height: size, ...style }}>
      {ini ? <span style={{ fontSize: size * 0.38, fontWeight: 600, color: "var(--text)" }}>{ini}</span>
        : <Icon name="person.fill" size={size * 0.44} weight="medium" color="var(--text-muted)" />}
    </span>
  );
}

/**
 * Two tiles on a diagonal: the first two Bots, or you and the one Bot. The front tile is cut out of
 * the back one by a ring of the background colour that follows its own silhouette.
 */
export function GroupAvatar({ members, person, personPhoto, size, working, cutout = "var(--bg)", personFirst, idleSince }: {
  members: BotRow[]; person: string; personPhoto?: string | null; size: number; working?: boolean; cutout?: string;
  /** A group with colleagues: the person in front of one Bot whatever the count, so it reads as people and Bots together (Alex, 23/10). */
  personFirst?: boolean;
  /** The group quiet since then: its Bots doze like each of them does in its own row (Alex, 23/10). */
  idleSince?: number | null;
}) {
  const small = size * 0.66, ring = size * 0.05;
  type Tile = { kind: "bot"; bot: BotRow } | { kind: "person" };
  const bot = (b: BotRow): Tile => ({ kind: "bot", bot: b });
  const tiles: Tile[] = personFirst ? [{ kind: "person" }, ...members.slice(0, 1).map(bot)]
    : members.length >= 2 ? [bot(members[0]), bot(members[1])] : [{ kind: "person" }, ...members.slice(0, 1).map(bot)];
  const render = (t: Tile, last: boolean) => t.kind === "person"
    ? <PersonAvatar name={person} size={small} photo={personPhoto} />
    : <BotAvatar seed={t.bot.avatar_seed} size={small} photo={t.bot.avatar_url} working={last && working} idleSince={working ? null : idleSince} />;
  const front = tiles[1];
  const silhouette = front && (front.kind === "person" || (front.bot.avatar_url ?? "").startsWith("data:image/")
    ? <rect x={-ring} y={-ring} width={small + 2 * ring} height={small + 2 * ring} rx={front.kind === "person" ? (small + 2 * ring) / 2 : small * 0.32 + ring} fill={cutout} />
    : <path d={mascotOutline(front.bot.avatar_seed)} transform={`scale(${small})`} fill={cutout} stroke={cutout} strokeWidth={(2 * ring) / small} strokeLinejoin="round" />);
  return (
    <span className="avatar" style={{ width: size, height: size }}>
      {tiles[0] && <span style={{ position: "absolute", left: 0, top: 0 }}>{render(tiles[0], tiles.length === 1)}</span>}
      {front && (
        <span style={{ position: "absolute", left: size - small, top: size - small }}>
          <svg width={small} height={small} style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} aria-hidden>{silhouette}</svg>
          <span style={{ position: "relative" }}>{render(front, true)}</span>
        </span>
      )}
    </span>
  );
}

export function RoleTag({ label }: { label: string }) {
  return <span className="role-tag one-line">{label}</span>;
}
