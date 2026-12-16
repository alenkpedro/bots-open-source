// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// An app's logo from its domain (AppLogo.swift): apple-touch-icon, then Google's favicon service,
// cached in memory; a neutral tile when nothing loads. Corner radius 24% of the size.
import { useEffect, useState } from "react";
import { Icon } from "./Icon.tsx";

const GOOGLE: Record<string, string> = {
  "drive.google.com": "https://ssl.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png",
  "calendar.google.com": "https://ssl.gstatic.com/calendar/images/dynamiclogo_2020q4/calendar_31_2x.png",
  "mail.google.com": "https://ssl.gstatic.com/ui/v1/icons/mail/rfr/gmail.ico",
  "google.com": "https://www.google.com/favicon.ico",
};
const cache = new Map<string, string | null>();

function candidates(domain: string) {
  if (GOOGLE[domain]) return [GOOGLE[domain]];
  return [`https://${domain}/apple-touch-icon.png`, `https://www.google.com/s2/favicons?domain=${domain}&sz=128`];
}

export function AppLogo({ domain, size, fallback = "app" }: { domain: string | null | undefined; size: number; fallback?: string }) {
  const [src, setSrc] = useState<string | null>(domain ? cache.get(domain) ?? null : null);
  useEffect(() => {
    if (!domain || cache.has(domain)) { setSrc(domain ? cache.get(domain) ?? null : null); return; }
    let alive = true;
    (async () => {
      for (const url of candidates(domain)) {
        const ok = await new Promise<boolean>((res) => { const img = new Image(); img.onload = () => res(img.naturalWidth >= 16); img.onerror = () => res(false); img.src = url; });
        if (ok) { cache.set(domain, url); if (alive) setSrc(url); return; }
      }
      cache.set(domain, null);
    })();
    return () => { alive = false; };
  }, [domain]);
  const r = size * 0.24;
  if (!src) return <span style={{ width: size, height: size, borderRadius: r, background: "var(--surface-2)", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name={fallback} size={size * 0.55} color="var(--text-muted)" /></span>;
  return <img src={src} alt="" width={size} height={size} style={{ borderRadius: r, objectFit: "cover", flexShrink: 0, display: "block" }} />;
}
