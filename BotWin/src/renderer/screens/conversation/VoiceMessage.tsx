// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A voice message sent from the Mac or the iPhone (BotKitUI VoiceMessage.swift): play / pause, the wave filling as it
// plays (a click or a drag on it goes to that moment), the time, the speed (1× → 1,5× → 2×), and its words in one line
// under it, whole with a click. Recorded here by the composer's mic (lib/voiceRecorder.ts, Composer.tsx) as a WAV.
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { MessageRow } from "../../lib/models.ts";
import { useApp } from "../../lib/store.ts";
import { attachments as attachmentsOf } from "../../lib/derive.ts";
import { mmss } from "../../lib/text.ts";
import { nextSpeed, resample, speedLabel, type VoiceNote } from "../../lib/voice.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Spinner } from "../../ui/kit.tsx";
import { useFileURL } from "./Cards.tsx";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
/** Only one plays at a time. */
let playingNow: HTMLAudioElement | null = null;
const BARS = 56;

export function VoiceMessageCard({ m, note, mine }: { m: MessageRow; note: VoiceNote; mine: boolean }) {
  const f = useApp(useShallow((s) => attachmentsOf(s, m).find((x) => x.mime.startsWith("audio/") || /\.(m4a|mp3|aac|wav|caf)$/i.test(x.name)) ?? null));
  const url = useFileURL(f);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(note.duration);
  const [rate, setRate] = useState(1);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const bars = resample(note.peaks, BARS);
  useEffect(() => () => { audio.current?.pause(); if (playingNow === audio.current) playingNow = null; }, []);

  const player = () => {
    if (!url) return null;
    if (!audio.current) {
      const a = new Audio(url);
      a.onloadedmetadata = () => { if (isFinite(a.duration)) setDuration(a.duration); };
      a.ontimeupdate = () => setNow(a.currentTime);
      a.onended = () => { setPlaying(false); setNow(0); };
      a.onpause = () => setPlaying(false);
      a.onplay = () => setPlaying(true);
      a.onerror = () => setError(true);
      audio.current = a;
    }
    return audio.current;
  };
  const play = (a: HTMLAudioElement) => {
    if (playingNow && playingNow !== a) playingNow.pause();
    playingNow = a;
    a.playbackRate = rate;
    void a.play().catch(() => setError(true));
  };
  const toggle = () => { const a = player(); if (!a) return; if (playing) a.pause(); else play(a); };
  const seek = (share: number) => {
    const a = player(); if (!a) return;
    const go = () => { a.currentTime = share * (a.duration || duration); setNow(a.currentTime); if (a.paused) play(a); };
    if (a.readyState >= 1) go(); else a.addEventListener("loadedmetadata", go, { once: true });
  };
  const share = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
  };
  const shown = scrub != null ? scrub * duration : now;
  const progress = duration > 0 ? Math.min(1, shown / duration) : 0;
  const touched = playing || shown > 0.05 || scrub != null;
  const cycle = () => { const r = nextSpeed(rate); setRate(r); if (audio.current) audio.current.playbackRate = r; };

  return (
    <div className={`voice-msg ${mine ? "mine" : ""}`}>
      <div className="row voice-msg-row">
        <button type="button" className="voice-msg-play" onClick={toggle} disabled={!url}
          aria-label={`Mensagem de voz, ${mmss(duration)}. ${playing ? "Pausar" : "Tocar"}`}>
          {url === undefined ? <Spinner size={14} /> : <Icon name={playing ? "pause.fill" : "play.fill"} size={14} weight="bold" />}
        </button>
        <div className="col grow" style={{ gap: 3, minWidth: 0 }}>
          <div className="voice-msg-wave" role="slider" aria-label="Posição do áudio" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(shown)}
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === "ArrowRight") seek(Math.min(1, (shown + 5) / Math.max(1, duration))); if (e.key === "ArrowLeft") seek(Math.max(0, (shown - 5) / Math.max(1, duration))); }}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setScrub(share(e)); }}
            onPointerMove={(e) => { if (scrub != null) setScrub(share(e)); }}
            onPointerUp={(e) => { seek(share(e)); setScrub(null); }}>
            {bars.map((h, i) => <span key={i} className={(i + 0.5) / BARS <= progress ? "heard" : ""} style={{ height: `${Math.max(12, h * 100)}%` }} />)}
            {touched && <i className="voice-msg-dot" style={{ left: `${progress * 100}%` }} />}
          </div>
          <div className="row t-caption voice-msg-time">
            <span>{error ? "Não deu para tocar" : touched ? `${mmss(shown)} / ${mmss(duration)}` : mmss(duration)}</span>
            <span className="grow" />
            <span>{clock(m.created_at)}</span>
          </div>
        </div>
        <button type="button" className="voice-msg-speed" onClick={cycle} aria-label={`Velocidade ${speedLabel(rate)}`}>{speedLabel(rate)}</button>
      </div>
      {!note.transcribed
        ? <div className="t-small voice-msg-words">Sem texto: não deu para transcrever este áudio.</div>
        : m.body && <button type="button" className={`t-small voice-msg-words ${open ? "open selectable" : ""}`} onClick={() => setOpen(!open)}
            aria-label={`Transcrição: ${m.body}`}>{m.body}</button>}
    </div>
  );
}
