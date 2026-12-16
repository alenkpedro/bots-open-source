// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The page on its own (BotKitUI Pages.swift PageView, BotMac PagesModel.swift PageScreen): Ler and Editar, the
// versions, "Pedir mudança", and the notice when the Bot updated it while you were editing. The Mac opens it in its
// own window; here it's a window inside the window, over the app (one page at a time; opening another replaces it).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import {
  useApp, showMenu, loadPage, loadPageVersions, savePage, askAboutPage, keepPageUpdated, stopUpdatingPage, deletePage,
  restorePage, dropPageEdit, mergePageEdit, errorText, select, pageAssist,
} from "../../lib/store.ts";
import { pageVersionList } from "../../lib/derive.ts";
import { pageKeeps, pageLink, pageWhen, type PageInfo, type PageVersionItem } from "../../lib/pages.ts";
import { native } from "../../lib/native.ts";
import { Button, Confirm, Dialog, Popover, Segmented, Spinner, TextField, useEscape } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { BotAvatar } from "../../ui/Avatar.tsx";
import { pageBody, pageDocument } from "./pageDocument.ts";
import { currentPageVars, lightPageVars, pageAccent } from "./look.ts";
import { SelectionAnswer, SelectionBar } from "./SelectionBar.tsx";
import {
  barPlacement, readSelection, readSpot, selectionRewrites, selectionWire,
  type PageSelection, type PageSpot, type SelectionAction, type SelectionPhase,
} from "../../lib/pagesExtra.ts";
import { pageTeam } from "./pageTeam.ts";
import { routineWords, usePageInfo } from "./usePage.ts";
import { FileText } from "lucide-react";
import "./pages.css";

/** Mount once in the main layout: opens the page asked for in openPageId (a card's Abrir, a page's link) and clears it. */
export function PageHost() {
  const asked = useApp((s) => s.openPageId);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { if (asked) { setId(asked); useApp.setState({ openPageId: null }); } }, [asked]);
  if (!id) return null;
  return <PageScreen key={id} id={id} onClose={() => setId(null)} />;
}

/** The page wired to the app (PageScreen): its text and versions loaded, the actions in the store. */
export function PageScreen({ id, onClose }: { id: string; onClose: () => void }) {
  /** An older version picked in Versões (null: the current one). */
  const [shown, setShown] = useState<number | null>(null);
  const title = useApp((s) => s.pages[id]?.title ?? "Página");
  const page = usePageInfo(id, title, shown);
  const latest = useApp((s) => s.pages[id]?.version ?? page.version);
  const rows = useApp((s) => s.pageVersions[id]);
  const bots = useApp((s) => s.bots);
  const versions = useMemo(() => pageVersionList(useApp.getState(), id), [rows, bots, id]);
  const conflict = useApp((s) => !!s.pageConflicts[id]);
  const offline = useApp((s) => s.connection.kind !== "live");
  useEffect(() => { void loadPage(id); void loadPageVersions(id); }, [id]);
  // A version gone from the list (a new one came, an old one was picked): back to the current.
  useEffect(() => { if (shown != null && shown === latest) setShown(null); }, [shown, latest]);
  return (
    <PageView page={page} latest={latest} versions={versions} conflict={conflict} offline={offline} onClose={onClose}
      pickVersion={(n) => setShown(n === latest ? null : n)}
      restore={(n) => { restorePage(id, n); setShown(null); }}
      remove={() => { void deletePage(id); onClose(); }} />
  );
}

function PageView({ page, latest, versions, conflict, offline, onClose, pickVersion, restore, remove }: {
  page: PageInfo; latest: number; versions: PageVersionItem[]; conflict: boolean; offline: boolean; onClose: () => void;
  pickVersion: (n: number) => void; restore: (n: number) => void; remove: () => void;
}) {
  const dark = useApp((s) => s.dark);
  const frame = useRef<HTMLIFrameElement>(null);
  const [editing, setEditing] = useState(false);
  const [request, setRequest] = useState("");
  const [saving, setSaving] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [askLink, setAskLink] = useState(false);
  const [versionMenu, setVersionMenu] = useState<DOMRect | null>(null);
  const [exporting, setExporting] = useState(false);
  // Ctrl+F: the find bar over the page (the page itself looks, inside its frame: pageDocument.ts find).
  const [finding, setFinding] = useState(false);
  const [findText, setFindText] = useState("");
  const [findResult, setFindResult] = useState<{ found: boolean; count: number } | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  /** The version your edit is made on: it moves with your own saves, not with the Bot's update that came in meanwhile (that one is the conflict the store spots). */
  const base = useRef(page.version);
  const closing = useRef(false);
  /** Leaving Editar with something unsaved: Ler comes once it's saved (reloading the page first would lose it). */
  const leaving = useRef(false);
  const old = page.version < latest;
  /** Editing doesn't wait for the Bot anymore: you write together (his update comes in live). */
  const canEdit = !offline && (page.state.kind === "ready" || page.state.kind === "updating") && !old;
  const routine = routineWords(page.routine);
  const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ page: 1, ...m }, "*");

  // ── the bar under a selected passage (Pages.swift, SelectionBar.swift): shown as soon as there's one, while reading ──
  const [picked, setPicked] = useState<PageSelection | null>(null);
  const [spot, setSpot] = useState<PageSpot | null>(null);
  const [barPhase, setBarPhase] = useState<SelectionPhase>({ kind: "idle" });
  const [barDraft, setBarDraft] = useState("");
  const [barAnswer, setBarAnswer] = useState("");
  const [barAction, setBarAction] = useState<SelectionAction | null>(null);
  const [barSize, setBarSize] = useState<{ w: number; h: number } | null>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const body = useRef<HTMLDivElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const barJob = useRef<AbortController | null>(null);
  const barNow = useRef({ phase: barPhase, picked, action: barAction });
  barNow.current = { phase: barPhase, picked, action: barAction };
  const canAssist = !editing && !offline && !old && page.state.kind !== "writing";
  /** `reset`: also takes the passage's mark and selection off the page (Descartar, Fechar, Esc). */
  const closeBar = (reset = true) => {
    barJob.current?.abort(); barJob.current = null;
    if (reset) post({ assist: "clear" });
    setBarPhase({ kind: "idle" }); setBarAnswer(""); setBarDraft(""); setBarAction(null);
    setPicked(null); setSpot(null);
  };
  /** Asks the page's Bot; a rewrite streams into the passage's mark, an explanation under the bar. */
  const runBar = (action: SelectionAction) => {
    const sel = barNow.current.picked;
    if (!sel || !canAssist) return;
    barJob.current?.abort();
    const job = new AbortController();
    barJob.current = job;
    const rewrites = selectionRewrites(action);
    setBarAction(action); setBarAnswer(""); setBarDraft("");
    if (rewrites) post({ assist: "begin" });
    setBarPhase({ kind: "running", action });
    pageAssist(page.id, { ...selectionWire(action), selection: sel.text, paragraph: sel.paragraph },
      (text) => { setBarAnswer(text); if (rewrites) post({ assist: "stream", text }); }, job.signal)
      .then(() => { if (job.signal.aborted) return; if (rewrites) post({ assist: "done" }); setBarPhase({ kind: "result", action }); })
      .catch((e) => {
        if (job.signal.aborted) return;
        if (rewrites) post({ assist: "discard" });
        setBarPhase({ kind: "failed", why: errorText(e) });
      });
  };
  const stopBar = () => {
    barJob.current?.abort(); barJob.current = null;
    if (barNow.current.action && selectionRewrites(barNow.current.action)) post({ assist: "discard" });
    setBarPhase({ kind: "idle" }); setBarAnswer("");
  };
  /** Manter: the passage as the Bot wrote it, saved as your edit (the page's script posts the whole page). */
  const keepBar = () => { post({ assist: "keep" }); closeBar(false); };
  /** A failed rewrite put the passage back; a done one keeps its mark and writes into it again. */
  const retryBar = () => { const a = barNow.current.action; if (a) runBar(a); };
  const escBar = () => { if (barNow.current.phase.kind === "running") stopBar(); else closeBar(); };
  /** The page's word about its selection: while the Bot writes into the passage, or its words wait for Manter, it isn't asked. */
  const onSelection = (sel: PageSelection | null) => {
    const ph = barNow.current.phase;
    if (ph.kind === "running" || (ph.kind === "result" && selectionRewrites(ph.action))) return;
    if (!sel) { closeBar(false); return; }
    setPicked(sel); setSpot(sel.spot);
  };
  const barMsg = useRef({ onSelection, escBar });
  barMsg.current = { onSelection, escBar };

  const mode = editing && canEdit ? "edit" : "read";
  const vars = currentPageVars(page.botSeed, dark);
  const document = useMemo(() => pageDocument(page, mode, vars), [page.html, page.title, page.bot, page.updatedAt, mode, vars]);
  // While you edit, a new version (yours just saved, or the Bot's) doesn't reload the page under your cursor: it comes
  // in by apply(), and the whole shows when you go back to Ler.
  const [loaded, setLoaded] = useState(document);
  useEffect(() => {
    const isEdit = (d: string) => d.includes("<main contenteditable");
    if (editing && isEdit(loaded) && isEdit(document)) return;
    setLoaded(document);
  }, [document]);
  // A new version reloads the page: the passage and its mark go with the old one.
  useEffect(() => { closeBar(false); }, [loaded, editing]);
  // The bar's room: the page's box, and the bar's own size once drawn.
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setArea({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = floating.current;
    if (!el) { if (barSize) setBarSize(null); return; }
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!barSize || barSize.w !== w || barSize.h !== h) setBarSize({ w, h });
  });

  useEffect(() => {
    setSaving(false);
    // The Bot's version while you edit: it comes into the editor (your blocks stay yours), and your next save goes on top of it.
    if (editing && !page.byYou) post({ apply: pageBody(page.html, true) });
    base.current = page.version;
  }, [page.version]);
  useEffect(() => { if (!editing) base.current = page.version; }, [editing]);
  // Deleted while you edited: back to reading (there's nothing to save into).
  useEffect(() => { if (page.state.kind === "deleted" && editing) setEditing(false); }, [page.state.kind]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); setFinding(true); setTimeout(() => findInput.current?.select(), 0); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const findGo = (text: string, back = false) => post({ find: text, back });
  const closeFind = () => { setFinding(false); setFindResult(null); post({ find: "" }); };

  // The page's messages: links go out, your edit is saved, the link's address is asked here.
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.page !== 1) return;
      const d = e.data as { save?: string; dirty?: boolean; link?: string; askLink?: boolean; found?: boolean; count?: number; findKey?: number; chat?: string; selection?: unknown; spot?: unknown; esc?: number };
      // The bar under a passage: {selection: false} when it's gone, {selection: {text, paragraph, spot}}, {spot} as it moves.
      if ("selection" in d) barMsg.current.onSelection(readSelection(d.selection));
      if (d.spot) { const sp = readSpot(d.spot); if (sp) setSpot(sp); }
      if (d.esc) barMsg.current.escBar();
      if (typeof d.found === "boolean") setFindResult({ found: d.found, count: d.count ?? 0 });
      if (d.findKey) { setFinding(true); setTimeout(() => findInput.current?.select(), 0); }
      if (typeof d.save === "string") {
        setSaving(true); setUnsaved(false);
        void savePage(page.id, d.save, base.current);
        if (closing.current) onClose();
        if (leaving.current) { leaving.current = false; setEditing(false); }
      }
      if (d.dirty) setUnsaved(true);
      if (typeof d.link === "string" && /^(https?|mailto):/i.test(d.link)) void native.files.openExternal(d.link);
      if (d.askLink) setAskLink(true);
      // "Abrir" on a line of the team's blocks: that chat, behind the page.
      if (typeof d.chat === "string" && useApp.getState().conversations[d.chat]) { select(d.chat); onClose(); }
    };
    window.addEventListener("message", h);
    return () => window.removeEventListener("message", h);
  }, [page.id, onClose]);

  // The team into the page's data-team blocks and live pieces (pageTeam.ts), again whenever it changes.
  const teamSent = useRef("");
  const sendTeam = (force = false) => {
    const s = useApp.getState(), t = pageTeam(s, s.dark), json = JSON.stringify(t);
    if (!force && json === teamSent.current) return;
    teamSent.current = json; post({ team: t });
  };
  useEffect(() => {
    let timer = 0;
    const off = useApp.subscribe(() => { clearTimeout(timer); timer = window.setTimeout(() => sendTeam(), 300); });
    return () => { off(); clearTimeout(timer); };
  }, []);

  /** Saves what wasn't saved yet before closing (it can't be sent once the page is gone). */
  const close = () => {
    if (!unsaved) { onClose(); return; }
    closing.current = true;
    post({ flush: true });
    setTimeout(onClose, 1500);
  };
  useEscape(confirmDelete || confirmRestore || askLink || versionMenu ? null : close);
  // Over the page's own: Esc stops the Bot, or closes the bar.
  useEscape(picked && canAssist && !(confirmDelete || confirmRestore || askLink || versionMenu) ? escBar : null);

  const setMode = (on: boolean) => {
    if (on || !unsaved) { leaving.current = false; setEditing(on); return; }
    leaving.current = true;
    post({ flush: true });
    setTimeout(() => { if (leaving.current) { leaving.current = false; setEditing(false); } }, 1500);
  };
  const send = () => {
    const text = request.trim();
    if (!text) return;
    void askAboutPage(page.id, text); setRequest("");
  };
  const exportPDF = async () => {
    setExporting(true);
    try {
      const bytes = await native.call<Uint8Array | null>("pages:pdf", pageDocument(page, "print", lightPageVars(page.botSeed))).catch(() => null);
      if (!bytes) { useApp.setState({ lastError: "Não deu para gerar o PDF da página." }); return; }
      try { await native.files.saveAs({ defaultName: page.title.replace(/[/\\]/g, "-") + ".pdf", content: bytes, extensions: ["pdf"] }); }
      catch (e) { useApp.setState({ lastError: `O PDF não foi salvo: ${errorText(e)}` }); }
    } finally { setExporting(false); }
  };
  const more = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    showMenu([
      { kind: "item", icon: "link", title: "Copiar link", action: () => void native.files.clipboardWrite(pageLink(page.id)) },
      { kind: "item", icon: "arrow.triangle.2.circlepath", title: routine ? pageKeeps(routine) : "Manter atualizada…", action: () => keepPageUpdated(page.id) },
      ...(routine ? [{ kind: "item" as const, icon: "pause.circle", title: "Parar de atualizar", action: () => stopUpdatingPage(page.id) }] : []),
      { kind: "divider" },
      { kind: "item", icon: "trash", title: "Apagar página", destructive: true, action: () => setConfirmDelete(true) },
    ], { x: r.right - 200, y: r.bottom });
  };

  const askPlaceholder = offline ? "Sem conexão" : `Pedir mudança ao ${page.bot}… (ex.: "põe um gráfico das últimas 4 semanas")`;
  const editHelp = offline ? "Sem conexão" : page.state.kind === "updating" ? `O ${page.bot} está atualizando a página` : undefined;

  return createPortal(
    <div className="page-dim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="page-window" role="dialog" aria-label={page.title}>
        <div className="page-header">
          <BotAvatar seed={page.botSeed} size={20} badge={false} />
          <span className="t-body page-header-title one-line">{page.title}</span>
          <span className="t-small muted one-line" style={{ flexShrink: 0 }}>
            {editing ? (saving ? "· salvando…" : "· editando") : `· atualizada ${pageWhen(new Date(page.updatedAt))}`}
          </span>
          <span className="grow" />
          {page.state.kind === "updating"
            ? <span className="page-chip"><Spinner size={9} />{`${page.bot} mexendo junto`}</span>
            : routine ? <span className="page-chip"><span className="page-dot" />{routine}</span> : null}
          <button type="button" className="page-version-btn" disabled={versions.length === 0}
            onClick={(e) => setVersionMenu((e.currentTarget as HTMLElement).getBoundingClientRect())}>{`Versão ${page.version}`}</button>
          <span title={editHelp} style={!canEdit && !editing ? { opacity: 0.45, pointerEvents: "none" } : undefined}>
            <Segmented options={[{ id: "read", title: "Ler" }, { id: "edit", title: "Editar" }]} value={editing && canEdit ? "edit" : "read"} onChange={(v) => setMode(v === "edit")} />
          </span>
          <Button size="sm" variant="secondary" loading={exporting} onClick={() => void exportPDF()}>
            <span className="row" style={{ gap: 4 }}><FileText size={13} strokeWidth={1.75} aria-hidden />Exportar PDF</span>
          </Button>
          <button type="button" className="icon-btn" aria-label="Mais" title="Mais" style={{ width: 28, height: 28 }} onClick={more}><Icon name="ellipsis" size={14} weight="medium" /></button>
          <button type="button" className="icon-btn" aria-label="Fechar" title="Fechar" style={{ width: 28, height: 28 }} onClick={close}><Icon name="xmark" size={13} weight="semibold" /></button>
        </div>
        {conflict && (
          <div className="page-notice conflict">
            <Icon name="exclamationmark.circle.fill" size={15} color="var(--warning)" />
            <span className="t-small grow">{`${page.bot} atualizou enquanto você editava. O seu texto ficou.`}</span>
            <Button size="sm" variant="ghost" onClick={() => dropPageEdit(page.id)}>Ver as dele</Button>
            <Button size="sm" variant="primary" onClick={() => mergePageEdit(page.id)}>Juntar</Button>
          </div>
        )}
        {old && (
          <div className="page-notice old">
            <Icon name="clock.arrow.circlepath" size={15} color="var(--text-muted)" />
            <span className="t-small grow">{`Você está vendo a versão ${page.version}.`}</span>
            <Button size="sm" variant="ghost" onClick={() => pickVersion(latest)}>Ver a atual</Button>
            <Button size="sm" variant="secondary" disabled={offline} onClick={() => setConfirmRestore(true)}>Voltar a esta versão…</Button>
          </div>
        )}
        <div className="page-body" ref={body}>
          <iframe ref={frame} sandbox="allow-scripts" srcDoc={loaded} title={page.title} onLoad={() => sendTeam(true)} />
          {finding && (
            <div className="page-find" role="search">
              <Icon name="magnifyingglass" size={12} weight="medium" color="var(--text-subtle)" />
              <input ref={findInput} autoFocus value={findText} placeholder="Buscar na página" aria-label="Buscar na página"
                onChange={(e) => { setFindText(e.target.value); findGo(e.target.value); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); findGo(findText, e.shiftKey); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFind(); } }} />
              {findText && findResult && <span className="t-caption muted">{findResult.found ? `${findResult.count}` : "Não achei"}</span>}
              <button type="button" className="icon-btn" aria-label="Anterior" title="Anterior" onClick={() => findGo(findText, true)}><Icon name="chevron.up" size={12} /></button>
              <button type="button" className="icon-btn" aria-label="Próximo" title="Próximo" onClick={() => findGo(findText)}><Icon name="chevron.down" size={12} /></button>
              <button type="button" className="icon-btn" aria-label="Fechar busca" title="Fechar busca" onClick={closeFind}><Icon name="xmark" size={11} weight="semibold" /></button>
            </div>
          )}
          {picked && spot && canAssist && (() => {
            // Under the passage's last line, centred on it, kept inside the page; above it when there's no room below.
            const at = barPlacement(spot, barSize ?? { w: 0, h: 0 }, area);
            const bar = <SelectionBar key="bar" phase={barPhase} draft={barDraft} setDraft={setBarDraft} onAction={runBar} onKeep={keepBar}
              onDiscard={() => closeBar()} onRetry={retryBar} onStop={stopBar} onClose={() => closeBar()} />;
            const answer = barAction?.kind === "explain" && (barAnswer || barPhase.kind === "result")
              ? <SelectionAnswer key="answer" text={barAnswer} working={barPhase.kind === "running"} /> : null;
            return (
              <div ref={floating} className="sel-float"
                style={{ left: at.x, top: at.y, opacity: at.shown && barSize ? 1 : 0, pointerEvents: at.shown ? undefined : "none",
                  ["--sel-accent" as string]: pageAccent(page.botSeed, dark), ["--sel-on-accent" as string]: "#FFFFFF" } as CSSProperties}>
                {at.fits ? <>{bar}{answer}</> : <>{answer}{bar}</>}
              </div>
            );
          })()}
          {!editing && (
            <div className="page-ask">
              <div className="page-ask-field">
                <textarea rows={1} value={request} placeholder={askPlaceholder} aria-label={askPlaceholder} disabled={offline || page.state.kind !== "ready"}
                  onChange={(e) => setRequest(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
                <button type="button" className="page-ask-send" aria-label="Enviar" title="Enviar" disabled={!request.trim() || offline || page.state.kind !== "ready"} onClick={send}>
                  <Icon name="arrow.up" size={15} weight="semibold" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {versionMenu && (
        <Popover anchor={versionMenu} onClose={() => setVersionMenu(null)} align="end">
          <div className="menu-card page-menu">
            {[...versions].sort((a, b) => b.number - a.number).map((v) => (
              <button key={v.number} type="button" className="menu-row" style={{ height: "auto", padding: "5px 8px", alignItems: "flex-start" }}
                onClick={() => { setVersionMenu(null); pickVersion(v.number); }}>
                <span style={{ width: 22, display: "inline-flex", paddingTop: 2 }}>{v.number === page.version && <Icon name="checkmark" size={13} weight="semibold" />}</span>
                <span className="grow" style={{ textAlign: "left" }}>
                  <span className="t-small">{`Versão ${v.number}` + (v.number === latest ? " · atual" : "")}</span>
                  <span className="page-menu-row-detail">{`${v.author} · ${pageWhen(new Date(v.date))} · ${v.note}`}</span>
                </span>
              </button>
            ))}
          </div>
        </Popover>
      )}
      {confirmRestore && (
        <Confirm title={`Voltar à versão ${page.version}?`} message={`Ela vira a versão ${latest + 1}. A versão ${latest} continua na lista.`}
          confirm="Voltar a esta versão" onCancel={() => setConfirmRestore(false)} onConfirm={() => { setConfirmRestore(false); restore(page.version); }} />
      )}
      {confirmDelete && (
        <Confirm title="Apagar a página?" message={routine == null ? `O ${page.bot} não vai mais mexer nela.` : "A rotina que atualiza a página também para."}
          confirm="Apagar página" destructive onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); remove(); }} />
      )}
      {askLink && <LinkDialog onDone={(url) => { setAskLink(false); post({ cmd: "link", url }); }} />}
    </div>, window.document.body);
}

/** The editing bar's link: the address, asked here (a page in a frame can't ask). */
function LinkDialog({ onDone }: { onDone: (url: string) => void }) {
  const [url, setUrl] = useState("");
  return (
    <Dialog width={360} onClose={() => onDone("")}>
      <div className="col" style={{ gap: 10, padding: 20 }}>
        <div className="t-title">Link</div>
        <TextField value={url} onChange={setUrl} placeholder="https://" autoFocus onEnter={() => onDone(url.trim())} />
        <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
          <Button variant="secondary" onClick={() => onDone("")}>Cancelar</Button>
          <Button variant="primary" disabled={!url.trim()} onClick={() => onDone(url.trim())}>OK</Button>
        </div>
      </div>
    </Dialog>
  );
}
