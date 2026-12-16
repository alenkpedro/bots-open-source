// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Each connector's uses per day, the last 14 (oldest first), counted from its Bots' steps in the messages here
// (AppModel.connectorUses in ConnectorUse.swift): botd names a connector's steps "<its name>: <action>" (connectors.ts).
import type { ConnectorRow, MessageRow } from "../../lib/models.ts";

const slug = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function connectorUses(list: ConnectorRow[], messages: MessageRow[], days = 14, now = new Date()): Record<string, number[]> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const since = new Date(today); since.setDate(since.getDate() - (days - 1));
  const prefixes = list.map((c) => ({ id: c.id, prefix: c.provider === "google" ? "google:" : c.provider === "frameio" ? "frame.io" : slug(c.display_name).slice(0, 24).trim() + ":" }));
  const out: Record<string, number[]> = Object.fromEntries(list.map((c) => [c.id, Array(days).fill(0)]));
  for (const m of messages) {
    if (m.kind !== "status" || !Array.isArray(m.payload?.steps)) continue;
    const at = new Date(m.created_at);
    const day = Math.round((new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() - since.getTime()) / 86_400_000);
    if (day < 0 || day >= days) continue;
    for (const step of m.payload.steps as unknown[]) {
      if (typeof step !== "string") continue;
      const s = step.toLowerCase();
      for (const p of prefixes) if (s.startsWith(p.prefix) || (p.prefix === "frame.io" && s.includes("frame.io"))) out[p.id][day] += 1;
    }
  }
  return out;
}
