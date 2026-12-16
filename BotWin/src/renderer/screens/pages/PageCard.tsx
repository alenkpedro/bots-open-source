// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The page in the chat (BotKitUI Pages.swift PageCard and PageUpdateRow; ConversationView.swift's "widget" case):
// the top of the page as a picture, its name, Abrir and, with a routine on, the green "Atualiza toda segunda, 9h".
// Writing: a skeleton. Deleted: one line. An update is one line, not a second card.
import { useEffect, useState } from "react";
import type { MessageRow } from "../../lib/models.ts";
import { pageRef, pageAgo, pageKeeps, pageShortTitle, type PageInfo } from "../../lib/pages.ts";
import { useApp } from "../../lib/store.ts";
import { native } from "../../lib/native.ts";
import { Button, Spinner } from "../../ui/kit.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { pageDocument } from "./pageDocument.ts";
import { currentPageVars } from "./look.ts";
import { openPage, routineWords, usePageInfo } from "./usePage.ts";
import "./pages.css";

/** A page's message: its card, or "Atualizei …" when the Bot updated it. Or a page by id (a link, a list). */
export function PageCard(props: { m: MessageRow } | { id: string; title?: string }) {
  if ("m" in props) {
    const ref = pageRef(props.m);
    if (!ref) return null;
    if (ref.update) return <PageUpdateRow title={ref.title} version={ref.version} onOpen={() => openPage(ref.id)} />;
    return <PageCardFor id={ref.id} title={ref.title} />;
  }
  return <PageCardFor id={props.id} title={props.title ?? "Página"} />;
}

function PageCardFor({ id, title }: { id: string; title: string }) {
  const page = usePageInfo(id, title);
  if (page.state.kind === "deleted") {
    return (
      <div className="page-card deleted">
        <div className="t-body page-card-title muted one-line">{page.title}</div>
        <div className="t-small subtle">{["Página apagada", page.state.note].filter(Boolean).join(" · ")}</div>
      </div>
    );
  }
  const writing = page.state.kind === "writing";
  const routine = routineWords(page.routine);
  const open = () => { if (!writing) openPage(id); };
  return (
    <div className={`page-card${writing ? " writing" : ""}`} role={writing ? undefined : "button"} tabIndex={writing ? undefined : 0}
      aria-label={writing ? `${page.bot} está escrevendo a página ${page.title}` : `Página: ${page.title}`}
      onClick={open} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}>
      <div className="page-thumb" aria-hidden>
        {writing ? (
          <div className="page-skeleton">
            <div className="t-caption page-skeleton-by">{`${page.bot} · escrevendo`.toUpperCase()}</div>
            {[0.75, 0.95, 0.85, 0.6].map((w) => <div key={w} className="page-skeleton-line" style={{ width: `${w * 100}%` }} />)}
          </div>
        ) : <PageThumb page={page} />}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <div className="col grow" style={{ gap: 1, minWidth: 0 }}>
          <div className="t-body page-card-title one-line">{page.title}</div>
          {writing
            ? <div className="row t-small muted" style={{ gap: 4 }}><Spinner size={10} />Escrevendo a página…</div>
            : <div className="t-small muted one-line">{"Página · " + (page.state.kind === "updating" ? "atualizando…" : pageAgo(new Date(page.updatedAt)))}</div>}
        </div>
        {!writing && (
          <Button variant="primary" size="sm" onClick={(e) => { e.stopPropagation(); open(); }}>
            <span className="row" style={{ gap: 4 }}><Icon name="arrow.up.right" size={12} weight="semibold" />Abrir</span>
          </Button>
        )}
      </div>
      {routine && !writing && (
        <div className="row t-caption muted" style={{ gap: 4, fontWeight: 400 }}><span className="page-dot" />{pageKeeps(routine)}</div>
      )}
    </div>
  );
}

/** When the Bot updates a page, the chat gets this line: "Atualizei Semana 43 · v4  Ver o que mudou". */
export function PageUpdateRow({ title, version, onOpen }: { title: string; version: number; onOpen: () => void }) {
  return (
    <div className="page-update-row" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}>
      <Icon name="arrow.triangle.2.circlepath" size={11} weight="semibold" color="var(--success)" />
      <span className="t-small muted one-line grow">Atualizei <b className="semibold">{pageShortTitle(title)}</b> · v{version}</span>
      <button type="button" className="t-small page-link-btn" onClick={(e) => { e.stopPropagation(); onOpen(); }}>Ver o que mudou</button>
    </div>
  );
}

// ── the card's picture ─────────────────────────────────────────────────────

/** The picture's box (the card is 340 wide, 8 of padding each side). Fixed: nothing is measured, nothing re-made while the window resizes. */
const THUMB_W = 324, THUMB_H = 132;
/** Pictures already made, by page, version, theme and accent (null: it couldn't be made, the live page stands in). */
const shots = new Map<string, string | null>();
const asked = new Map<string, Promise<string | null>>();

/**
 * A picture of the page, made once by the main process' single hidden window (features/pages.ts), one page at a
 * time, and kept: a live page per card made again every time the chat opened cost the Mac most of a chat switch.
 */
function PageThumb({ page }: { page: PageInfo }) {
  const dark = useApp((s) => s.dark);
  const scale = Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)));
  const key = `${page.id}|v${page.version}|${page.updatedAt}|${dark}|${page.botSeed}|${scale}|${page.html.length}`;
  const [shot, setShot] = useState<string | null | undefined>(shots.get(key));
  useEffect(() => {
    if (shots.has(key)) { setShot(shots.get(key)); return; }
    let alive = true;
    let job = asked.get(key);
    if (!job) {
      // The page's html is made only when the picture is: building it on every redraw cost too.
      const html = pageDocument(page, "thumb", currentPageVars(page.botSeed, dark), scale);
      job = native.call<string | null>("pages:snapshot", html, THUMB_W * scale, THUMB_H * scale).catch(() => null);
      asked.set(key, job);
      void job.then((u) => { shots.set(key, u); asked.delete(key); });
    }
    void job.then((u) => { if (alive) setShot(u); });
    return () => { alive = false; };
  }, [key]);
  if (shot) return <img src={shot} alt="" width={THUMB_W} height={THUMB_H} draggable={false} />;
  if (shot === null) return <FallbackThumb page={page} dark={dark} />;
  return null;
}

/** When there's no picture: the page itself, in a frame where nothing runs or loads (as before the pictures). */
function FallbackThumb({ page, dark }: { page: PageInfo; dark: boolean }) {
  const [doc] = useState(() => pageDocument(page, "thumb", currentPageVars(page.botSeed, dark)));
  return <iframe sandbox="" srcDoc={doc} title="" tabIndex={-1} style={{ width: THUMB_W, height: THUMB_H, border: 0, pointerEvents: "none" }} />;
}
