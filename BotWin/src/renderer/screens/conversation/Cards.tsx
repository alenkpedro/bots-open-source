// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Message cards: files, images, videos, questions, approvals, drafts, charts, widgets, voice memos,
// connector suggestions, the computer card, handoffs and routine triggers (Chat.swift, ChatImage.swift,
// ConnectorCardView.swift, GenUI.swift; spec/screens.md §4, screens-2 §14). Sign-in cards: LoginCards.tsx.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  useApp, send, sendAnswer, answer, dismiss, decide, decideDraft, sendDraft, copyDraft, openThread, perform, alwaysRuleFor, alwaysAllow, allowInTopic, answerLogin, routineOffer, setRoutineTrusted,
} from "../../lib/store.ts";
import type { ApprovalRow, FileRow, MessageRow, QuestionRow } from "../../lib/models.ts";
import { topicOffer } from "../../lib/topics.ts";
import { draftOpens, pausedBy, snake } from "../../lib/models.ts";
import { approval as approvalOf, question as questionOf, preview as previewOf, file as fileOf, pausedRule, ownerDecides as derivedOwnerDecides, cardAnswers } from "../../lib/derive.ts";
import { isDangerous } from "../../lib/rules.ts";
import { personLabel } from "../../lib/groups.ts";
import { bytes, mmss } from "../../lib/text.ts";
import { pdfThumb, type PdfThumb } from "../../lib/pdf.ts";
import { native, FILE_MANAGER, HOST } from "../../lib/native.ts";
import { Button, CardButton, Confirm, Dialog, IconButton, OverlaySheet, Spinner } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { AppLogo } from "../../ui/AppLogo.tsx";
import { Markdown } from "../../ui/Markdown.tsx";
import { HUES, HUE_INK_DARK, HUE_INK_LIGHT, hueIndex } from "../../ui/Mascot.tsx";
import { menuHandler } from "../../ui/AppMenu.tsx";
import { commandIsLong, commandLines, optionLetter, pickedAnswer, pickedCount, refusedFoot } from "../../lib/conversationExtra.ts";
import { Glyph } from "./Glyph.tsx";
import { OwnerDecidesLine, RefusalReason, RefusedLine } from "./Lines.tsx";
import { CompareAnswers, CompareVideoPlayer, compareVideo } from "../pages/CompareVideo.tsx";
import { PreviewGallery, viewFile } from "./Media.tsx";
import { CATALOG, CATALOG_DOMAINS } from "../connectors/catalog.ts";
import type { MenuItem } from "../../lib/store.ts";

/** A result across a card's foot ("Aprovado", "Enviado"…), on a tint of its colour. */
function Outcome({ icon, text, color, height = 40 }: { icon: string; text: string; color: string; height?: number }) {
  return (
    <div className="card-outcome t-small semibold" style={{ color, minHeight: height, background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
      <Icon name={icon} size={13} weight="semibold" />{text}
    </div>
  );
}

// ── local file bytes (or the Storage mirror) ───────────────────────────────

const blobCache = new Map<string, string>();
/** A file's bytes: from this PC when it's here, else from the server's copy (null: neither). */
export async function fileBytes(f: FileRow): Promise<Uint8Array | null> {
  let data = f.local_path ? await native.files.read(f.local_path).catch(() => null) : null;
  if (!data && f.storage_path) data = await useApp.getState().db?.download(f.storage_path).catch(() => null) ?? null;
  return data;
}

export function useFileURL(f: FileRow | null) {
  const [url, setUrl] = useState<string | null | undefined>(f ? blobCache.get(f.id) : null);
  useEffect(() => {
    if (!f || blobCache.has(f.id)) { setUrl(f ? blobCache.get(f.id) : null); return; }
    let alive = true;
    (async () => {
      const data = await fileBytes(f);
      if (!data) { if (alive) setUrl(null); return; }
      const u = URL.createObjectURL(new Blob([data as BlobPart], { type: f.mime }));
      blobCache.set(f.id, u);
      if (alive) setUrl(u);
    })();
    return () => { alive = false; };
  }, [f?.id]);
  return url;
}

/** Every version of a file a Bot shared in a chat (the same name, revised), oldest first. */
export function versionsOf(f: FileRow, files = useApp.getState().files): FileRow[] {
  if (f.origin !== "bot_output" || !f.conversation_id) return [f];
  return Object.values(files).filter((x) => x.origin === "bot_output" && x.conversation_id === f.conversation_id && x.name === f.name)
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}
/** Which version a file is (1 for the first or only one). */
export const versionOf = (f: FileRow, files?: Record<string, FileRow>) => Math.max(0, versionsOf(f, files).findIndex((x) => x.id === f.id)) + 1;

/** The file's menu: Ver (in the window), Abrir no app padrão, its versions, Abrir com…, Explorer, the path. */
export function fileMenu(f: FileRow): MenuItem[] {
  const p = f.local_path ?? "";
  const versions = versionsOf(f);
  const when = (d: string) => new Date(d).toLocaleString("pt-BR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return [
    { kind: "item", icon: "eye", title: "Ver", action: () => viewFile(f) },
    { kind: "item", icon: "arrow.up.forward.app", title: "Abrir no app padrão", action: () => void openOutside(f) },
    ...(versions.length < 2 ? [] : [{ kind: "submenu" as const, icon: "clock.arrow.circlepath", title: "Versões",
      items: versions.map((v, i): MenuItem => ({ kind: "item", icon: v.id === f.id ? "checkmark" : "doc", title: `Versão ${i + 1} · ${when(v.created_at)}`, action: () => viewFile(v) })) }]),
    { kind: "item", icon: "square.on.square", title: "Abrir com…", action: () => void native.files.openWith(p) },
    { kind: "item", icon: "folder", title: `Mostrar no ${FILE_MANAGER}`, action: () => void native.files.reveal(p) },
    { kind: "divider" },
    { kind: "item", icon: "doc.on.doc", title: "Copiar caminho", action: () => void native.files.clipboardWrite(p) },
  ];
}

/** In the app Windows uses for it (the file menu's "Abrir no app padrão"); the server's copy when it isn't on this PC. */
export async function openOutside(f: FileRow) {
  await perform(async () => {
    if (f.local_path && (await native.files.exists(f.local_path))) { await native.files.open(f.local_path); return; }
    if (f.storage_path) {
      const data = await useApp.getState().db!.download(f.storage_path);
      if (!data) throw new Error("Este arquivo está protegido e este aparelho não tem a chave.");
      const p = await native.files.tempPath(f.name);
      await native.files.writeBytes(p, data);
      await native.files.open(p);
      return;
    }
    throw new Error("Esse arquivo não está mais no disco.");
  });
}
/** A click on a file: it opens inside the window (FileViewer), with the chat's other files beside it. */
export const openFile = (f: FileRow) => viewFile(f);

export function FileCard({ f, onOpen }: { f: FileRow; onOpen?: () => void }) {
  const [exists, setExists] = useState(true);
  const version = useApp((s) => versionOf(f, s.files));
  useEffect(() => { if (f.local_path) void native.files.exists(f.local_path).then((e) => setExists(e || !!f.storage_path)); }, [f.local_path]);
  const dot = f.name.lastIndexOf(".");
  const stem = dot > 0 ? f.name.slice(0, dot) : f.name;
  const ext = dot > 0 ? f.name.slice(dot + 1).toUpperCase() : "";
  return (
    <button type="button" className="file-card" disabled={!exists} onClick={() => (onOpen ? onOpen() : openFile(f))} onContextMenu={menuHandler(() => fileMenu(f))} aria-label={`Abrir ${f.name}`}>
      <span className="file-icon"><Icon name={exists ? "doc.text" : "doc.badge.ellipsis"} size={16} color="var(--text-muted)" /></span>
      <span className="col grow" style={{ textAlign: "left", gap: 1 }}>
        <span className="t-body medium one-line">{stem}</span>
        <span className={`t-small one-line ${exists ? "muted" : "danger"}`}>
          {(version > 1 ? `Versão ${version} · ` : "") + (exists ? `${ext || "Arquivo"} · ${bytes(f.size_bytes)}` : "Não está mais no disco")}
        </span>
      </span>
      <Icon name="arrow.up.forward.square" size={15} color="var(--text-subtle)" className="file-open" />
    </button>
  );
}

/** Its own size inside 380 × 320 (a tall screenshot is narrow), so the corners hug the picture. */
const IMAGE_BOX = { w: 380, h: 320 };
function fitted(w: number, h: number) {
  if (!w || !h) return { width: IMAGE_BOX.w, height: IMAGE_BOX.h };
  const k = Math.min(IMAGE_BOX.w / w, IMAGE_BOX.h / h, 1);
  return { width: Math.max(60, w * k), height: Math.max(60, h * k) };
}
const imageSizes = new Map<string, { width: number; height: number }>();

export function ChatImage({ f }: { f: FileRow }) {
  const url = useFileURL(f);
  const [size, setSize] = useState(imageSizes.get(f.id) ?? null);
  if (url === null) return <FileCard f={f} />;
  if (!url) return <div className="chat-image-placeholder"><Spinner size={12} /></div>;
  return (
    <img src={url} alt={f.name} title={f.name} className="chat-image" style={size ?? { maxWidth: IMAGE_BOX.w, maxHeight: IMAGE_BOX.h }}
      onLoad={(e) => { const i = e.currentTarget; const s = fitted(i.naturalWidth, i.naturalHeight); imageSizes.set(f.id, s); setSize(s); }}
      onClick={() => openFile(f)} onContextMenu={menuHandler(() => fileMenu(f))} />
  );
}

/** A video (a Bot's preview.mp4, a clip you sent), like the Grok Bot's: its first frame with a play button, and it plays right there. */
export const isVideo = (f: FileRow) => f.mime.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(f.name);
export function ChatVideo({ f }: { f: FileRow }) {
  const url = useFileURL(f);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  if (url === null || failed) return <FileCard f={f} />;
  return (
    <div className="chat-video" onContextMenu={menuHandler(() => fileMenu(f))}>
      {url ? (
        <video ref={ref} src={playing ? url : `${url}#t=0.1`} preload="metadata" controls={playing} onError={() => setFailed(true)} onEnded={() => setPlaying(false)} />
      ) : <Spinner size={12} style={{ color: "#fff" }} />}
      {!playing && (
        <button type="button" className="video-play" aria-label={`Reproduzir ${f.name}`} disabled={!url}
          onClick={() => { setPlaying(true); setTimeout(() => { const v = ref.current; if (v) { v.currentTime = 0; v.play().catch((e: unknown) => { if ((e as Error)?.name !== "AbortError") setPlaying(false); }); } }, 0); }}>
          <Icon name="play.fill" size={22} weight="bold" color="#fff" />
        </button>
      )}
    </div>
  );
}

/** A PDF (ChatPDF): its first page on white, 240 × 300, over its name and "PDF · N páginas · size". The file card if it can't be read. */
export const isPDF = (f: FileRow) => f.mime === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
export function ChatPDF({ f }: { f: FileRow }) {
  const [thumb, setThumb] = useState<PdfThumb | null | undefined>(undefined);
  const version = useApp((s) => versionOf(f, s.files));
  useEffect(() => {
    let alive = true;
    void pdfThumb(f.id, () => fileBytes(f)).then((t) => { if (alive) setThumb(t); });
    return () => { alive = false; };
  }, [f.id]);
  if (thumb === null) return <FileCard f={f} />;
  const pages = thumb?.pages ?? 0;
  const dot = f.name.lastIndexOf(".");
  const stem = dot > 0 ? f.name.slice(0, dot) : f.name;
  const detail = [version > 1 ? `Versão ${version}` : null, "PDF", pages ? (pages === 1 ? "1 página" : `${pages} páginas`) : null, bytes(f.size_bytes)].filter(Boolean).join(" · ");
  return (
    <button type="button" className="chat-pdf" title={f.name} onClick={() => openFile(f)} onContextMenu={menuHandler(() => fileMenu(f))}
      aria-label={`PDF: ${f.name}${pages ? `, ${pages} páginas` : ""}. Abrir`}>
      <span className="chat-pdf-page">{thumb ? <img src={thumb.url} alt="" /> : <Spinner size={12} />}</span>
      <span className="chat-pdf-foot col">
        <span className="t-body medium one-line">{stem}</span>
        <span className="t-small muted one-line">{detail}</span>
      </span>
    </button>
  );
}

export function FileOrImage({ f }: { f: FileRow }) {
  if (f.mime.startsWith("image/") && !f.mime.includes("svg")) return <ChatImage f={f} />;
  if (isVideo(f)) return <ChatVideo f={f} />;
  if (isPDF(f)) return <ChatPDF f={f} />;
  return <FileCard f={f} />;
}

const withAlpha = (hex: string, a: number) => {
  const n = parseInt(hex.replace("#", ""), 16);
  return Number.isNaN(n) ? `rgba(128,128,128,${a})` : `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** The grain a picture comes out of while the Bot sketches it (Interactions.swift GeneratingImage). */
export function GeneratingImage({ tint, label = "Esboçando…", since }: { tint: string; label?: string; since: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = Date.parse(since) || Date.now();
    const draw = () => {
      const t = (Date.now() - start) / 1000;
      // Settles over about a minute, but never all the way: it isn't finished yet.
      const calm = 1 - 0.65 * (1 - Math.exp(-t / 25));
      const grad = g.createLinearGradient(0, 0, c.width, c.height);
      grad.addColorStop(0, withAlpha(tint, 0.55));
      grad.addColorStop(0.5, withAlpha(tint, 0.18));
      grad.addColorStop(1, "rgba(0,0,0,0.35)");
      g.clearRect(0, 0, c.width, c.height);
      g.fillStyle = grad;
      g.fillRect(0, 0, c.width, c.height);
      // Cheap repeatable noise for the grain, a new pattern 20 times a second.
      let state = (Math.floor(t * 20) * 2654435761) >>> 0;
      for (let y = 0; y < c.height; y += 4) {
        for (let x = 0; x < c.width; x += 4) {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          const v = (state >>> 16) / 65535;
          g.fillStyle = `rgba(255,255,255,${v * 0.22 * calm})`;
          g.fillRect(x, y, 4, 4);
        }
      }
    };
    draw();
    if (still) return;
    const i = setInterval(draw, 50);
    return () => clearInterval(i);
  }, [tint, since]);
  return (
    <div className="generating-image" role="img" aria-label={label}>
      <canvas ref={ref} width={220} height={220} />
      <span className="generating-label"><Spinner size={10} style={{ color: "#fff" }} />{label}</span>
    </div>
  );
}

// ── question ───────────────────────────────────────────────────────────────

/** Long enough that two lines may cut it: the whole option shows on hover (42e96a7). */
const isLongOption = (o: string) => o.length > 60;

/**
 * The question a Bot asks: the options as buttons with their letter in the Bot's colour (Pessoa5 and Pessoa6, 24/10:
 * they read as plain lines), an arrow for one answer or a box to check when several can be picked (then
 * "Enviar" sends them joined). Ctrl+1…9 pick the first nine.
 */
/** An option that says no to all the others ("Hoje não", "Nenhuma", "Agora não"). */
const declines = (o: string) => /^(hoje |agora |por enquanto |ainda )?(não|nenhum|nenhuma|nada)(?![\p{L}])/iu.test(o);

export function QuestionCard({ q, multiple = false }: { q: QuestionRow; multiple?: boolean }) {
  const options = Array.isArray(q.options) ? q.options : [];
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const pick = (i: number) => {
    if (!multiple) { void answer(q, options[i]); return; }
    // "Hoje não" goes alone: picking it clears the others, and picking another clears it (Chat.swift).
    setPicked((p) => {
      if (p.has(i)) { const n = new Set(p); n.delete(i); return n; }
      if (declines(options[i])) return new Set([i]);
      return new Set([...[...p].filter((j) => !declines(options[j])), i]);
    });
  };
  const sendPicked = () => { if (picked.size) void answer(q, pickedAnswer(options, picked)); };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (multiple && e.key === "Enter" && picked.size) { e.preventDefault(); sendPicked(); return; }
      // Ctrl+1…9: a tenth option has no key.
      const n = Number(e.key);
      if (n >= 1 && n <= Math.min(9, options.length)) { e.preventDefault(); pick(n - 1); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [q.id, options.length, multiple, picked]);
  return (
    <div className="card2 question-card">
      <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <div className="col grow" style={{ gap: 2 }}>
          <span className="t-callout semibold selectable">{q.prompt}</span>
          {multiple && <span className="t-small muted">Escolha quantas quiser</span>}
        </div>
        <IconButton icon="xmark" label="Fechar pergunta" size={22} onClick={() => void dismiss(q)} />
      </div>
      <div className="col" style={{ gap: 4 }}>
        {options.map((o, i) => {
          const on = picked.has(i);
          return (
            <button key={i} type="button" className={`q-option2${on ? " on" : ""}`} title={[isLongOption(o) ? o : "", i < 9 ? `Ctrl+${i + 1}` : ""].filter(Boolean).join("\n")}
              aria-label={`Opção ${optionLetter(i)}: ${o}`} aria-pressed={multiple ? on : undefined} onClick={() => pick(i)}>
              <span className="q-letter">{optionLetter(i)}</span>
              <span className="t-body two-lines grow" style={{ textAlign: "left" }}>{o}</span>
              {multiple ? <Icon name={on ? "checkmark.square.fill" : "square"} size={16} color={on ? "var(--accent-ink)" : "var(--text-subtle)"} />
                : <Glyph name="arrow.right" size={12} weight="semibold" className="q-arrow" />}
            </button>
          );
        })}
      </div>
      {multiple && (
        <div className="row" style={{ gap: 8 }}>
          <span className="t-small muted grow">{pickedCount(picked.size)}</span>
          <Button variant="primary" size="sm" disabled={!picked.size} title="Ctrl+Enter" onClick={sendPicked}>Enviar</Button>
        </div>
      )}
      {q.allow_custom && <span className="row t-small subtle" style={{ gap: 6 }}><Icon name="text.bubble" size={13} />Ou responda com as suas palavras no chat</span>}
    </div>
  );
}

type Brief = { prompt: string; options: string[]; multiple?: boolean };
const LEAVE_IT = "Você decide";
/** A video edit's briefing (botd ask_briefing; Alex 30/10, from InVideo's agent), like BriefingCard on the Mac: the 2 to 5
 *  questions in one card, options as chips with "Você decide" and "Outra", sent together; what's left goes as "Você decide". */
export function BriefingCard({ q, questions }: { q: QuestionRow; questions: Brief[] }) {
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [written, setWritten] = useState<Record<number, string>>({});
  const [writing, setWriting] = useState<Set<number>>(new Set());
  const answerOf = (i: number) => {
    const own = (written[i] ?? "").trim();
    const all = [...(picked[i] ?? []), ...(own ? [own] : [])];
    return all.length ? all.join("; ") : null;
  };
  const answered = questions.filter((_, i) => answerOf(i) != null).length;
  const toggle = (i: number, o: string, multiple?: boolean) => setPicked((p) => {
    const cur = p[i] ?? [];
    const next = cur.includes(o) ? cur.filter((x) => x !== o) : multiple && o !== LEAVE_IT ? [...cur.filter((x) => x !== LEAVE_IT), o] : [o];
    return { ...p, [i]: next };
  });
  const send = () => void answer(q, questions.map((x, i) => `${i + 1}. ${x.prompt} → ${answerOf(i) ?? LEAVE_IT}`).join("\n"));
  return (
    <div className="card2 question-card briefing-card">
      <div className="row" style={{ gap: 8 }}>
        <span className="t-callout semibold grow selectable">{q.prompt}</span>
        <IconButton icon="xmark" label="Fechar perguntas" size={22} onClick={() => void dismiss(q)} />
      </div>
      {questions.map((x, i) => (
        <div key={i} className="col" style={{ gap: 6 }}>
          <span className="t-body semibold selectable">{x.prompt}</span>
          {x.multiple && <span className="t-small muted">Escolha quantas quiser</span>}
          {x.options.length ? (
            <div className="brief-chips">
              {[...x.options, LEAVE_IT].map((o) => (
                <button key={o} type="button" className={`brief-chip${picked[i]?.includes(o) ? " on" : ""}`} aria-pressed={!!picked[i]?.includes(o)} onClick={() => toggle(i, o, x.multiple)}>{o}</button>
              ))}
              <button type="button" className="brief-chip other" onClick={() => setWriting((w) => { const n = new Set(w); if (n.has(i)) { n.delete(i); setWritten((t) => ({ ...t, [i]: "" })); } else n.add(i); return n; })}>
                {writing.has(i) ? "× Outra" : "+ Outra"}
              </button>
            </div>
          ) : null}
          {(!x.options.length || writing.has(i)) && (
            <textarea className="field brief-text" rows={1} placeholder={x.options.length ? "Com as suas palavras…" : "Sua resposta…"}
              value={written[i] ?? ""} onChange={(e) => setWritten((t) => ({ ...t, [i]: e.target.value }))} />
          )}
        </div>
      ))}
      <div className="row" style={{ gap: 8 }}>
        <span className="t-small muted grow">{answered} de {questions.length} respondidas</span>
        <Button variant="primary" size="sm" onClick={send}>Enviar respostas</Button>
      </div>
      {answered < questions.length && <span className="t-caption subtle">O que ficar sem resposta vai como "Você decide".</span>}
    </div>
  );
}

export function AnsweredQuestion({ q }: { q: QuestionRow }) {
  return (
    <div className="card2 answered-question" aria-label={`${q.prompt}. Respondido: ${q.answer ?? "sem resposta"}`}>
      <div className="t-body medium selectable">{q.prompt}</div>
      {q.answer ? (
        <div className="answer-row"><span className="t-body grow" style={{ whiteSpace: "pre-line" }}>{q.answer.trim()}</span><Icon name="checkmark" size={14} weight="semibold" color="var(--success)" /></div>
      ) : <span className="t-small subtle">Sem resposta</span>}
    </div>
  );
}

export function QuestionMessage({ m }: { m: MessageRow }) {
  const q = useApp((s) => questionOf(s, m));
  const version = useApp((s) => s.version);
  const preview = useMemo(() => previewOf(useApp.getState(), m), [m, version]);
  if (!q) return null;
  const brief = Array.isArray(m.payload?.briefing) ? (m.payload.briefing as Brief[]).filter((x) => x && typeof x.prompt === "string") : [];
  const card = q.status === "open" && brief.length >= 2 ? <BriefingCard q={q} questions={brief.map((x) => ({ ...x, options: Array.isArray(x.options) ? x.options : [] }))} />
    : q.status === "open" ? <QuestionCard q={q} multiple={m.payload?.multiple === true} />
    : q.status === "answered" ? <AnsweredQuestion q={q} /> : null;
  // Pieces to approve come first, numbered (show_preview); the question's buttons under them.
  if (preview) return <div className="col" style={{ gap: 8 }}><PreviewGallery title={preview.title} files={preview.files} caption={preview.caption} />{card}</div>;
  return card;
}

// ── approval (Grok Bot style) ──────────────────────────────────────────────

type Decided = "approved" | "rejected" | "expired";
type Asker = { name: string; ink: string } | null;

/** "Atlas precisa da sua aprovação", the name in the Bot's ink; "O Bot …" when it isn't known. */
function ApprovalTitle({ asker }: { asker: Asker }) {
  if (!asker) return <>O Bot precisa da sua aprovação</>;
  return <><span style={{ color: asker.ink }}>{asker.name}</span> precisa da sua aprovação</>;
}

/** The whole request, like the Grok Bot's: what for (Motivo), exactly what (Detalhes), and the answer. */
function ApprovalSheet({ title, reason, detail, mono, decided, asker, onApprove, onReject, onClose }: {
  title: string; reason: string | null; detail: string; mono: boolean; decided: Decided | null; asker: Asker; onApprove: () => void; onReject: () => void; onClose: () => void;
}) {
  return (
    <Dialog onClose={onClose} width={480}>
      <div className="col approval-sheet">
        <div className="approval-sheet-title"><ApprovalTitle asker={asker} /></div>
        <div className="col approval-sheet-scroll">
          <div className="sheet-box">
            <div className="t-callout">Motivo</div>
            <div className="t-body muted selectable" style={{ whiteSpace: "pre-wrap" }}>{title + (reason ? `\n\nEm pausa pela sua regra: ${reason}` : "")}</div>
          </div>
          {detail && (
            <div className="col" style={{ gap: 4 }}>
              <span className="t-small subtle" style={{ paddingLeft: 12 }}>Detalhes</span>
              <div className={`sheet-detail t-small muted selectable${mono ? " mono" : ""}`}>{detail}</div>
            </div>
          )}
        </div>
        {!decided && (
          <div className="row" style={{ gap: 12 }}>
            <CardButton variant="primary" onClick={onApprove}>Permitir</CardButton>
            <CardButton variant="danger" onClick={onReject}>Negar</CardButton>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/**
 * The Bot waits until you decide (Chat.swift ApprovalCard): "Atlas precisa da sua aprovação" and what for, the
 * command itself on the card's face (what you allow is this, whatever the words above say), the rule that paused
 * it (with Editar regra), Permitir uma vez and Negar side by side, and the "Sempre permitir…" offers. A dangerous
 * one has Negar as the main answer and asks once more before allowing. A click opens the whole request.
 * Refused, the card stays where it was, faded, with "Você recusou · 09:13" at its foot; the other outcomes fold
 * into one quiet line ("Terminal · Aprovado · …") that opens back into the card.
 */
export function ApprovalCard({ a, m }: { a: ApprovalRow; m: MessageRow }) {
  const [sheet, setSheet] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [confirmDangerous, setConfirmDangerous] = useState(false);
  useApp((s) => s.reviewRules);   // redraw when a rule changes
  const bot = useApp((s) => s.bots[m.author_bot_id ?? a.bot_id ?? ""]);
  const dark = useApp((s) => s.dark);
  const asker: Asker = bot ? { name: bot.name, ink: (dark ? HUE_INK_DARK : HUE_INK_LIGHT)[hueIndex(bot.avatar_seed)] } : null;
  // In a topic: freed for every Bot in it, only there (Topics.tsx).
  const msgs = useApp((s) => s.messages);
  const inTopic = a.status === "pending" ? topicOffer({ messages: msgs }, a) : null;
  const always = a.status === "pending" ? inTopic ?? alwaysRuleFor(a) : null;
  const routine = a.status === "pending" ? routineOffer(m) : null;
  const command = a.kind === "shell" || ((a.payload?.tool as string | undefined) ?? "Bash") === "Bash";
  const title = m.body || a.summary;
  const detail = (a.payload?.command as string) ?? "";
  const paused = pausedRule(m);
  const brief = typeof a.payload?.brief === "string" ? a.payload.brief : typeof m.payload?.brief === "string" ? m.payload.brief : "";
  const decided: Decided | null = a.status === "pending" ? null : a.status === "approved" ? "approved" : a.status === "rejected" ? "rejected" : "expired";
  const dangerous = isDangerous(detail, title);
  const changeAsked = a.payload?.changed === true;
  const compare = compareVideo(a, m);
  const approve = () => void decide(a, true), reject = () => void decide(a, false);
  // A tool closed in a group with colleagues: its switch is in the group's own settings (its panel).
  const editRule = a.payload?.group_use != null ? () => useApp.setState({ selectedConversationId: m.conversation_id, showPanel: true })
    : () => useApp.setState({ settingsPage: `Comandos no ${HOST}`, showSettings: true });
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (decided) return;
    // Ctrl+Enter answers it only with the focus on this card, never from a field: it allows, or on a dangerous one it says no.
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (!t || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
      if (!cardRef.current?.contains(document.activeElement)) return;
      e.preventDefault();
      if (dangerous) reject(); else approve();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [a.id, decided, dangerous]);
  const [word, color] = decided === "approved" ? ["Aprovado", "var(--success)"] : decided === "rejected" ? ["Negado", "var(--danger)"] : ["Expirou", "var(--text-muted)"];
  if (decided && decided !== "rejected" && !expanded) {
    return (
      <button type="button" className="decided-line" onClick={() => setExpanded(true)} aria-label={`${command ? "Comando no terminal" : "Pedido de aprovação"}: ${word}. ${title}. Mostrar o cartão`}>
        <span className="decided-icon"><Icon name={command ? "terminal" : "checkmark.shield"} size={12} color="var(--text-muted)" /></span>
        <span className="t-small medium">{command ? "Terminal" : "Aprovação"}</span>
        <span className="t-small" style={{ color }}>{word}</span>
        <span className="t-small muted one-line grow">· {title}</span>
        <Icon name="chevron.down" size={10} weight="semibold" color="var(--text-subtle)" />
      </button>
    );
  }
  return (
    // opened back from its one line ("Aprovado · …"), the card fades in like any section
    <div className={`approval-card${decided && decided !== "rejected" ? " disclosed" : ""}`} ref={cardRef} style={decided === "rejected" ? { opacity: 0.55 } : undefined}>
      {decided && decided !== "rejected" && (
        <button type="button" className="row t-caption subtle collapse-btn" onClick={() => setExpanded(false)}><Icon name="chevron.up" size={10} />Recolher</button>
      )}
      <button type="button" className="approval-head" onClick={() => setSheet(true)} title="Mostra o motivo e os detalhes">
        <span className="col grow" style={{ gap: 4, textAlign: "left" }}>
          <span className="t-callout">{decided ? "Pedido de aprovação" : <ApprovalTitle asker={asker} />}</span>
          {brief ? <>
            <span className="t-small medium four-lines">{brief}</span>
            <span className="t-caption muted two-lines" style={{ fontWeight: 400 }}>{title}</span>
          </> : <span className="t-small four-lines">{title}</span>}
        </span>
        <Icon name="chevron.right" size={13} weight="semibold" color="var(--text-subtle)" style={{ marginTop: 3 }} />
      </button>
      {/* Hoje/Ajuste (record_compare, Iago tela 4): the video on the card (screens/pages/CompareVideo.tsx). */}
      {compare && <CompareVideoPlayer video={compare} />}
      {command && !decided && detail && (
        // The command itself, on the card's face: the Bot's words above can say anything, and what you allow is this.
        <div className="col" style={{ gap: 2 }}>
          <span className="t-caption subtle" style={{ fontWeight: 400 }}>Comando</span>
          <div className="command-box mono selectable" aria-label={`Comando: ${detail}`}>{detail}</div>
          {commandIsLong(detail) && <button type="button" className="t-small link-btn" onClick={() => setSheet(true)}>Ver o comando inteiro ({commandLines(detail)} linhas)</button>}
        </div>
      )}
      {paused && (
        <div className="paused-box">
          <span className="row t-caption muted" style={{ gap: 4 }}><Icon name="checkmark.shield" size={12} />{paused.kind ? `Em pausa pela sua regra “${paused.kind}”` : "Em pausa pela sua regra"}</span>
          <span className="t-body semibold selectable">“{paused.rule}”</span>
          {/* "Sempre com você" (money, passwords, sharing, deleting an account) isn't a setting, on purpose: no rule to edit. */}
          {paused.kind === "Sempre com você"
            ? <span className="t-caption subtle" style={{ fontWeight: 400 }}>Esta não dá para mudar: dinheiro, senhas, compartilhamento e apagar contas sempre passam por você.</span>
            : <button type="button" className="edit-rule t-small semibold" onClick={editRule}>Editar regra</button>}
        </div>
      )}
      {decided === "rejected" ? (
        <div className="refused-foot t-small" aria-label={changeAsked ? "Você pediu para mudar" : "Você recusou"}>
          <Icon name="xmark.circle" size={12} />{refusedFoot(a.decided_at, changeAsked)}
        </div>
      ) : decided ? (
        <Outcome icon={decided === "approved" ? "checkmark.circle.fill" : "clock"} text={word} color={color} />
      ) : compare ? (
        // Recusar, Mudar, Aprovar; Mudar asks what, in one line, and that goes to the Bot.
        <CompareAnswers a={a} m={m} />
      ) : dangerous ? (
        // Dangerous: Negar is the main answer (and Ctrl+Enter's); allowing is the quieter button, and it asks once more.
        <div className="row" style={{ gap: 8 }}>
          <CardButton variant="neutral" onClick={reject} title="Ctrl+Enter">Negar</CardButton>
          <CardButton onClick={() => setConfirmDangerous(true)}>Permitir mesmo assim…</CardButton>
        </div>
      ) : <>
        <div className="row" style={{ gap: 8 }}>
          <CardButton variant="primary" onClick={approve} title="Ctrl+Enter">Permitir uma vez</CardButton>
          <CardButton onClick={reject}>Negar</CardButton>
        </div>
      </>}
      {!decided && !compare && routine && (
        <div className="col" style={{ gap: 2 }}>
          <button type="button" className="t-small link-btn" onClick={() => { void setRoutineTrusted(routine.routine, true); approve(); }}>{routine.label}</button>
          <span className="t-caption subtle" style={{ fontWeight: 400 }}>{routine.explains}</span>
        </div>
      )}
      {!decided && !compare && always && (
        <div className="col" style={{ gap: 2 }}>
          <button type="button" className="t-small link-btn" onClick={() => void (inTopic ? allowInTopic(a) : alwaysAllow(a))}>{always.label}</button>
          <span className="t-caption subtle" style={{ fontWeight: 400 }}>{always.explains}</span>
        </div>
      )}
      {sheet && (
        <ApprovalSheet title={title} reason={pausedBy(m)} detail={detail} mono={command} decided={decided} asker={asker}
          onApprove={() => { setSheet(false); if (dangerous) setConfirmDangerous(true); else approve(); }} onReject={() => { setSheet(false); reject(); }} onClose={() => setSheet(false)} />
      )}
      {confirmDangerous && (
        <Confirm title="Permitir este comando?" message={detail || title} confirm="Permitir" destructive
          onConfirm={() => { setConfirmDangerous(false); approve(); }} onCancel={() => setConfirmDangerous(false)} />
      )}
    </div>
  );
}

/** An approval in the chat: the card, the owner's line in someone else's group, and right after a refusal its reason. */
export function ApprovalMessage({ m }: { m: MessageRow }) {
  const a = useApp((s) => approvalOf(s, m));
  const ownerDecides = useApp((s) => (a ? derivedOwnerDecides(s, a, m.conversation_id) : false));
  const owner = useApp((s) => { const g = s.groups[m.conversation_id]; return g ? personLabel(g, g.ownerId, s.me) : null; });
  const askingReason = useApp((s) => s.reasonFor === m.id || (!!a && s.reasonFor === a.id));
  const bot = useApp((s) => s.bots[m.author_bot_id ?? ""]?.name ?? "O Bot");
  if (!a) return null;
  if (a.status === "pending" && ownerDecides) return <OwnerDecidesLine title={m.body} owner={owner} />;
  return (
    <div className="col" style={{ gap: 4, width: "100%" }}>
      <ApprovalCard a={a} m={m} />
      {a.status === "rejected" && a.payload?.changed !== true && <>
        <RefusedLine bot={bot} />
        {askingReason && <RefusalReason onSend={(t) => void send(m.conversation_id, t)} onGone={() => useApp.setState({ reasonFor: null })} />}
      </>}
    </div>
  );
}

// ── draft (the approval box for what the Bot wrote for you) ────────────────

const fileNames = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : typeof x === "object" && x && "name" in x ? String((x as { name: unknown }).name) : "")).filter(Boolean) : []);

/**
 * A draft the Bot wrote for you (e-mail or message): edit it, send it, or discard it. With
 * payload.send_via the card is the approval: only your Enviar sends it, through Gmail or the
 * connected app; afterwards it's one line ("E-mail enviado · para quem") that opens again.
 */
export function DraftCard({ m }: { m: MessageRow }) {
  const p = m.payload ?? {};
  const email = p.channel === "email";
  const status = (p.draft_status as string) ?? "pending";
  const sendsVia = typeof p.send_label === "string" ? p.send_label : null;
  const error = typeof p.send_error === "string" ? p.send_error : null;
  const files = fileNames(p.files);
  const opens = draftOpens(m);
  const to = String(p.to ?? ""), subject = String(p.subject ?? ""), note = String(p.note ?? "");
  const bot = useApp((s) => s.bots[m.author_bot_id ?? ""]?.name ?? null);
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [body, setBody] = useState(m.body);
  const edited = useRef(false);
  // The Bot may rewrite the draft: follow it unless you're editing it or changed it (Enviar sends what you see).
  useEffect(() => { if (!editing && !edited.current) setBody(m.body); }, [m.body]);
  const pending = status === "pending" || status === "failed";
  const icon = email ? "envelope" : "bubble.left.and.text.bubble.right";
  if (status === "sent" && sendsVia && !expanded) {
    return (
      <button type="button" className="decided-line draft-line" onClick={() => setExpanded(true)} aria-label={`${email ? "E-mail enviado" : "Mensagem enviada"} para ${to}. Mostrar o texto`}>
        <span className="decided-icon"><Icon name={icon} size={12} color="var(--text-muted)" /></span>
        <span className="t-small medium">{email ? "E-mail" : "Mensagem"}</span>
        <span className="t-small muted one-line grow">{(email ? "E-mail enviado" : `Enviada pelo ${sendsVia}`) + (to ? ` · ${to}` : "")}</span>
        <Icon name="chevron.down" size={10} weight="semibold" color="var(--text-subtle)" />
      </button>
    );
  }
  const badge = status === "failed" ? <span className="t-caption danger row" style={{ gap: 4 }}><Icon name="exclamationmark.triangle" size={11} />Não enviado</span>
    : status === "sent" ? <span className="t-caption success row" style={{ gap: 4 }}><Icon name="paperplane" size={11} />{sendsVia ? `Enviado pelo ${sendsVia}` : "Aberto no e-mail"}</span>
    : status === "copied" ? <span className="t-caption success row" style={{ gap: 4 }}><Icon name="doc.on.doc" size={11} />Copiado</span>
    : status === "discarded" ? <span className="t-caption subtle row" style={{ gap: 4 }}><Icon name="trash" size={11} />Descartado</span> : null;
  return (
    <div className="card2 draft-card" style={{ borderColor: pending ? "color-mix(in srgb, var(--accent-fill) 70%, transparent)" : "var(--border)", opacity: status === "discarded" ? 0.6 : 1 }}>
      <div className="row" style={{ gap: 6 }}>
        <Icon name={icon} size={14} color="var(--text-muted)" />
        <span className="t-callout grow" style={{ fontWeight: 500 }}>{sendsVia ? (email ? "E-mail" : "Mensagem") : email ? "Rascunho de e-mail" : "Rascunho de mensagem"}</span>
        {badge}
        {expanded && <button type="button" aria-label="Recolher" onClick={() => setExpanded(false)}><Icon name="chevron.up" size={10} weight="semibold" color="var(--text-subtle)" /></button>}
      </div>
      {!!to && <div className="row t-small" style={{ gap: 4, alignItems: "baseline" }}><span className="subtle" style={{ width: 56, flexShrink: 0 }}>Para</span><span className="selectable">{to}</span></div>}
      {!!subject && <div className="row t-small" style={{ gap: 4, alignItems: "baseline" }}><span className="subtle" style={{ width: 56, flexShrink: 0 }}>Assunto</span><span className="selectable">{subject}</span></div>}
      {editing ? <textarea className="text-box draft-editor" placeholder="O texto do rascunho" aria-label="Texto do rascunho" value={body} onChange={(e) => { edited.current = true; setBody(e.target.value); }} />
        : <div className="draft-body selectable">{body}</div>}
      {files.length > 0 && (
        <div className="col" style={{ gap: 2 }} aria-label={`Anexos: ${files.join(", ")}`}>
          {files.map((n) => <span key={n} className="draft-file t-small one-line"><Icon name="paperclip" size={12} />{n}</span>)}
        </div>
      )}
      {!!note && <div className="t-small muted">{note}</div>}
      {status === "failed" && error && <div className="row t-small danger" style={{ gap: 6, alignItems: "flex-start" }}><Icon name="exclamationmark.triangle" size={13} />Não foi enviado: {error}</div>}
      {status === "send_requested" && <div className="row t-small muted" style={{ gap: 6 }}><Spinner size={11} />Enviando pelo {sendsVia ?? "app"}…</div>}
      {pending && <>
        {/* You asked for a draft: it's only that, whatever Aprovações says (Iago, tela 3). */}
        {bot ? <div className="t-caption subtle" style={{ fontWeight: 400 }}>{`Você pediu para escrever, então é só rascunho: o ${bot} nunca envia isto sozinho.` + (sendsVia ? ` Sai pelo ${sendsVia} quando você clicar em Enviar.` : "")}</div>
          : sendsVia && <div className="t-caption subtle" style={{ fontWeight: 400 }}>Precisa da sua aprovação: só sai pelo {sendsVia} quando você clicar em Enviar.</div>}
        <div className="row" style={{ gap: 4 }}>
          {sendsVia ? <CardButton variant="primary" title={`Envia pelo ${sendsVia}, com o texto como está agora`} onClick={() => void sendDraft(m, body)}>{status === "failed" ? "Tentar de novo" : "Enviar"}</CardButton>
            : email ? <CardButton variant="primary" onClick={() => void sendDraft(m, body)}>Enviar pelo e-mail</CardButton> : null}
          <CardButton variant={email || sendsVia ? "outline" : "primary"} onClick={() => void copyDraft(m, body)}>{opens ? `Copiar e abrir no ${opens}` : email ? "Copiar" : "Copiar para enviar"}</CardButton>
          <CardButton onClick={() => setEditing(!editing)}>{editing ? "Pronto" : "Editar"}</CardButton>
          <CardButton variant="text" onClick={() => void decideDraft(m, "discarded", body)}><span className="danger">Descartar</span></CardButton>
        </div>
      </>}
    </div>
  );
}

// ── chart ──────────────────────────────────────────────────────────────────

const short = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: Number.isInteger(v) || Math.abs(v) >= 100000 ? 0 : 2 });

export function ChartCard({ m }: { m: MessageRow }) {
  const chart = (m.payload?.chart ?? {}) as { type?: string; labels?: string[]; series?: Array<{ name: string; values: number[] }>; unit?: string };
  const labels = chart.labels ?? [], series = chart.series ?? [];
  const palette = ["var(--accent-fill)", "var(--text-muted)", HUES[2], HUES[1]];
  const type = chart.type ?? "bar";
  const W = 436, H = type === "pie" ? 200 : 180;
  const all = series.flatMap((s) => s.values);
  const max = Math.max(1, ...all), min = Math.min(0, ...all);
  const y = (v: number) => 16 + (H - 40) * (1 - (v - min) / (max - min || 1));
  const legend = series.length > 1 || type === "pie";
  let body: React.ReactNode;
  if (type === "pie") {
    const vals = series[0]?.values ?? [];
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const pie = ["var(--accent-fill)", "color-mix(in srgb, var(--accent-fill) 70%, transparent)", "color-mix(in srgb, var(--accent-fill) 45%, transparent)", "var(--text-muted)", "color-mix(in srgb, var(--text-subtle) 60%, transparent)", "var(--border)"];
    let a0 = -Math.PI / 2;
    const cx = W / 2, cy = H / 2, R = H / 2 - 4, r = R * 0.55;
    body = vals.map((v, i) => {
      const a1 = a0 + (Math.max(0, v) / total) * 2 * Math.PI, gap = 0.013;
      const s = a0 + gap, e = a1 - gap, large = e - s > Math.PI ? 1 : 0;
      const p = (rad: number, a: number) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
      const d = `M${p(R, s)} A${R},${R} 0 ${large} 1 ${p(R, e)} L${p(r, e)} A${r},${r} 0 ${large} 0 ${p(r, s)} Z`;
      a0 = a1;
      return <path key={i} d={d} fill={pie[i % pie.length]} />;
    });
  } else {
    const n = labels.length || 1, band = (W - 20) / n;
    body = (
      <>
        <line x1={10} x2={W - 10} y1={y(0)} y2={y(0)} stroke="var(--border)" />
        {labels.map((l, i) => <text key={i} x={10 + band * (i + 0.5)} y={H - 4} textAnchor="middle" fontSize={10} fill="var(--text-muted)">{l.length > 12 ? l.slice(0, 11) + "…" : l}</text>)}
        {type === "line" ? series.map((s, si) => {
          const pts = s.values.map((v, i) => [10 + band * (i + 0.5), y(v)]);
          return <g key={si}><polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={palette[si % 4]} strokeWidth={2} />{pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={3} fill={palette[si % 4]} />)}</g>;
        }) : series.map((s, si) => s.values.map((v, i) => {
          const w = (band * 0.7) / series.length, x = 10 + band * i + band * 0.15 + w * si;
          return <g key={`${si}-${i}`}><rect x={x} y={Math.min(y(v), y(0))} width={w} height={Math.abs(y(0) - y(v))} rx={4} fill={palette[si % 4]} />
            {series.length === 1 && <text x={x + w / 2} y={y(v) - 4} textAnchor="middle" fontSize={10} fontWeight={500} fill="var(--text-muted)">{short(v)}</text>}</g>;
        }))}
      </>
    );
  }
  return (
    <div className="card chart-card" aria-label={`Gráfico. ${m.body}`}>
      {m.body && <div className="t-body semibold">{m.body}</div>}
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}>{body}</svg>
      {legend && (
        <div className="row t-caption muted" style={{ gap: 12, flexWrap: "wrap", fontWeight: 400 }}>
          {(type === "pie" ? labels : series.map((s) => s.name)).map((l, i) => <span key={i} className="row" style={{ gap: 4 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: type === "pie" ? ["var(--accent-fill)", "color-mix(in srgb, var(--accent-fill) 70%, transparent)", "color-mix(in srgb, var(--accent-fill) 45%, transparent)", "var(--text-muted)"][i % 4] : palette[i % 4] }} />{l}</span>)}
        </div>
      )}
    </div>
  );
}

// ── widget (sandboxed page) ────────────────────────────────────────────────

const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
const BRIDGE = `<script>window.bots={reply:function(t){parent.postMessage({bots:1,reply:String(t).slice(0,2000)},"*")}};function h(){parent.postMessage({bots:1,height:document.documentElement.scrollHeight},"*")}addEventListener("load",h);new ResizeObserver(h).observe(document.documentElement);</script>`;
/** Taller than this, the card scrolls inside and offers the whole thing on its own (350bddc). */
const TALLEST = 640;

function WidgetFrame({ doc, title, onHeight, onReply, style }: { doc: string; title: string; onHeight?: (h: number) => void; onReply: (t: string) => void; style?: React.CSSProperties }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || !e.data?.bots) return;
      if (typeof e.data.height === "number") onHeight?.(e.data.height);
      if (typeof e.data.reply === "string") onReply(e.data.reply);
    };
    window.addEventListener("message", h);
    return () => window.removeEventListener("message", h);
  }, [onHeight, onReply]);
  return <iframe ref={ref} sandbox="allow-scripts" srcDoc={doc} style={style} title={title} />;
}

/** Already answered: its buttons switch off, so it doesn't still ask (Alex, 23/10). */
const ANSWERED_STYLE = "<style>button,[onclick],input[type=button],input[type=submit]{pointer-events:none!important;opacity:.38!important;filter:grayscale(1)}</style>";

/**
 * A small page a Bot made (show_widget): a button inside it may call bots.reply("…"), which goes at once as your
 * answer to this card (it used to fill the composer, and three "Aprovo…" lines waited there: Alex, 20/10).
 * What you tapped shows under it, not as a message of yours; once answered its buttons switch off.
 */
export function WidgetCard({ m }: { m: MessageRow }) {
  const [height, setHeight] = useState(120);
  const [full, setFull] = useState(false);
  const dark = useApp((s) => s.dark);
  const answered = useApp((s) => { const list = cardAnswers(s, m.id, m.conversation_id); return list[list.length - 1] ?? null; });
  // The frame's color-scheme has to be the page's own: when they differ, Chromium paints the frame opaque
  // (a black box in light mode). The Bot's own full page (<html>) keeps the default.
  const own = /<html|<head/i.test(String(m.payload?.html ?? ""));
  const scheme = own ? "normal" : dark ? "dark" : "light";
  const doc = useMemo(() => {
    const css = getComputedStyle(document.documentElement);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const head = `<meta http-equiv="Content-Security-Policy" content="${CSP}"><meta name="viewport" content="width=device-width">${BRIDGE}`;
    const html = String(m.payload?.html ?? "") + (answered != null ? ANSWERED_STYLE : "");
    if (/<html|<head/i.test(html)) return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + head) : head + html;
    return `<!doctype html><html><head>${head}<style>:root{--text:${v("--text")};--muted:${v("--text-muted")};--surface:${v("--surface-2")};--border:${v("--border")};--accent:${v("--accent-bubble") || v("--accent")};--on-accent:#FFFFFF;color-scheme:${dark ? "dark" : "light"}}
body{margin:0;background:transparent;color:var(--text);font:15px/1.4 "Segoe UI Variable Text","Segoe UI",system-ui}input,select,textarea,button{background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:6px 8px;font:inherit}input[type=range]{accent-color:var(--accent)}</style></head><body>${html}</body></html>`;
  }, [m.payload?.html, dark, answered != null]);
  const reply = useMemo(() => (text: string) => void sendAnswer(m.conversation_id, text, m.id), [m.conversation_id, m.id]);
  const onHeight = useMemo(() => (h: number) => setHeight(h), []);
  const tall = height > TALLEST + 1;
  return (
    <div className="card widget-card">
      {(m.body || tall) && (
        <div className="row" style={{ gap: 8, marginBottom: 6 }}>
          <span className="t-body semibold grow">{m.body}</span>
          {tall && <Button variant="ghost" size="sm" onClick={() => setFull(true)}><span className="row" style={{ gap: 4 }}><Icon name="arrow.up.left.and.arrow.down.right" size={12} />Tela cheia</span></Button>}
        </div>
      )}
      <WidgetFrame doc={doc} title={m.body || "Widget"} onHeight={onHeight} onReply={reply} style={{ height: Math.min(Math.max(height, 60), TALLEST), colorScheme: scheme }} />
      {tall && <div className="t-caption subtle" style={{ marginTop: 6, fontWeight: 400 }}>Role dentro do cartão para ver o resto.</div>}
      {/* What you tapped, here under the card instead of a message of yours in the chat. */}
      {answered != null && <div className="row t-small muted two-lines" style={{ gap: 6, marginTop: 6 }}><Icon name="checkmark.circle.fill" size={13} />{answered}</div>}
      {full && (
        <OverlaySheet width={760} height={820} onClose={() => setFull(false)} padding={16}>
          <div className="col" style={{ gap: 8, height: "100%" }}>
            <div className="row" style={{ paddingRight: 36 }}><span className="t-title grow">{m.body}</span><Button variant="ghost" size="sm" onClick={() => setFull(false)}>Fechar</Button></div>
            <WidgetFrame doc={doc} title={m.body || "Widget"} onReply={(t) => { setFull(false); reply(t); }} style={{ flex: 1, width: "100%", border: 0, borderRadius: 10, colorScheme: scheme }} />
          </div>
        </OverlaySheet>
      )}
    </div>
  );
}

// ── voice memo ─────────────────────────────────────────────────────────────

function peaks(transcript: string): number[] {
  const cps = Array.from(transcript).map((c) => c.codePointAt(0)!);
  let h = 5381n;
  const M = (1n << 64n) - 1n;
  return Array.from({ length: 28 }, (_, i) => {
    h = (h * 33n + BigInt(cps[i % Math.max(1, cps.length)] ?? 7)) & M;
    return 0.25 + Number(h % 75n) / 100;
  });
}

export function VoiceMemoBubble({ m }: { m: MessageRow }) {
  const f = useApp((s) => fileOf(s, m));
  const url = useFileURL(f);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(m.body.split(/\s+/).filter(Boolean).length / 2.6);
  const [error, setError] = useState(false);
  const [showText, setShowText] = useState(false);
  const p = useMemo(() => peaks(m.body), [m.body]);
  // Each word and where it starts, as a share of the audio, by its letters (as VoiceMemo.swift): the one being said stands out, a click plays from there.
  const words = useMemo(() => {
    const list = m.body.split(/\s+/).filter(Boolean), weights = list.map((w) => w.length + 2), total = Math.max(1, weights.reduce((a, b) => a + b, 0));
    let at = 0;
    return list.map((w, i) => { const start = at; at += weights[i] / total; return { text: w, start, end: at }; });
  }, [m.body]);
  const now = progress > 0 ? Math.max(0, words.findIndex((w) => progress < w.end)) : -1;
  useEffect(() => () => audio.current?.pause(), []);
  const seek = (share: number) => {
    if (!audio.current) { toggle(); }
    const a = audio.current;
    if (!a) return;
    const go = () => { a.currentTime = share * (a.duration || duration); setProgress(share); if (a.paused) void a.play().then(() => setPlaying(true)).catch(() => setError(true)); };
    if (a.readyState >= 1) go(); else a.addEventListener("loadedmetadata", go, { once: true });
  };
  const toggle = () => {
    if (!url) return;
    if (!audio.current) {
      const a = new Audio(url);
      a.onloadedmetadata = () => isFinite(a.duration) && setDuration(a.duration);
      a.ontimeupdate = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
      a.onended = () => { setPlaying(false); setProgress(0); };
      a.onerror = () => setError(true);
      audio.current = a;
    }
    if (playing) { audio.current.pause(); setPlaying(false); } else { void audio.current.play().then(() => setPlaying(true)).catch(() => setError(true)); }
  };
  return (
    <div className="card voice-card">
      <div className="row" style={{ gap: 10 }}>
        <button type="button" className="voice-play" onClick={toggle} disabled={!url}>
          {url === undefined ? <Spinner size={14} /> : <Icon name={playing ? "pause.fill" : "play.fill"} size={14} weight="bold" />}
        </button>
        <div className="row" style={{ gap: 2, height: 28 }}>
          {p.map((v, i) => <span key={i} style={{ width: 3, height: 26 * v, borderRadius: 2, background: i / p.length < progress ? "var(--accent-ink)" : "var(--text-subtle)" }} />)}
        </div>
        <span className="t-small muted" style={{ fontVariantNumeric: "tabular-nums" }}>{mmss(playing ? progress * duration : duration)}</span>
      </div>
      {error && <div className="t-small danger">Não deu para tocar este áudio.</div>}
      <button type="button" className="t-small" style={{ color: "var(--accent-ink)", alignSelf: "flex-start" }} onClick={() => setShowText(!showText)}>{showText ? "Esconder texto" : "Ver texto"}</button>
      {showText && (progress > 0 || playing
        ? <div className="t-body voice-words">{words.map((w, i) => (
            <span key={i} role="button" tabIndex={-1} onClick={() => seek(w.start)}
              style={{ cursor: "pointer", fontWeight: i === now ? 600 : 400, color: i === now ? "var(--accent-ink)" : i < now ? "var(--text)" : "var(--text-muted)" }}>{w.text} </span>
          ))}</div>
        : <div className="t-body selectable">{m.body}</div>)}
    </div>
  );
}

// ── connector suggestion ───────────────────────────────────────────────────

/** "Conectar <app>" inside the chat: the app's logo and name, why the Bot wants it, and Conectar across the card's foot. */
export function ConnectorCardView({ m }: { m: MessageRow }) {
  const link = typeof m.payload?.link === "string" && /^https:\/\//.test(m.payload.link) ? m.payload.link : null;
  return link ? <LinkConnectorCard m={m} link={link} /> : <CatalogConnectorCard m={m} />;
}

/**
 * A Composio link (connect_app): "Conectar GitHub" opens Composio's page; after you authorize there, the Bot
 * (waiting on Composio) goes on by itself.
 */
function LinkConnectorCard({ m, link }: { m: MessageRow; link: string }) {
  const [opened, setOpened] = useState(false);
  const name = typeof m.payload?.name === "string" ? m.payload.name : "o app";
  const item = CATALOG.find((c) => c.name.toLowerCase() === name.toLowerCase());
  return (
    <div className="card connector-card">
      <div className="row" style={{ gap: 8 }}>
        <AppLogo domain={item ? CATALOG_DOMAINS[item.id] : null} size={32} fallback={item?.symbol ?? "link"} />
        <div className="col grow" style={{ gap: 1 }}><span className="t-body semibold">{name}</span><span className="t-small muted">{opened ? "Autorize na página que abriu" : "Conectar pelo Composio"}</span></div>
      </div>
      {m.body && <div className="t-small muted">{m.body}</div>}
      <CardButton variant={opened ? "outline" : "primary"} onClick={() => { setOpened(true); void native.files.openExternal(link); }}>{opened ? "Abrir de novo" : `Conectar ${name}`}</CardButton>
      {opened && <span className="t-caption subtle" style={{ fontWeight: 400 }}>Depois de autorizar, volte aqui: o Bot continua sozinho.</span>}
    </div>
  );
}

function CatalogConnectorCard({ m }: { m: MessageRow }) {
  const catalogId = String(m.payload?.catalog_id ?? "");
  const item = CATALOG.find((c) => c.id === catalogId);
  const name = item?.name ?? String(m.payload?.name ?? catalogId);
  // A routine that lost this app (botd routine-watch): Reconectar until the routine can look again (ConnectorCardView).
  const reconnect = m.payload?.reconnect === true;
  const routineId = String(snake(m.payload, "routine_id") ?? "");
  // A Bot's own Reconectar (its app refused access): done once the app is connected again after the card.
  const connected = useApp((s) => {
    const mine = Object.values(s.connectors).filter((c) => (c.catalog_id === catalogId || c.provider === catalogId) && c.status === "connected");
    if (!reconnect) return mine.length > 0;
    return routineId ? !!s.routines[routineId] && s.routines[routineId].trigger_config?.problem == null : mine.some((c) => c.created_at > m.created_at);
  });
  return (
    <div className="card connector-card">
      <div className="row" style={{ gap: 8 }}>
        <AppLogo domain={CATALOG_DOMAINS[catalogId]} size={32} fallback={item?.symbol ?? "puzzlepiece.extension"} />
        <div className="col grow" style={{ gap: 1 }}><span className="t-body semibold">{name}</span><span className="t-small muted">{connected ? "Conectado" : reconnect ? (routineId ? "A rotina espera você reconectar" : "O acesso venceu: entre de novo") : "App para conectar"}</span></div>
        {connected && <span aria-label="Conectado"><Icon name="checkmark.circle.fill" size={18} color="var(--accent-ink)" /></span>}
      </div>
      {m.body && <div className="t-small muted">{m.body}</div>}
      {!connected && <CardButton variant="primary" onClick={() => useApp.setState({ connectorToAdd: catalogId, showConnectors: true })}>{reconnect ? "Reconectar" : "Conectar"}</CardButton>}
    </div>
  );
}

// ── the computer card (takeover) ───────────────────────────────────────────

const pictureOf = (thumb: unknown) => (typeof thumb === "string" && thumb.startsWith("data:image/") ? thumb : null);

/**
 * The Bot asked you to take over its computer (a code, a CAPTCHA, a payment), like the Grok Bot's:
 * a live picture of the screen while it waits, Assumir opens it, Terminei says you did it (from any
 * device), Pular lets the Bot go on without it. state: waiting, done, skipped or timeout.
 */
export function TakeoverRequest({ m }: { m: MessageRow }) {
  const bot = useApp((s) => s.bots[m.author_bot_id ?? ""]);
  const name = bot?.name ?? "O Bot";
  const state = String(m.payload?.takeover ?? "waiting");
  const waiting = state === "waiting";
  const auth = m.payload?.auth === true;
  const picture = pictureOf(m.payload?.thumb);
  const takeOver = () => window.dispatchEvent(new CustomEvent("bots:takeover", { detail: { reason: m.body, conversationId: m.conversation_id, screen: Number(m.payload?.screen ?? 1) } }));
  // Terminei / Pular go to botd like a sign-in's answer (the Bot is waiting on this card).
  const reply = (what: "done" | "skip") => void perform(() => answerLogin(m, { takeover: what }));
  const [chip, chipColor] = state === "waiting" ? ["Ação necessária", "var(--warning)"] : state === "done" ? ["Concluído", "var(--success)"]
    : state === "skipped" ? ["Pulado", "var(--text-muted)"] : ["Ninguém assumiu", "var(--text-subtle)"];
  return (
    <div className="card2 takeover-card" style={{ borderColor: waiting ? "var(--accent-fill)" : "var(--border)" }}>
      <div className="row" style={{ gap: 4 }}>
        <span className="takeover-icon"><Icon name="desktopcomputer" size={13} weight="semibold" /></span>
        <span className="t-callout grow one-line" style={{ fontWeight: 500 }}>Computador</span>
        <span className="status-chip t-caption semibold" style={{ color: chipColor, background: `color-mix(in srgb, ${chipColor} 14%, transparent)` }}>{chip}</span>
      </div>
      <div className={`t-body selectable ${waiting ? "" : "muted"}`}>{m.body}</div>
      {waiting && picture && (
        <button type="button" className="takeover-screen" onClick={takeOver} aria-label="Tela do computador dos Bots. Assumir controle">
          <img src={picture} alt="" />
          <span className="live-pill"><span className="live-dot" />Ao vivo</span>
        </button>
      )}
      {auth && waiting && (
        <div className="row t-caption subtle" style={{ gap: 6, alignItems: "flex-start", fontWeight: 400 }}>
          <Icon name="lock" size={11} style={{ marginTop: 1 }} />O login acontece no navegador do computador dos Bots e fica salvo lá. O site pode te mandar um e-mail de novo dispositivo.
        </div>
      )}
      {waiting && (
        <div className="row" style={{ gap: 4 }}>
          <CardButton variant="primary" onClick={takeOver} title="Abre a tela do computador para você usar">Assumir</CardButton>
          <CardButton onClick={() => reply("done")} title={`Já fiz: ${name} continua daqui`}>Terminei</CardButton>
          <CardButton variant="text" onClick={() => reply("skip")} title={`${name} segue sem essa etapa`}>Pular</CardButton>
        </div>
      )}
    </div>
  );
}

// ── handoffs between Bots ──────────────────────────────────────────────────

export function HandoffMessage({ m }: { m: MessageRow }) {
  const s = useApp();
  const [open, setOpen] = useState(false);
  const from = s.bots[m.author_bot_id ?? ""];
  const to = s.bots[(m.payload?.to_bot_id as string) ?? ""];
  const pair = m.payload?.pair_conversation_id as string | undefined;
  const dir = m.payload?.direction as string | undefined;
  if (pair) {
    const other = dir === "out" ? to : from;
    const count = Number(m.payload?.count ?? 1);
    if (!other) return null;
    return (
      <button type="button" className="thread-link t-small muted" onClick={() => openThread(pair)}>
        {dir === "out" ? "Enviou mensagem para" : count > 1 ? `${count} mensagens com` : "1 mensagem com"}
        <BotAvatar seed={other.avatar_seed} photo={other.avatar_url} size={16} />
        <strong style={{ color: "var(--text)" }}>{other.name}</strong>
        <Icon name="chevron.right" size={9} weight="semibold" />
      </button>
    );
  }
  if (dir === "in") {
    return (
      <div className="col" style={{ alignItems: "center", gap: 6 }}>
        <button type="button" className="thread-link t-small muted" onClick={() => setOpen(!open)}>
          Mensagem de {from && <BotAvatar seed={from.avatar_seed} photo={from.avatar_url} size={16} />}<strong style={{ color: "var(--text)" }}>{from?.name ?? "um Bot"}</strong>
        </button>
        {open && <div className="handoff-body disclosed"><Markdown text={m.body} /></div>}
      </div>
    );
  }
  const asked = dir === "out";
  const asker = to ?? s.bots[s.conversations[m.conversation_id]?.bot_ids[0] ?? ""];
  return (
    <div className="col" style={{ gap: 4, maxWidth: 520 }}>
      <button type="button" className="row t-small" style={{ gap: 6 }} onClick={() => setOpen(!open)}>
        <Icon name={asked ? "arrow.triangle.branch" : "arrowshape.turn.up.left"} size={13} color="var(--accent-ink)" />
        <span className="muted">{asked ? `${from?.name ?? "um Bot"} pediu ajuda a ${to?.name ?? "um Bot"}` : `${from?.name ?? "um Bot"} respondeu ${asker?.name ?? "um Bot"}`}</span>
        <Icon name="chevron.right" size={9} weight="semibold" color="var(--text-subtle)" style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform var(--disclose)" }} />
      </button>
      {open ? <div className="handoff-body disclosed"><Markdown text={m.body} /></div> : <span className="t-small subtle one-line">{m.body.replace(/\s+/g, " ")}</span>}
    </div>
  );
}

export function RoutineTrigger({ m }: { m: MessageRow }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="col" style={{ alignItems: "center", gap: 4 }}>
      <button type="button" className="row t-small muted" style={{ gap: 6, fontWeight: 500 }} onClick={() => setOpen(!open)}>
        <Icon name="clock.arrow.circlepath" size={13} />Rotina · {String(m.payload?.routine_name ?? "")}{m.payload?.routine_test ? " (teste)" : ""}
      </button>
      {open && <div className="t-small selectable" style={{ background: "var(--surface-2)", borderRadius: 6, padding: 4, maxWidth: 520 }}>{m.body}</div>}
    </div>
  );
}
