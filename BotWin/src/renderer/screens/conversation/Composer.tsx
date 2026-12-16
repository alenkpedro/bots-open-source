// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The message field (BotKitUI Chat.swift Composer, MacTextEditor.swift, ListTyping.swift, SecretLooks.swift;
// spec/screens.md §4 "Composer"): it grows with the text up to 8 lines, then scrolls; Enter sends, Shift or
// Alt + Enter breaks the line (continuing a list: "- " becomes "• "), Tab completes (@names, /skills), ↑ on the
// first line and ↓ on the last go through what you sent here, and Ctrl+Enter belongs to "Mandar quando terminar".
// An "@Name" is marked in its Bot's colour while you write; a key pasted in gets a warning before it goes.
// The microphone records a voice message where the screen takes one (`onVoice`: the chats), with Cancelar and Enviar
// out while it records (Esc and Enter); elsewhere (a topic's replies) it dictates into the field, as on the Mac.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApp, MAX_ATTACHMENT_BYTES, type PendingAttachment } from "../../lib/store.ts";
import { native } from "../../lib/native.ts";
import { IconButton, Popover, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { useDictation } from "../call/dictation.ts";
import { ReplyQuoteView } from "./Message.tsx";
import { splitMentions } from "../../lib/markdown.ts";
import { applyListEdit, listNewline, listSpace, looksLikeKey, KEY_WARNING, type ListEdit } from "../../lib/conversationExtra.ts";
import { bytes as sizeText } from "../../lib/text.ts";
import { Glyph } from "./Glyph.tsx";
import { useVoiceRecorder } from "../../lib/voiceRecorder.ts";
import type { VoiceRecording } from "../../lib/voice.ts";
import { RecordButton, VoiceRecordingStrip } from "./VoiceRecording.tsx";

export type ReplyQuote = { author: string; text: string };

const IMAGE = /\.(png|jpe?g|gif|heic|webp|tiff?|bmp)$/i;
/** The composer keeps its own 19 px line (the chat's 22 px lines would sit it low in the box). */
const LINE = 19, MAX_LINES = 8;

function AttachmentChip({ a, onRemove }: { a: PendingAttachment; onRemove: () => void }) {
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    if (!IMAGE.test(a.name)) return;
    let url = "";
    void native.files.read(a.path).then((d) => { if (d) { url = URL.createObjectURL(new Blob([d as BlobPart])); setThumb(url); } });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [a.path]);
  return (
    <span className="att-chip">
      {thumb ? <img src={thumb} alt="" /> : <span className="att-doc"><Icon name="doc" size={14} color="var(--text-muted)" /></span>}
      <span className="col" style={{ minWidth: 0 }}>
        <span className="t-small att-name" title={a.name}>{a.name}</span>
        {a.size != null && <span className="t-caption muted" style={{ fontWeight: 400 }}>{sizeText(a.size)}</span>}
      </span>
      <button type="button" aria-label={`Remover ${a.name}`} onClick={onRemove}><Icon name="xmark.circle.fill" size={14} color="var(--text-subtle)" /></button>
    </span>
  );
}

/** Whether the caret is on the text's first (or last) line as drawn, wrapped lines included. */
function caretOnEdgeLine(el: HTMLTextAreaElement, first: boolean): boolean {
  if (el.selectionStart !== el.selectionEnd) return false;
  const at = el.selectionStart;
  const cs = getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingLeft", "paddingRight", "boxSizing", "wordBreak", "overflowWrap"] as const) mirror.style[k] = cs[k];
  Object.assign(mirror.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", width: `${el.clientWidth}px`, top: "0", left: "-9999px" });
  document.body.appendChild(mirror);
  const height = (text: string) => { mirror.textContent = text + "​"; return mirror.scrollHeight; };
  const line = parseFloat(cs.lineHeight) || LINE;
  const before = height(el.value.slice(0, at)), all = height(el.value);
  mirror.remove();
  return first ? before <= line + 1 : before >= all - 1;
}

/** Pictures pasted or dropped without a file behind them (a screenshot) are saved as PNG to attach. */
export async function savePicture(file: File, named?: string): Promise<string | null> {
  const stamp = new Date().toLocaleString("sv-SE").replace(/:/g, ".");
  const ext = file.type === "image/jpeg" ? ".jpg" : file.type === "image/gif" ? ".gif" : ".png";
  const base = (named?.trim() || `Imagem colada ${stamp}`).replace(/[\\/:*?"<>|]/g, "-");
  const p = await native.files.tempPath(/\.\w{3,4}$/.test(base) ? base : base + ext);
  const ok = await native.files.writeBytes(p, new Uint8Array(await file.arrayBuffer()));
  return ok ? p : null;
}

/** "@Name"s marked while you write: the text drawn under a field whose own letters are clear (a textarea can't colour words). */
function MentionBackdrop({ text, mentions, scroll }: { text: string; mentions: Array<{ id: string; name: string; color: string }>; scroll: number }) {
  const parts = splitMentions(text, mentions);
  return (
    <div className="composer-backdrop" aria-hidden style={{ transform: `translateY(${-scroll}px)` }}>
      {parts.map((p, i) => (p.id ? <span key={i} className="composer-mention" style={{ color: mentions.find((m) => m.id === p.id)?.color }}>{p.s}</span> : <span key={i}>{p.s}</span>))}
      {"\u200b"}
    </div>
  );
}

export function Composer({ value, onChange, onSend, placeholder, disabled, attachments, setAttachments, reply, onCancelReply, allowAttach = true, teach, stopAction, call, hint, onTab, onHistory, onLater, mentions, pickMessage, onVoice }: {
  value: string; onChange: (v: string) => void; onSend: () => void; placeholder: string; disabled?: boolean;
  attachments: PendingAttachment[]; setAttachments: (a: PendingAttachment[]) => void;
  reply?: ReplyQuote | null; onCancelReply?: () => void; allowAttach?: boolean; teach?: () => void;
  stopAction?: (() => void) | null; call?: (() => void) | null; hint?: string;
  /** Tab: completes what's being typed; false when there's nothing to complete. */
  onTab?: () => boolean;
  /** ↑ (-1) / ↓ (+1) at the first / last line: your earlier messages here; false when there's nothing there. */
  onHistory?: (step: -1 | 1) => boolean;
  /** Ctrl+Enter: "Mandar quando terminar"; true when it took the text. */
  onLater?: () => boolean;
  /** Who an "@Name" can call here, with their colour (marked while you write). */
  mentions?: Array<{ id: string; name: string; color: string }>;
  /** The file picker's message ("Escolha arquivos para mandar ao Kirk"). */
  pickMessage?: string;
  /** Sends a recorded voice message (its words written down on this PC go as the text). Without it the mic dictates. */
  onVoice?: (rec: VoiceRecording) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [plus, setPlus] = useState<DOMRect | null>(null);
  const dictation = useDictation((text) => onChange(value ? `${value.replace(/\s+$/, "")} ${text}` : text));
  const [scroll, setScroll] = useState(0);
  const recorder = useVoiceRecorder();
  /** Recording with Cancelar and Enviar out, in place of the field. */
  const recordingOpen = !!onVoice && recorder.active;
  const sendWrap = useRef<HTMLSpanElement>(null);
  /** A tap on the mic: records; the 5 minutes running out sends what's there. */
  const startRecording = () => { if (onVoice) void recorder.start((rec) => onVoice(rec)); };
  const sendRecording = async () => { const rec = await recorder.finish(); if (rec) onVoice?.(rec); };
  // Recording: Enviar has the keyboard (Enter sends it), Esc throws it away.
  useEffect(() => { if (recorder.state.kind === "recording") sendWrap.current?.querySelector("button")?.focus(); }, [recorder.state.kind]);
  useEscape(recordingOpen ? recorder.cancel : null);
  // Sent or thrown away: the field is back, with the keyboard.
  const wasRecording = useRef(false);
  useEffect(() => { if (wasRecording.current && !recordingOpen) ref.current?.focus(); wasRecording.current = recordingOpen; }, [recordingOpen]);
  const marked = !!mentions?.length && value.includes("@") && splitMentions(value, mentions).some((p) => p.id);
  /** A list edit, as typing (Ctrl+Z still undoes it). */
  const applyEdit = (el: HTMLTextAreaElement, e: ListEdit) => {
    el.setSelectionRange(e.start, e.end);
    // execCommand keeps the field's own undo; when it isn't there, the text is set directly.
    if (!document.execCommand("insertText", false, e.text)) {
      const next = applyListEdit(value, e);
      lastTyped.current = next.text; onChange(next.text);
      requestAnimationFrame(() => el.setSelectionRange(next.caret, next.caret));
    }
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(LINE, Math.min(el.scrollHeight, LINE * MAX_LINES))}px`;
  }, [value]);
  useEffect(() => { if (!disabled) ref.current?.focus(); }, [disabled]);
  // A text put in from outside (a recalled message, a widget's reply) puts the caret at its end, in sight.
  const lastTyped = useRef(value);
  useEffect(() => {
    const el = ref.current;
    if (!el || value === lastTyped.current) return;
    lastTyped.current = value;
    el.setSelectionRange(value.length, value.length);
    el.scrollTop = el.scrollHeight;
  }, [value]);

  const pick = async () => {
    const paths = await native.files.pickFiles({ multiple: true, message: pickMessage ?? placeholder.replace(/^Mensagem para/, "Escolha arquivos para mandar ao"), buttonLabel: "Anexar" });
    await addPaths(paths);
  };
  const addPaths = async (paths: string[]) => {
    const add: PendingAttachment[] = [];
    for (const p of paths) {
      if (attachments.some((a) => a.path === p)) continue;
      const st = await native.files.stat(p);
      const name = p.split(/[\\/]/).pop() ?? p;
      // Any size: a big file (or one on another drive) is used where it is, not copied.
      if (!st?.isFile) continue;
      add.push({ path: p, name, size: st.size });
    }
    if (add.length) setAttachments([...attachments, ...add]);
  };

  const canSend = !disabled && (value.trim() || attachments.length);
  // Enviar while dictating: the last words arrive a moment after the mic closes, so they go too.
  const send = () => {
    if (!dictation.listening) { onSend(); return; }
    dictation.toggle();
    setTimeout(onSend, 450);
  };
  return (
    <div className={`composer${disabled ? " disabled" : ""}`}
      onPaste={(e) => {
        // Ctrl+V with files copied in Explorer, or a picture with no text alongside it (a screenshot), attaches them.
        const files = [...e.clipboardData.files];
        if (!files.length || (e.clipboardData.getData("text/plain") && !files.some((f) => window.bots.pathForFile(f)))) return;
        e.preventDefault();
        void (async () => {
          const paths: string[] = [];
          for (const f of files) { const p = window.bots.pathForFile(f) || (f.type.startsWith("image/") ? await savePicture(f) : null); if (p) paths.push(p); }
          await addPaths(paths);
        })();
      }}>
      {dictation.error && <div className="row t-small muted" style={{ gap: 6 }}><Icon name="mic.slash" size={13} />{dictation.error}<button className="auth-link" onClick={dictation.clearError}>Ok</button></div>}
      {dictation.listening && <div className="t-small muted">Ouvindo… fale à vontade. Para parar, toque no botão vermelho.</div>}
      {(recorder.state.kind === "denied" || recorder.state.kind === "failed") && <div className="row t-small muted" style={{ gap: 6 }}><Icon name="mic.slash" size={13} />{recorder.state.why}<button className="auth-link" onClick={recorder.dismiss}>Ok</button></div>}
      {hint && <div className="t-small muted">{hint}</div>}
      {/* A key pasted in the chat would stay in the conversation: the Bot asks for it on a safe card instead. */}
      {looksLikeKey(value) && <div className="row t-small" style={{ gap: 6, color: "var(--warning)", alignItems: "flex-start" }}><Glyph name="key.fill" size={13} style={{ marginTop: 2 }} />{KEY_WARNING}</div>}
      {reply && (
        <div className="row composer-reply">
          <span className="grow" style={{ minWidth: 0 }}><ReplyQuoteView author={`Respondendo a ${reply.author}`} text={reply.text} /></span>
          <button type="button" className="reply-x" aria-label="Cancelar a resposta" onClick={onCancelReply}><Icon name="xmark" size={11} weight="semibold" /></button>
        </div>
      )}
      {attachments.length > 0 && (
        <div className="row att-row">{attachments.map((a, i) => <AttachmentChip key={a.path + i} a={a} onRemove={() => setAttachments(attachments.filter((_, j) => j !== i))} />)}</div>
      )}
      <div className="row composer-line">
        {allowAttach && <IconButton icon="plus" label={teach ? "Mais opções" : "Anexar"} disabled={disabled} onClick={(e) => teach ? setPlus((e.currentTarget as HTMLElement).getBoundingClientRect()) : void pick()} />}
        {recordingOpen ? <VoiceRecordingStrip startedAt={recorder.startedAt} recording={recorder.state.kind === "recording"} levels={recorder.levels} /> : (
        <div className={`composer-field${marked ? " marked" : ""}`}>
        {marked && <MentionBackdrop text={value} mentions={mentions!} scroll={scroll} />}
        <textarea ref={ref} rows={1} className="composer-input" value={value} onScroll={(e) => setScroll(e.currentTarget.scrollTop)} placeholder={placeholder} aria-label={placeholder} disabled={disabled} spellCheck
          onChange={(e) => { lastTyped.current = e.target.value; onChange(e.target.value); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            const el = e.currentTarget;
            const caret = el.selectionStart === el.selectionEnd ? el.selectionStart : -1;
            // "- " at the start of a line becomes "• ".
            if (e.key === " " && caret >= 0) { const le = listSpace(value, caret); if (le) { e.preventDefault(); applyEdit(el, le); return; } }
            if (e.key === "Enter") {
              if (e.shiftKey || e.altKey) {
                // In a list, the next item ("• ", "2. "), or the list's end on an empty one.
                const le = caret >= 0 ? listNewline(value, caret) : null;
                if (le) { e.preventDefault(); applyEdit(el, le); }
                return;
              }
              // Ctrl+Enter belongs to "Mandar quando terminar", never to sending now.
              // Not taken (nothing typed, no Bot working): it goes on to the approval card, if one waits.
              if (e.ctrlKey || e.metaKey) { if (onLater?.()) e.preventDefault(); return; }
              e.preventDefault();
              if (canSend) send();
              return;
            }
            if (e.key === "Tab" && !e.shiftKey && onTab?.()) { e.preventDefault(); return; }
            if (onHistory && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
              if (e.key === "ArrowUp" && caretOnEdgeLine(e.currentTarget, true) && onHistory(-1)) { e.preventDefault(); return; }
              if (e.key === "ArrowDown" && caretOnEdgeLine(e.currentTarget, false) && onHistory(1)) { e.preventDefault(); return; }
            }
          }} />
        </div>
        )}
        {recordingOpen ? (
          <>
            {/* Recording: throw it away, or send it (Esc and Enter). */}
            <IconButton icon="trash" label="Cancelar" onClick={recorder.cancel} />
            <span ref={sendWrap} style={{ display: "contents" }}>
              <IconButton icon="arrow.up" label="Enviar" filled iconSize={13} disabled={recorder.state.kind !== "recording"} onClick={() => void sendRecording()} />
            </span>
          </>
        ) : <>
        {onVoice ? <RecordButton disabled={disabled} onClick={startRecording} /> : dictation.supported && (
          <button type="button" className={`dictate${dictation.listening ? " on" : ""}`} title={dictation.listening ? "Parar de ditar" : "Ditar"} disabled={disabled}
            onClick={() => dictation.toggle()} style={{ ["--level" as string]: String(dictation.level) }}>
            {dictation.listening ? <><span className="dictate-halo" /><Icon name="stop.fill" size={11} weight="semibold" color="var(--on-danger)" /></> : <Icon name="mic" size={16} color="var(--text-muted)" />}
          </button>
        )}
        {canSend ? <IconButton icon="arrow.up" label="Enviar" filled iconSize={13} onClick={send} />
          : stopAction ? <IconButton icon="stop.fill" label="Parar o Bot" filled iconSize={11} onClick={stopAction} />
          : call ? <IconButton icon="waveform" label="Ligar" filled iconSize={14} onClick={call} disabled={disabled} />
          : <IconButton icon="arrow.up" label="Enviar" filled iconSize={13} disabled />}
        </>}
      </div>
      {plus && (
        <Popover anchor={plus} onClose={() => setPlus(null)} placement="above">
          <div className="menu-card" style={{ minWidth: 240, padding: 4 }}>
            <button type="button" className="menu-row" style={{ height: 34 }} onClick={() => { setPlus(null); void pick(); }}><span className="menu-icon"><Icon name="paperclip" size={15} color="var(--text-muted)" /></span>Anexar arquivos</button>
            <button type="button" className="menu-row" style={{ height: 34 }} onClick={() => { setPlus(null); teach?.(); }}><span className="menu-icon"><Icon name="record.circle" size={15} color="var(--danger)" /></span>Ensinar uma tarefa</button>
          </div>
        </Popover>
      )}
    </div>
  );
}

export { type PendingAttachment };
