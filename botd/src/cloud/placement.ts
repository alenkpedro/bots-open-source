// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Which cloud machine keeps whose computer (Bots na nuvem). The computers are containers, a few per
// machine (8 GB: 4 at most, 2 GB each with room for the machine itself). A person stays where they
// are (their logins and files are there); someone new goes where there's the most room.

export const DEFAULT_CAPACITY = Number(process.env.BOTS_COMPUTERS_PER_MACHINE ?? 4);

/** user id → machine id. */
export type Placement = Record<string, string>;

export function place(user: string, placement: Placement, machines: string[], capacity = DEFAULT_CAPACITY): string | null {
  const current = placement[user];
  if (current && machines.includes(current)) return current;
  const load = new Map(machines.map((m) => [m, 0]));
  for (const [u, m] of Object.entries(placement)) if (u !== user && load.has(m)) load.set(m, load.get(m)! + 1);
  const free = [...load.entries()].filter(([, n]) => n < capacity).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  return free[0]?.[0] ?? null;
}

/** A short, stable name for someone's containers and folders (their account id without dashes, 12 characters). */
export const shortId = (userId: string) => userId.replace(/-/g, "").toLowerCase().slice(0, 12);
