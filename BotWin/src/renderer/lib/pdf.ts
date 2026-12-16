// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A PDF's first page as a picture, for the chat (ChatPDF in ChatImage.swift, where PDFKit's
// page.thumbnail does it). pdf.js loads only when the first PDF shows up, its worker off the page.
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export type PdfThumb = { url: string; pages: number };
const cache = new Map<string, Promise<PdfThumb | null>>();

/** The first page drawn into 480 × 600 (the card shows it at 240 × 300), and how many pages. Null when it isn't a PDF it can read. */
export function pdfThumb(id: string, data: () => Promise<Uint8Array | null>): Promise<PdfThumb | null> {
  let hit = cache.get(id);
  if (!hit) {
    hit = render(data).catch(() => null);
    cache.set(id, hit);
  }
  return hit;
}

async function render(data: () => Promise<Uint8Array | null>): Promise<PdfThumb | null> {
  const bytes = await data();
  if (!bytes) return null;
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  // pdf.js takes the buffer over to its worker: give it a copy, the caller may keep its own.
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(480 / base.width, 600 / base.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return blob ? { url: URL.createObjectURL(blob), pages: doc.numPages } : null;
  } finally {
    void task.destroy(); // its worker goes too
  }
}
