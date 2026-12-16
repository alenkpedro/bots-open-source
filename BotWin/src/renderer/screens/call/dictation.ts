// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Dictation in the composer (BotKitUI Dictation.swift): tap to talk, the words go into the field;
// it stops by itself after 4 s of quiet or when you tap the red button.
import { useEffect, useRef, useState } from "react";
import { listen, prepareSpeech, type Recognition } from "../../lib/stt.ts";
import { pref } from "../../lib/prefs.ts";

export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const latest = useRef("");
  const quiet = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cb = useRef(onText);
  cb.current = onText;

  const stop = () => {
    if (quiet.current) clearTimeout(quiet.current);
    rec.current?.stop(); rec.current = null;
    setListening(false); setLevel(0);
    const text = latest.current.trim();
    latest.current = "";
    if (text) cb.current(text);
  };
  useEffect(() => () => { rec.current?.stop(); }, []);

  const start = async () => {
    setError(null);
    setListening(true);
    try {
      await prepareSpeech();
      const armQuiet = () => { if (quiet.current) clearTimeout(quiet.current); quiet.current = setTimeout(stop, 4000); };
      rec.current = await listen({ language: pref("callLanguage"), onText: (t) => { latest.current = t; armQuiet(); }, onLevel: setLevel });
      armQuiet();
      if (quiet.current) clearTimeout(quiet.current);
      quiet.current = setTimeout(stop, 8000); // nothing said at all
    } catch (e) {
      setListening(false);
      setError(e instanceof Error ? e.message : "Não deu para usar o microfone.");
    }
  };

  return { supported: true, listening, level, error, clearError: () => setError(null), toggle: () => (listening ? stop() : void start()) };
}
