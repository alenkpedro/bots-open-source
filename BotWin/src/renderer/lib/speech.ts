// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// "Ler em voz alta": the system's speech synthesis in Portuguese (AVSpeechSynthesizer on the Mac;
// Windows' own voices here), without links and Markdown. Toggles.
import { useApp } from "./store.ts";
import type { MessageRow } from "./models.ts";
import { plainText, withoutLinks } from "./text.ts";

export const isSpeaking = (id: string) => useApp.getState().speakingMessageId === id;

function voice() {
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang === "pt-BR" && /natural|online/i.test(v.name)) ?? voices.find((v) => v.lang === "pt-BR") ?? voices.find((v) => v.lang.startsWith("pt"));
}

export function speak(m: MessageRow) {
  speechSynthesis.cancel();
  if (isSpeaking(m.id)) { useApp.setState({ speakingMessageId: null }); return; }
  const u = new SpeechSynthesisUtterance(plainText(withoutLinks(m.body)));
  u.lang = "pt-BR";
  const v = voice();
  if (v) u.voice = v;
  u.rate = 1.02;
  u.onend = u.onerror = () => { if (isSpeaking(m.id)) useApp.setState({ speakingMessageId: null }); };
  useApp.setState({ speakingMessageId: m.id });
  speechSynthesis.speak(u);
}
