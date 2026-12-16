// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The composer's microphone when it records voice messages (BotKitUI Chat.swift RecordButton, VoiceRecordingStrip):
// the same 28 px glyph as dictation's, and, while it records, where the text goes: a red dot, the time, and your
// voice as a wave. Cancelar and Enviar sit beside it (Composer.tsx); the last 15 seconds before the 5 minutes show
// the limit.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/Icon.tsx";
import { VOICE_MAX, nearLimit, spokenLength, voiceClock } from "../../lib/voice.ts";
import "./voice-recording.css";

export function RecordButton({ disabled, onClick }: { disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="dictate" title="Gravar mensagem de voz" aria-label="Gravar mensagem de voz" disabled={disabled} onClick={onClick}>
      <Icon name="mic" size={16} color="var(--text-muted)" />
    </button>
  );
}

export function VoiceRecordingStrip({ startedAt, recording, levels }: { startedAt: number; recording: boolean; levels: number[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const s = recording ? Math.max(0, (now - startedAt) / 1000) : 0;
  return (
    <div className="voice-rec">
      <span className="voice-rec-dot" aria-hidden />
      <span className="row" style={{ gap: 4 }} role="timer" aria-label={`Gravando mensagem de voz, ${spokenLength(s)}`}>
        <span className="t-small voice-rec-time">{voiceClock(s)}</span>
        {nearLimit(s) && <span className="t-caption voice-rec-limit">{`máx. ${voiceClock(VOICE_MAX)}`}</span>}
      </span>
      <LevelWave levels={levels} />
    </div>
  );
}

/** The voice lately, newest on the right (CallWaveform): a bar every 4 px, 22 tall. */
function LevelWave({ levels }: { levels: number[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const height = 22, n = Math.max(1, Math.floor(width / 4));
  const tail = levels.slice(-n);
  const vals = [...Array(Math.max(0, n - tail.length)).fill(0), ...tail];
  return (
    <div ref={box} className="voice-rec-wave" aria-hidden>
      {width > 0 && (
        <svg width={width} height={height}>
          {vals.map((l, i) => { const h = Math.max(2, l * height); return <rect key={i} x={i * 4} y={(height - h) / 2} width={2} height={h} rx={1} fill="var(--danger)" opacity={0.35 + 0.65 * l} />; })}
        </svg>
      )}
    </div>
  );
}
