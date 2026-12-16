// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Bot no cursor" on the Bots' computer (ScreenBuddy.swift; Alex, 31/10): over a Bot's live screen, its
// mascot flies to each click or typing in the browser with a short label ("Clicando em Enviar"). botd writes
// where and what to screen-activity.jsonl (botd/src/screen-pointer.ts); the main process reads it while this
// shows. Drawn over the picture, never on the computer's own screen (it would be in the Bot's screenshots).
import { useEffect, useRef, useState } from "react";
import { useApp } from "../lib/store.ts";
import { native } from "../lib/native.ts";
import { placeBuddy, type Box } from "../lib/screenBuddy.ts";
import { HUES, Mascot } from "./Mascot.tsx";
import { hueIndex } from "../lib/mascot.ts";
import { DEEP } from "../lib/accent.ts";
import "./screenbuddy.css";

type Pointer = { time: number; bot_id: string; x: number; y: number; w: number; h: number; label: string };
const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Lay it over the live screen (same box). Shows nothing until the Bot acts; hides 4 s after its last action. */
export function ScreenBuddy({ screen }: { screen: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box>({ w: 0, h: 0 });
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const [visible, setVisible] = useState(false);
  const [shown, setShown] = useState("");
  const [labelOn, setLabelOn] = useState(false);
  const [pulse, setPulse] = useState(0);
  const bot = useApp((s) => (pointer ? s.bots[pointer.bot_id] : undefined));
  const seed = bot?.avatar_seed ?? pointer?.bot_id ?? "";
  const size = box.w > 700 ? 34 : 24;

  // The file, a few times a second, from where it ended when the screen opened.
  useEffect(() => {
    let offset = -1, alive = true;
    const tick = () => void native.call<{ offset: number; pointer: Pointer | null }>("computer:pointers", screen, offset).then((r) => {
      if (!alive || !r) return;
      offset = r.offset;
      if (r.pointer) setPointer(r.pointer);
    }).catch(() => {});
    tick();
    const t = setInterval(tick, 250);
    return () => { alive = false; clearInterval(t); };
  }, [screen]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Each action: show, type the label letter by letter (held 3 s), ring at the spot, hide after 4 s.
  useEffect(() => {
    if (!pointer) return;
    setVisible(true);
    const timers: ReturnType<typeof setTimeout>[] = [];
    const text = pointer.label ?? "";
    setLabelOn(!!text);
    if (reduced()) { setShown(text); setPulse((n) => n + 1); }
    else {
      setShown("");
      let at = 0;
      [...text].forEach((_, i) => { at += 30 + Math.random() * 30; timers.push(setTimeout(() => setShown(text.slice(0, i + 1)), at)); });
      timers.push(setTimeout(() => setPulse((n) => n + 1), 650));
    }
    timers.push(setTimeout(() => setLabelOn(false), (reduced() ? 0 : text.length * 45) + 3000));
    timers.push(setTimeout(() => setVisible(false), 4000));
    return () => timers.forEach(clearTimeout);
  }, [pointer]);

  const place = pointer && box.w > 0 ? placeBuddy(pointer, box, size) : null;
  const look = place ? (() => { const dx = place.target.x - place.spot.x, dy = place.target.y - place.spot.y, d = Math.max(Math.hypot(dx, dy), 1); return { x: dx / d, y: dy / d }; })() : undefined;
  return (
    <div ref={ref} className="screen-buddy" aria-hidden="true">
      {place && (
        <>
          {pulse > 0 && visible && <span key={pulse} className="screen-buddy-pulse" style={{ left: place.target.x - 14, top: place.target.y - 14, borderColor: HUES[hueIndex(seed)] }} />}
          {/* Near the right edge the label goes on the mascot's left, so it never runs off the picture. */}
          <div className={`screen-buddy-mascot${visible ? " on" : ""}${place.spot.x > box.w * 0.7 ? " flip" : ""}`} style={{ width: size, height: size, transform: `translate(${place.spot.x - size / 2}px, ${place.spot.y - size / 2}px)` }}>
            <span className="screen-buddy-lift" key={pointer!.time}><Mascot seed={seed} size={size} blinks looking={look} /></span>
            {labelOn && shown && <span className="screen-buddy-label" style={{ background: DEEP[hueIndex(seed)] }}>{shown}</span>}
          </div>
        </>
      )}
    </div>
  );
}
