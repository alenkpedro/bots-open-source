// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Suporte › "Sugerir uma ideia" and "Enviar feedback" (SuggestIdeaSheet.swift). An idea goes to roadmap_ideas,
// feedback to the feedback table; both show up in the admin panel. Feedback can carry the end of the agent's and
// the app's logs, with secrets already removed (text.ts scrubLog); you see exactly what goes before sending.
// It can also carry one picture (testers, 26/10: "não tem como anexar imagem"): picked, or pasted with Ctrl+V
// after Win+Shift+S. It goes as a JPEG, the one shape the feedback table takes (migration 43, like the iPhone's shake).
import { useEffect, useRef, useState } from "react";
import { suggestIdea, sendFeedback, appLogText } from "../../lib/store.ts";
import { native } from "../../lib/native.ts";
import { logTail } from "../../lib/text.ts";
import { Dialog, Button, Toggle } from "../../ui/kit.tsx";

/** The end of botd's log and the app's own diary, scrubbed. */
async function feedbackLog(): Promise<string> {
  const path = await native.botd.logPath().catch(() => null);
  const agent = path ? await native.files.readText(path).catch(() => null) : null;
  const parts = [agent ? logTail(agent, 60_000) : "", appLogText()].filter((x) => x.trim());
  return parts.join("\n\n— app —\n");
}

/** Any picture as a JPEG of at most 1920 px on its longer side, for feedback.screenshot_path. */
async function asJpeg(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw new Error("jpeg");
  return blob;
}

export function SuggestIdeaSheet({ kind, onClose }: { kind: "idea" | "feedback"; onClose: () => void }) {
  const idea = kind === "idea";
  const [text, setText] = useState("");
  const [attach, setAttach] = useState(true);
  const [logs, setLogs] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picture, setPicture] = useState<{ bytes: Uint8Array; url: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url); }, [picture]);
  const takePicture = async (file: Blob | null | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const jpeg = await asJpeg(file);
      setPicture({ bytes: new Uint8Array(await jpeg.arrayBuffer()), url: URL.createObjectURL(jpeg) });
    } catch { setError("Essa imagem não abriu. Tente outra."); }
  };
  const trimmed = text.trim();
  const ready = trimmed.length >= (idea ? 10 : 3);
  const send = async () => {
    if (!ready || sending) return;
    setSending(true); setError(null);
    const body = trimmed.slice(0, idea ? 2000 : 4000);
    try {
      if (idea) { if (!(await suggestIdea(body))) throw new Error(); }
      else await sendFeedback(body, attach ? logs ?? await feedbackLog() : null, picture?.bytes ?? null);
      setSent(true);
    } catch { setError("Não deu para enviar agora. Tente de novo."); }
    setSending(false);
  };
  return (
    <Dialog onClose={onClose} width={480}>
      <div className="col" style={{ gap: 16 }}>
        <div className="t-title">{idea ? "Sugerir uma ideia" : "Enviar feedback"}</div>
        {sent ? (
          <>
            <div className="t-body muted">{idea ? "Recebido. Obrigado! Toda ideia é lida antes de decidir o que entra no roadmap."
              : "Recebido. Obrigado! Se precisar de mais detalhes, a gente responde no seu e-mail."}</div>
            <div className="row" style={{ justifyContent: "flex-end" }}><Button variant="primary" onClick={onClose}>Fechar</Button></div>
          </>
        ) : (
          <>
            <div className="t-small muted">{idea ? "O que os Bots deviam fazer? Conte do seu jeito. A ideia vai para a lista que a gente lê antes de decidir o que entra no roadmap."
              : "Conte o que aconteceu ou o que podia ser melhor. A versão do app e do Windows vão junto."}</div>
            <textarea className="field" style={{ minHeight: 150 }} value={text} autoFocus aria-label={idea ? "Sua ideia" : "Seu feedback"}
              maxLength={idea ? 2000 : 4000} placeholder={idea ? "Ex.: os Bots podiam me avisar no WhatsApp quando uma rotina terminar" : "O que aconteceu, o que você esperava"}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => { if (idea) return; const item = [...e.clipboardData.items].find((i) => i.type.startsWith("image/")); if (item) { e.preventDefault(); void takePicture(item.getAsFile()); } }}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
            {!idea && (
              <div className="row" style={{ gap: 10, alignItems: "center" }}>
                <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { void takePicture(e.target.files?.[0]); e.target.value = ""; }} />
                {picture ? (
                  <>
                    <img src={picture.url} alt="Imagem anexada" style={{ width: 72, height: 48, objectFit: "cover", borderRadius: 6, border: "1px solid var(--border)" }} />
                    <span className="t-small muted grow">Uma imagem vai junto.</span>
                    <Button size="sm" variant="secondary" onClick={() => setPicture(null)}>Tirar</Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => picker.current?.click()}>Anexar uma imagem</Button>
                    <span className="t-caption subtle" style={{ fontWeight: 400 }}>Ou cole um print com Ctrl+V.</span>
                  </>
                )}
              </div>
            )}
            {!idea && (
              <div className="col" style={{ gap: 4 }}>
                <label className="row" style={{ gap: 8 }}>
                  <Toggle checked={attach} onChange={setAttach} label="Anexar os registros do agente e do app" />
                  <span className="t-body">Anexar os registros do agente e do app</span>
                </label>
                <div className="row" style={{ gap: 8 }}>
                  <span className="t-caption subtle" style={{ fontWeight: 400 }}>O final do registro, sem senhas, chaves nem tokens.</span>
                  <button type="button" className="t-caption" style={{ color: "var(--link)" }}
                    onClick={async () => { if (logs == null) setLogs(await feedbackLog()); setShowLogs(!showLogs); }}>{showLogs ? "Esconder" : "Ver o que vai"}</button>
                </div>
                {showLogs && (
                  <pre className="mono selectable" style={{ height: 160, overflow: "auto", margin: 0, padding: 8, fontSize: 11, background: "var(--surface)", borderRadius: 6, whiteSpace: "pre-wrap" }}>
                    {logs || "O registro está vazio."}
                  </pre>
                )}
              </div>
            )}
            {error && <div className="t-small danger">{error}</div>}
            <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
              <Button variant="secondary" onClick={onClose}>Cancelar</Button>
              <Button variant="primary" disabled={!ready || sending} onClick={() => void send()}>{sending ? "Enviando…" : idea ? "Enviar ideia" : "Enviar feedback"}</Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
