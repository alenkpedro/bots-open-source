// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The call: a bar on top of its chat, or the whole window (CallBar, CallScreen, CallOrb, CallWaveform in Call.swift).
import { useEffect, useRef, useState } from "react";
import { useApp, previewVoice, myName, errorText } from "../../lib/store.ts";
import { HOST } from "../../lib/native.ts";
import { voiceAbout, voicePreviewText, speedName } from "../../lib/settingsExtra.ts";
import { thread } from "../../lib/derive.ts";
import { plainText, withoutLinks, mmss } from "../../lib/text.ts";
import { hueIndex } from "../../lib/mascot.ts";
import { useEscape, ChoiceMenu, Popover, Spinner } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { HUES } from "../../ui/Mascot.tsx";
import { useCall, endCall, interrupt, setMuted, setCallSetting, VOICES, SPEEDS, LANGUAGES, PAUSES } from "./session.ts";
import "./call.css";

function CallButton({ icon, label, size = 36, onClick, danger, on }: { icon: string; label: string; size?: number; onClick: (e: React.MouseEvent) => void; danger?: boolean; on?: boolean }) {
  return (
    <button type="button" className={`call-btn${danger ? " danger" : ""}${on ? " on" : ""}`} title={label} aria-label={label} style={{ width: size, height: size }} onClick={onClick}>
      <Icon name={icon} size={size * 0.36} weight="semibold" />
    </button>
  );
}

export function CallSettings() {
  const c = useCall();
  return (
    <div className="call-settings">
      <VoiceList />
      {[
        // The app's menu, like the rows below.
        ["Velocidade", <ChoiceMenu key="s" options={SPEEDS.map((v) => ({ id: v, title: speedName(v) }))} value={c.speed} onChange={(v) => setCallSetting("speed", v)} />],
        ["Esperar quando eu paro", <ChoiceMenu key="p" options={PAUSES.map((p) => ({ id: p.id, title: p.name }))} value={c.pauseLength} onChange={(v) => setCallSetting("pauseLength", v)} />],
        ["Idioma", <ChoiceMenu key="l" options={LANGUAGES.map((l) => ({ id: l.id, title: l.name }))} value={c.language} onChange={(v) => setCallSetting("language", v)} />],
      ].map(([title, ctl], i) => (
        <div key={i} className="row call-setting-row"><span className="t-small grow">{title}</span>{ctl}</div>
      ))}
    </div>
  );
}

/**
 * The voices, each one you can hear before choosing (Pessoa12's idea 1, Alex 22/10): a round play, its name
 * and a few words, the chosen one checked. A click on the row picks it; playing another stops the one before.
 */
function VoiceList() {
  const c = useCall();
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const loadingRef = useRef<string | null>(null);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const stop = () => { audio.current?.pause(); audio.current = null; setPlaying(null); };
  const toggle = async (id: string) => {
    setProblem(null);
    if (playing === id) { stop(); return; }
    stop(); setLoading(id); loadingRef.current = id;
    try {
      const s = useApp.getState();
      const conv = c.conversationId ? s.conversations[c.conversationId] : null;
      const bot = conv ? s.bots[conv.bot_ids[0]] : null;
      const bytes = await previewVoice(id, c.speed, voicePreviewText(myName(s), bot?.name));
      if (loadingRef.current !== id) return;
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/mpeg" }));
      const a = new Audio(url);
      audio.current = a;
      a.onended = () => { URL.revokeObjectURL(url); if (audio.current === a) { audio.current = null; setPlaying(null); } };
      setLoading(null); loadingRef.current = null; setPlaying(id);
      await a.play();
    } catch (e) {
      if (loadingRef.current !== id) return;
      setLoading(null); loadingRef.current = null;
      setProblem(errorText(e) || `A voz do ${HOST} não respondeu.`);
    }
  };
  return (
    <div className="col voice-list">
      <span className="t-small" style={{ paddingBottom: 2 }}>Voz</span>
      {VOICES.map((v) => {
        const on = playing === v.id;
        const about = voiceAbout(v.id);
        return (
          <div key={v.id} className="row voice-row" role="radio" aria-checked={c.voice === v.id} tabIndex={0}
            onClick={() => setCallSetting("voice", v.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setCallSetting("voice", v.id); } }}>
            <button type="button" className={`call-voice-play${on ? " on" : ""}`} aria-label={on ? `Parar a voz ${v.name}` : `Ouvir a voz ${v.name}`}
              onClick={(e) => { e.stopPropagation(); void toggle(v.id); }}>
              {loading === v.id ? <Spinner size={12} /> : <Icon name={on ? "pause.fill" : "play.fill"} size={11} weight="bold" />}
            </button>
            <div className="col grow" style={{ gap: 0 }}>
              <span className="row t-body" style={{ gap: 6 }}>{v.name}{on && <VoiceWave />}</span>
              {about && <span className="t-caption subtle one-line">{about}</span>}
            </div>
            {c.voice === v.id && <Icon name="checkmark" size={13} weight="semibold" color="var(--accent)" />}
          </div>
        );
      })}
      {problem && <span className="t-caption danger">{problem}</span>}
    </div>
  );
}

/** Nine bars in the accent colour, moving like a voice, beside the name while it plays (CSS). */
const VoiceWave = () => <span className="voice-wave" aria-hidden>{Array.from({ length: 9 }, (_, i) => <i key={i} style={{ animationDelay: `${-i * 0.11}s` }} />)}</span>;

function Waveform({ levels, color, height = 28, width = 160 }: { levels: number[]; color: string; height?: number; width?: number }) {
  const n = Math.floor(width / 4);
  const vals = levels.slice(-n);
  return (
    <svg width={width} height={height} aria-hidden>
      {vals.map((l, i) => { const h = Math.max(2, l * height); return <rect key={i} x={width - (vals.length - i) * 4} y={(height - h) / 2} width={2} height={h} rx={1} fill={color} opacity={0.35 + 0.65 * l} />; })}
    </svg>
  );
}

function Orb({ hue, level, speaking, side = 150 }: { hue: string; level: number; speaking: boolean; side?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lv = useRef(level); lv.current = level;
  const sp = useRef(speaking); sp.current = speaking;
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = side * dpr; cv.height = side * dpr;
    let t = 0, last = performance.now(), f = 0, drawn = false;
    const blobs = [[0.22, 0.35, 0, 0.62, 1], [0.28, -0.27, 2.1, 0.52, 0.75], [0.18, 0.46, 4.2, 0.46, 0.55], [0.3, -0.18, 1.1, 0.4, 0.9]];
    // Like the Mac's (CallOrb.swift): 30 frames a second, and with Reduzir movimento one still frame.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const draw = (now: number) => {
      if (!still) f = requestAnimationFrame(draw);
      if (drawn && now - last < 29) return; // every other frame at 60 Hz
      drawn = true;
      t += ((now - last) / 1000) * (sp.current ? 1.6 : 1); last = now;
      const r = side / 2, cx = r, cy = r, l = lv.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, side, side);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      ctx.globalAlpha = 0.16; ctx.fillStyle = hue; ctx.fillRect(0, 0, side, side);
      ctx.filter = `blur(${side * 0.09}px)`;
      blobs.forEach(([orbit, speed, phase, size, tint], i) => {
        const a = t * speed + phase, wobble = 1 + 0.12 * Math.sin(0.9 * t + i);
        const x = cx + Math.cos(a) * r * orbit * wobble, y = cy + Math.sin(1.3 * a) * r * orbit;
        ctx.globalAlpha = 0.35 + 0.45 * tint;
        ctx.beginPath(); ctx.arc(x, y, (side * size * (1 + l * 0.35)) / 2, 0, Math.PI * 2); ctx.fill();
      });
      ctx.filter = "none"; ctx.globalAlpha = 1;
      const hl = ctx.createRadialGradient(cx - 0.35 * r, cy - 0.45 * r, 0, cx - 0.35 * r, cy - 0.45 * r, 0.9 * r);
      hl.addColorStop(0, "rgba(255,255,255,0.28)"); hl.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = hl; ctx.fillRect(0, 0, side, side);
      const rim = ctx.createRadialGradient(cx, cy, 0.7 * r, cx, cy, r);
      rim.addColorStop(0, "rgba(0,0,0,0)"); rim.addColorStop(1, "rgba(0,0,0,0.25)");
      ctx.fillStyle = rim; ctx.fillRect(0, 0, side, side);
      ctx.restore();
    };
    f = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(f);
  }, [hue, side]);
  return <canvas ref={ref} style={{ width: side, height: side, transform: `scale(${1 + level * 0.06})`, transition: "transform var(--fast) ease-out" }} />;
}

function useTick() { const [, t] = useState(0); useEffect(() => { const i = setInterval(() => t((x) => x + 1), 1000); return () => clearInterval(i); }, []); }

export function CallBar({ conversationId }: { conversationId: string }) {
  const c = useCall();
  const bot = useApp((s) => { const conv = s.conversations[conversationId]; return conv ? s.bots[conv.bot_ids[0]] : null; });
  const [settings, setSettings] = useState<DOMRect | null>(null);
  if (c.conversationId !== conversationId || c.phase === "ended" || c.expanded || !bot) return null;
  const status = c.phase === "connecting" ? (c.preparing != null && c.preparing < 1 ? `Preparando a voz… ${Math.round(c.preparing * 100)}%` : "Ligando…")
    : c.phase === "thinking" ? `${bot.name} está pensando…` : c.phase === "failed" ? "Não deu certo. Abra a ligação" : null;
  return (
    <div className="call-bar">
      <button type="button" className="row grow" style={{ gap: 10, minWidth: 0 }} onClick={() => useCall.setState({ expanded: true })}>
        <span style={{ transform: `scale(${1 + c.level * 0.12})`, transition: "transform var(--fast)" }}><BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={34} blinks /></span>
        {status ? <span className="t-small muted one-line">{status}</span> : <Waveform levels={c.levels} color={c.phase === "speaking" ? HUES[hueIndex(bot.avatar_seed)] : "var(--text)"} />}
      </button>
      <CallButton icon="gearshape" label="Ajustes da ligação" onClick={(e) => setSettings((e.currentTarget as HTMLElement).getBoundingClientRect())} />
      <CallButton icon={c.muted ? "mic.slash" : "mic"} label={c.muted ? "Ligar o microfone" : "Silenciar"} on={c.muted} onClick={() => setMuted(!c.muted)} />
      <CallButton icon="xmark" label="Encerrar a ligação" danger onClick={endCall} />
      {settings && <Popover anchor={settings} onClose={() => setSettings(null)} align="end"><div className="menu-card" style={{ width: 300, padding: 8 }}><CallSettings /></div></Popover>}
    </div>
  );
}

export function CallScreen() {
  const c = useCall();
  const s = useApp();
  useTick();
  const end = useRef<HTMLDivElement>(null);
  useEscape(c.expanded && c.phase !== "ended" ? () => useCall.setState({ expanded: false }) : null);
  const [showSettings, setShowSettings] = useState(false);
  const conv = c.conversationId ? s.conversations[c.conversationId] : null;
  const bot = conv ? s.bots[conv.bot_ids[0]] : null;
  const lines = c.conversationId ? thread(s, c.conversationId).filter((m) => (m.payload?.voice_call === c.callId || m.payload?.from_call === c.callId) && !m.payload?.call_end && m.body) : [];
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines.length, c.heard, c.expanded]);
  if (!c.expanded || c.phase === "ended" || !bot) return null;
  const elapsed = mmss((Date.now() - c.startedAt) / 1000);
  const status = c.phase === "connecting" ? (c.preparing != null && c.preparing < 1 ? `Preparando a voz (só na primeira vez)… ${Math.round(c.preparing * 100)}%` : "Ligando…")
    : c.phase === "thinking" ? `${elapsed} · pensando…` : c.phase === "speaking" ? `${elapsed} · toque no ${bot.name} para interromper` : c.muted ? `${elapsed} · microfone desligado` : elapsed;
  return (
    <div className="call-screen">
      <div className="call-top drag"><span className="no-drag"><CallButton icon="chevron.up" label="Voltar para a conversa" size={40} onClick={() => useCall.setState({ expanded: false })} /></span></div>
      <div className="col" style={{ alignItems: "center", gap: 10 }}>
        <div className="orb-wrap">
          <Orb hue={HUES[hueIndex(bot.avatar_seed)]} level={c.level} speaking={c.phase === "speaking"} />
          <button type="button" className="orb-avatar" aria-label={c.phase === "speaking" ? `Interromper ${bot.name}` : bot.name} onClick={interrupt}>
            <BotAvatar seed={bot.avatar_seed} photo={bot.avatar_url} size={76} blinks />
          </button>
        </div>
        <div className="t-title semibold">{bot.name}</div>
        <div className="t-small muted" style={{ fontVariantNumeric: "tabular-nums" }}>{status}</div>
        {showSettings && <div className="card" style={{ maxWidth: 460, width: "100%", padding: 8, animation: "slide-down var(--slow) var(--spring)" }}><CallSettings /></div>}
      </div>
      <div className="call-transcript">
        {lines.map((m) => <div key={m.id} className={`call-line ${m.author_kind === "user" ? "me" : "bot"}`}>{m.author_kind === "user" ? m.body : plainText(withoutLinks(m.body))}</div>)}
        {c.heard && <div className="call-line me" style={{ opacity: 0.7 }}>{c.heard}</div>}
        {c.phase === "failed" && <div className="call-line danger">{c.failure}</div>}
        <div ref={end} />
      </div>
      <div className="row call-bottom">
        <CallButton icon={c.muted ? "mic.slash" : "mic"} label={c.muted ? "Ligar o microfone" : "Silenciar"} size={52} on={c.muted} onClick={() => setMuted(!c.muted)} />
        <CallButton icon="gearshape" label="Ajustes da ligação" size={52} on={showSettings} onClick={() => setShowSettings(!showSettings)} />
        <span className="grow" />
        <CallButton icon="phone.down.fill" label="Encerrar a ligação" size={52} danger onClick={endCall} />
      </div>
    </div>
  );
}
