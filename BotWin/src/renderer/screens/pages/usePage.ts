// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A page as the card and the screen read it (derive.pageInfo), without a new object on every store change: the
// selector keeps only plain values (useShallow compares them), and the state is put back together here.
import { useEffect } from "react";
import { useDerived, useApp, loadPage } from "../../lib/store.ts";
import { pageInfo } from "../../lib/derive.ts";
import type { PageInfo, PageState } from "../../lib/pages.ts";
import { describeCron } from "../../lib/routineText.ts";

export function usePageInfo(id: string, title: string, version?: number | null): PageInfo {
  const flat = useDerived((s) => {
    const { state, ...rest } = pageInfo(s, id, title, version);
    // A page not here yet is dated "now": a new string on every read would never settle, so it's put in below.
    const dated = state.kind !== "writing" && !(state.kind === "deleted" && !s.pages[id]);
    return { ...rest, updatedAt: dated ? rest.updatedAt : "", kind: state.kind, note: state.kind === "deleted" ? state.note : null };
  });
  // Only the list was read (or nothing yet): the page's text, asked once (the store keeps a second ask out).
  const missing = useApp((s) => !s.pagesGone[id] && s.pages[id]?.html == null);
  const listed = useApp((s) => s.pages[id]?.version ?? 0);
  useEffect(() => { if (missing) void loadPage(id); }, [id, missing, listed]);
  const { kind, note, updatedAt, ...rest } = flat;
  const state: PageState = kind === "deleted" ? { kind, note } : { kind };
  return { ...rest, updatedAt: updatedAt || new Date().toISOString(), state };
}

/** "Toda segunda, 9h" from the routine's cron (null: no routine keeps it up to date). */
export const routineWords = (cron: string | null) => (cron ? describeCron(cron) : null);

/** Opens a page's screen (PageHost picks openPageId up). */
export const openPage = (id: string) => useApp.setState({ openPageId: id });
