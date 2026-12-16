// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A chat's files inside the window (FileViewer.swift: the window darkens, the file in the middle, ‹ › or the
// arrow keys to the chat's other files, Esc or a click outside closes; Windows has no Quick Look, so pictures,
// videos, PDFs and plain text are drawn here and the rest offers its own app), photos and videos sent in a row
// as one album like WhatsApp (ChatImage.swift MediaAlbum), and "Fotos e arquivos" (ConversationMedia.swift).
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { useApp } from "../../lib/store.ts";
import type { FileRow } from "../../lib/models.ts";
import { mainThread, file as fileOf, attachments as attachmentsOf, media as mediaOf, isMedia } from "../../lib/derive.ts";
import { viewerKind, viewerStep } from "../../lib/conversationExtra.ts";
import { bytes as sizeText } from "../../lib/text.ts";
import { FILE_MANAGER, native } from "../../lib/native.ts";
import { Button, OverlaySheet, Spinner, useEscape } from "../../ui/kit.tsx";
import { Glyph } from "./Glyph.tsx";
import { FileCard, fileBytes, isVideo, openOutside, useFileURL } from "./Cards.tsx";

// ── the viewer ─────────────────────────────────────────────────────────────

type Viewer = { items: FileRow[]; index: number };
const useViewer = create<Viewer>(() => ({ items: [], index: -1 }));

/** Every file of a chat in order (its file messages and what messages carried), for the viewer's arrows. */
function chatFiles(conversationId: string | null | undefined): FileRow[] {
  if (!conversationId) return [];
  const s = useApp.getState();
  const out: FileRow[] = [];
  for (const m of mainThread(s, conversationId)) {
    const list = m.kind === "file" ? [fileOf(s, m)].filter((f): f is FileRow => !!f) : attachmentsOf(s, m);
    for (const f of list) if (!out.some((x) => x.id === f.id)) out.push(f);
  }
  return out;
}

/** "Ver": the file inside the window, with the chat's other files a click (or an arrow) away. */
export function viewFile(f: FileRow) {
  const all = chatFiles(f.conversation_id ?? useApp.getState().messages[f.message_id ?? ""]?.conversation_id);
  const i = all.findIndex((x) => x.id === f.id);
  useViewer.setState(i >= 0 ? { items: all, index: i } : { items: [f], index: 0 });
}
const closeViewer = () => useViewer.setState({ items: [], index: -1 });

export function FileViewer() {
  const { items, index } = useViewer();
  const f = items[index];
  useEscape(f ? closeViewer : null);
  useEffect(() => {
    // A reply card's video ("Ver o vídeo") and others outside the conversation ask through this.
    const h = (e: Event) => viewFile((e as CustomEvent).detail as FileRow);
    window.addEventListener("bots:viewFile", h);
    return () => window.removeEventListener("bots:viewFile", h);
  }, []);
  useEffect(() => {
    if (!f) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const j = viewerStep(index, items.length, e.key === "ArrowLeft" ? -1 : 1);
      if (j != null) { e.preventDefault(); useViewer.setState({ index: j }); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [f?.id, index, items.length]);
  if (!f) return null;
  const many = items.length > 1;
  const go = (by: -1 | 1) => { const j = viewerStep(index, items.length, by); if (j != null) useViewer.setState({ index: j }); };
  return (
    <div className="viewer" role="dialog" aria-label={f.name} onMouseDown={(e) => { if (e.target === e.currentTarget) closeViewer(); }}>
      <div className="row viewer-top">
        <span className="t-body semibold one-line" style={{ color: "#fff" }}>{f.name}</span>
        {many && <span className="t-small" style={{ color: "rgba(255,255,255,0.6)", flexShrink: 0 }}>{index + 1} de {items.length}</span>}
        <span className="grow" />
        <button type="button" className="viewer-btn" title={`Mostrar no ${FILE_MANAGER}`} aria-label={`Mostrar no ${FILE_MANAGER}`} disabled={!f.local_path} onClick={() => f.local_path && void native.files.reveal(f.local_path)}><Glyph name="folder" size={14} weight="semibold" /></button>
        <button type="button" className="viewer-btn" title="Abrir no app padrão" aria-label="Abrir no app padrão" onClick={() => void openOutside(f)}><Glyph name="arrow.up.forward.app" size={14} weight="semibold" /></button>
        <button type="button" className="viewer-btn" title="Fechar (Esc)" aria-label="Fechar" onClick={closeViewer}><Glyph name="xmark" size={14} weight="semibold" /></button>
      </div>
      <div className="row viewer-middle" onMouseDown={(e) => { if (e.target === e.currentTarget) closeViewer(); }}>
        <button type="button" className="viewer-btn big" aria-label="Anterior" style={{ opacity: many ? 1 : 0 }} disabled={index === 0} onClick={() => go(-1)}><Glyph name="chevron.left" size={18} weight="semibold" /></button>
        <div className="viewer-stage"><ViewerContent key={f.id} f={f} /></div>
        <button type="button" className="viewer-btn big" aria-label="Seguinte" style={{ opacity: many ? 1 : 0 }} disabled={index >= items.length - 1} onClick={() => go(1)}><Glyph name="chevron.right" size={18} weight="semibold" /></button>
      </div>
    </div>
  );
}

function ViewerContent({ f }: { f: FileRow }) {
  const kind = viewerKind(f.name, f.mime);
  const url = useFileURL(kind === "image" || kind === "video" ? f : null);
  if (kind === "image") return url ? <img className="viewer-media" src={url} alt={f.name} /> : url === null ? <Unreadable f={f} /> : <Spinner size={16} style={{ color: "#fff" }} />;
  if (kind === "video") return url ? <video className="viewer-media" src={url} controls autoPlay /> : url === null ? <Unreadable f={f} /> : <Spinner size={16} style={{ color: "#fff" }} />;
  if (kind === "pdf") return <PdfPages f={f} />;
  if (kind === "text") return <TextFile f={f} />;
  return <Unreadable f={f} other />;
}

/** Not drawn here (a spreadsheet, slides, a zip): its name and its own app, one click away. */
function Unreadable({ f, other }: { f: FileRow; other?: boolean }) {
  return (
    <div className="viewer-card col">
      <Glyph name="doc.text" size={40} color="var(--text-muted)" />
      <span className="t-body semibold">{f.name}</span>
      <span className="t-small muted">{other ? sizeText(f.size_bytes) : "Não deu para abrir este arquivo aqui."}</span>
      <button type="button" className="pill-btn t-small semibold" onClick={() => void openOutside(f)}><Glyph name="arrow.up.forward.app" size={13} />Abrir no app padrão</button>
    </div>
  );
}

/** A PDF's pages, one under the other (pdf.js, up to 60 pages; the rest in its own app). */
function PdfPages({ f }: { f: FileRow }) {
  const [pages, setPages] = useState<string[] | null | undefined>(undefined);
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    void (async () => {
      try {
        const data = await fileBytes(f);
        if (!data) { if (alive) setPages(null); return; }
        const pdfjs = await import("pdfjs-dist");
        const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const task = pdfjs.getDocument({ data: data.slice() });
        const doc = await task.promise;
        if (alive) setCount(doc.numPages);
        for (let n = 1; n <= Math.min(doc.numPages, 60) && alive; n++) {
          const page = await doc.getPage(n);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: 1400 / base.width });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext("2d");
          if (!ctx) break;
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
          if (!blob) break;
          urls.push(URL.createObjectURL(blob));
          if (alive) setPages([...urls]);
        }
        void task.destroy();
      } catch { if (alive) setPages((p) => p ?? null); }
    })();
    return () => { alive = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [f.id]);
  if (pages === null) return <Unreadable f={f} />;
  if (!pages) return <Spinner size={16} style={{ color: "#fff" }} />;
  return (
    <div className="viewer-scroll">
      {pages.map((u, i) => <img key={i} src={u} alt={`Página ${i + 1}`} className="viewer-page" />)}
      {count > 60 && pages.length >= 60 && <button type="button" className="pill-btn t-small semibold" style={{ alignSelf: "center" }} onClick={() => void openOutside(f)}>Ver as outras {count - 60} páginas no app padrão</button>}
    </div>
  );
}

/** Plain text (a .txt, .md, .csv, .json) as it is. */
function TextFile({ f }: { f: FileRow }) {
  const [text, setText] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void fileBytes(f).then((d) => { if (alive) setText(d ? new TextDecoder().decode(d.slice(0, 512 * 1024)) : null); });
    return () => { alive = false; };
  }, [f.id]);
  if (text === null) return <Unreadable f={f} />;
  if (text === undefined) return <Spinner size={16} style={{ color: "#fff" }} />;
  return <pre className="viewer-text selectable">{text}</pre>;
}

// ── albums ─────────────────────────────────────────────────────────────────

/** Photos and videos sent one after another: one album, up to four squares, "+N" on the last; a click opens that one. */
export function MediaAlbum({ files }: { files: FileRow[] }) {
  const shown = files.slice(0, 4);
  return (
    <div className="media-album">
      {shown.map((f, i) => {
        const more = i === 3 && files.length > 4;
        return (
          <button key={f.id} type="button" className="album-cell" onClick={() => viewFile(f)} aria-label={more ? `Mais ${files.length - 3} fotos e vídeos. Abrir` : `${f.name}. Abrir`}>
            <AlbumThumb f={f} />
            {more && <span className="album-more">+{files.length - 4}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A preview to approve (botd show_preview, Alex 01/11): the pieces numbered in a grid, like Grok Bot's carousel, the
 *  caption under it and Baixar to keep them all (PreviewGallery on the Mac). The question's buttons come after it. */
export function PreviewGallery({ title, files, caption }: { title: string; files: FileRow[]; caption?: string | null }) {
  const [expanded, setExpanded] = useState(false);
  const save = async () => {
    const home = await native.files.home();
    const sep = home.includes("\\") ? "\\" : "/";
    const base = `${home}${sep}Downloads${sep}${title.replace(/[\\/:*?"<>|]/g, "-")}`;
    let folder = base;
    for (let n = 2; await native.files.exists(folder); n++) folder = `${base} ${n}`;
    await native.files.mkdir(folder);
    for (const [i, f] of files.entries()) if (f.local_path && await native.files.exists(f.local_path)) await native.files.copy(f.local_path, `${folder}${sep}${String(i + 1).padStart(2, "0")} ${f.name}`);
    await native.files.reveal(folder);
  };
  return (
    <div className="col preview-gallery" style={{ gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
        <span className="t-small" style={{ fontWeight: 500, color: "var(--text-subtle)" }}>{title}</span>
        <Button variant="ghost" size="sm" onClick={() => void save()} title={`Salva as ${files.length} peças numa pasta em Downloads`}>Baixar</Button>
      </div>
      <div className="preview-grid" style={{ gridTemplateColumns: `repeat(${Math.min(3, Math.max(files.length, 1))}, 116px)` }}>
        {files.map((f, i) => (
          <button key={f.id} type="button" className="album-cell" onClick={() => viewFile(f)} aria-label={`Peça ${i + 1} de ${files.length}: ${f.name}. Abrir`}>
            <AlbumThumb f={f} />
            <span className="preview-number">{i + 1}</span>
          </button>
        ))}
      </div>
      {caption ? (
        <div className="col" style={{ gap: 2, maxWidth: 354 }}>
          <span className="t-small selectable" style={expanded ? undefined : { display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{caption}</span>
          {caption.length > 180 && <button type="button" className="t-small" style={{ alignSelf: "flex-start", padding: 0, background: "none", border: 0, color: "var(--text-subtle)", cursor: "pointer" }} onClick={() => setExpanded(!expanded)}>{expanded ? "Ver menos" : "Ver mais"}</button>}
        </div>
      ) : null}
    </div>
  );
}

/** One square: the picture (or the video's first frame, with ▶) filling it. */
function AlbumThumb({ f }: { f: FileRow }) {
  const url = useFileURL(f);
  const video = isVideo(f);
  if (!url) return url === null ? <Glyph name={video ? "play.fill" : "photo"} size={18} color="var(--text-muted)" /> : <Spinner size={12} />;
  return <>
    {video ? <video src={`${url}#t=0.1`} preload="metadata" muted /> : <img src={url} alt="" />}
    {video && <span className="video-play" style={{ width: 38, height: 38 }}><Glyph name="play.fill" size={16} weight="bold" color="#fff" /></span>}
  </>;
}

// ── "Fotos e arquivos" ─────────────────────────────────────────────────────

/** A chat's photos and videos in a grid, then its files, newest first; a click opens one in the viewer. */
export function ConversationMedia({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const version = useApp((s) => s.version);
  const all = useMemo(() => mediaOf(useApp.getState(), conversationId), [conversationId, version]);
  const visual = all.filter(isMedia), docs = all.filter((f) => !isMedia(f));
  const open = (f: FileRow) => { onClose(); viewFile(f); };
  return (
    <OverlaySheet width={640} height={560} onClose={onClose} padding={20}>
      <div className="col" style={{ gap: 16, height: "100%" }}>
        <span className="t-title" style={{ paddingRight: 36 }}>Fotos e arquivos</span>
        <div className="col" style={{ gap: 16, overflowY: "auto", flex: 1, minHeight: 0 }}>
          {!all.length && <span className="t-small muted" style={{ paddingTop: 24 }}>Nenhuma foto nem arquivo nesta conversa ainda.</span>}
          {visual.length > 0 && <>
            <span className="t-small semibold muted">Fotos e vídeos</span>
            <div className="media-grid">
              {visual.map((f) => <button key={f.id} type="button" className="media-cell" aria-label={`${f.name}. Abrir`} onClick={() => open(f)}><AlbumThumb f={f} /></button>)}
            </div>
          </>}
          {docs.length > 0 && <>
            <span className="t-small semibold muted">Arquivos</span>
            <div className="col" style={{ gap: 6 }}>{docs.map((f) => <FileCard key={f.id} f={f} onOpen={() => open(f)} />)}</div>
          </>}
        </div>
      </div>
    </OverlaySheet>
  );
}
