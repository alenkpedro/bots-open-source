// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Acting on many rows at once, with a pile and a real Desfazer (BotKitUI BulkSelection.swift; Bento's spec,
// approved by Alex 22/10). One piece for every list (memories, skills, routines, pages, the team board, chats,
// rules): the list says which actions it has; the selection, the pile and the undo are the same everywhere.
//
// Deleting is deferred: the rows leave the list at once, but the server is only asked when the notice goes (8 s,
// or its ✕). Desfazer just brings them back: nothing was deleted yet. Leaving the screen or quitting confirms
// (call finishBatch()). This is the logic only; a screen subscribes and draws it.

/** What happened to a batch, for the notice and for Desfazer. */
export interface BulkBatch<ID> {
  id: number;
  ids: ID[];
  /** "3 memórias apagadas", "2 Bots ocultos". */
  label: string;
  /** The first lines of the rows, for the cards of the pile. */
  titles: string[];
  /** Deferred delete: runs when the notice goes; returns the ones that failed (they come back). */
  commit: ((ids: ID[]) => Promise<ID[]>) | null;
  /** Already applied (hide, pause, move): Desfazer runs this. */
  revert: ((ids: ID[]) => void) | null;
}

export class BulkSelection<ID> {
  static readonly duration = 8_000;
  /** The circles are on (Selecionar, Ctrl+A, or a first Ctrl-click / drag). */
  active = false;
  selected = new Set<ID>();
  /** Rows waiting for their delete (hidden from the list until the notice goes). */
  pending = new Set<ID>();
  /** The notice on screen, if any. */
  batch: BulkBatch<ID> | null = null;
  /** How long the notice has left, 1 → 0 (the little bar). */
  left = 1;
  /** Rows put back by Desfazer, with their place in the return (for their entrance, 40 ms apart). */
  returning = new Map<ID, number>();
  /** The visible order, set by the list each time it draws (Shift-click ranges, drag selection). */
  order: ID[] = [];
  /** The error line after a failed delete ("Não deu para apagar 1"). */
  failure: string | null = null;

  private anchor: ID | null = null;
  private holdingNow = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private seq = 0;
  private listeners = new Set<() => void>();
  private now: () => number;
  private tickMs: number;
  /** `now` and `tickMs` are for tests (a fake clock; tickMs 0 runs no timer). */
  constructor(now: () => number = () => Date.now(), tickMs = 100) { this.now = now; this.tickMs = tickMs; }

  /** For a React hook: called after every change. */
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private changed() { for (const fn of this.listeners) fn(); }

  /** Paused while the pointer is on the notice (or a screen reader is on it). */
  get holding() { return this.holdingNow; }
  set holding(v: boolean) { this.holdingNow = v; if (!v) this.lastTick = this.now(); this.changed(); }

  // ── selecting ──
  isSelected(id: ID) { return this.selected.has(id); }
  toggle(id: ID) {
    this.active = true;
    if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id);
    this.anchor = id; this.changed();
  }
  /** Shift-click: everything between the last one picked and this one. */
  extend(to: ID) {
    this.active = true;
    const i = this.anchor === null ? -1 : this.order.indexOf(this.anchor), j = this.order.indexOf(to);
    if (i < 0 || j < 0) { this.toggle(to); return; }
    for (let k = Math.min(i, j); k <= Math.max(i, j); k++) this.selected.add(this.order[k]);
    this.changed();
  }
  selectAll() { this.active = true; this.selected = new Set(this.order); this.changed(); }
  start(ids: Iterable<ID> = []) { this.active = true; this.selected = new Set(ids); this.changed(); }
  clear() { this.selected = new Set(); this.active = false; this.anchor = null; this.changed(); }
  /** What the list shows: without the rows waiting for their delete. */
  visible<T extends { id: ID }>(items: T[]): T[] { return items.filter((x) => !this.pending.has(x.id)); }

  // ── acting ──
  /** Deferred delete of the selected rows (or `ids`): gone from the list now, deleted when the notice goes. */
  delete(o: { ids?: ID[]; label: string; titles: string[]; commit: (ids: ID[]) => Promise<ID[]> }) {
    const ids = o.ids ?? this.order.filter((x) => this.selected.has(x));
    if (!ids.length) return;
    this.finishBatch(); // a notice already up: its delete happens now
    for (const id of ids) this.pending.add(id);
    this.clear();
    this.show({ id: ++this.seq, ids, label: o.label, titles: o.titles, commit: o.commit, revert: null });
  }
  /** An action already done (hide, pause, move): the notice offers to put it back. */
  applied(o: { ids?: ID[]; label: string; titles: string[]; revert: (ids: ID[]) => void }) {
    const ids = o.ids ?? this.order.filter((x) => this.selected.has(x));
    if (!ids.length) return;
    this.finishBatch();
    this.clear();
    this.show({ id: ++this.seq, ids, label: o.label, titles: o.titles, commit: null, revert: o.revert });
  }
  /** Desfazer: the rows come back to their places (nothing was deleted yet), or the action is reverted. */
  undo() {
    const b = this.batch;
    if (!b) return;
    this.stopClock(); this.batch = null;
    if (b.revert) { b.revert(b.ids); this.changed(); return; }
    b.ids.forEach((id, i) => { this.returning.set(id, i); this.pending.delete(id); });
    this.changed();
    setTimeout(() => { this.returning = new Map(); this.changed(); }, 400 + 40 * b.ids.length);
  }
  /** The ✕, the end of the 8 s, leaving the screen: the delete happens now. Resolves once it's done. */
  async finishBatch(): Promise<void> {
    const b = this.batch;
    if (!b) return;
    this.stopClock(); this.batch = null; this.changed();
    if (!b.commit) return;
    const failed = await b.commit(b.ids).catch(() => b.ids);
    for (const id of b.ids) this.pending.delete(id);
    if (failed.length) {
      this.failure = `Não deu para apagar ${failed.length}`;
      setTimeout(() => { this.failure = null; this.changed(); }, 4000);
    }
    this.changed();
  }
  /** Moves the notice's clock along (the timer calls it; tests call it by hand). */
  tick() {
    if (!this.batch) return;
    const now = this.now();
    if (!this.holdingNow) this.left -= (now - this.lastTick) / BulkSelection.duration;
    this.lastTick = now;
    if (this.left <= 0) void this.finishBatch(); else this.changed();
  }
  private show(b: BulkBatch<ID>) {
    this.batch = b; this.left = 1; this.lastTick = this.now(); this.failure = null;
    this.stopClock();
    if (this.tickMs > 0) this.timer = setInterval(() => this.tick(), this.tickMs);
    this.changed();
  }
  private stopClock() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }
}
