// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A page a Bot made, in one file: the pictures, stylesheets and fonts it points to next to it go inside it.
// Its kept version (keepVersion) lives in a folder of its own, so "assets/x.png" led nowhere and the page
// opened without a single picture (Iago's abas.html, Alex 26/10). One file also opens on the iPhone and the PC.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, resolve } from "node:path";

const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
};
/** What goes inside at most (the rest stays a link): a page with a video folder next to it isn't copied whole. */
export const BUNDLE_MAX_BYTES = 25 * 1024 * 1024;

const local = (ref: string) => !!ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);

/** The page with what it uses from its folder inside it. */
export function selfContainedHtml(html: string, dir: string, max = BUNDLE_MAX_BYTES): string {
  let used = 0;
  const read = (ref: string, from: string): { path: string; data: Buffer } | null => {
    const clean = decodeURIComponent(ref.split(/[?#]/)[0]);
    const path = isAbsolute(clean) ? clean : resolve(from, clean);
    const st = existsSync(path) ? statSync(path) : null;
    if (!st?.isFile() || used + st.size > max) return null;
    used += st.size;
    return { path, data: readFileSync(path) };
  };
  const dataURI = (ref: string, from: string) => {
    const type = TYPES[extname(ref.split(/[?#]/)[0]).toLowerCase()];
    if (!local(ref) || !type) return null;
    const file = read(ref, from);
    return file && `data:${type};base64,${file.data.toString("base64")}`;
  };
  // url(...) in CSS, relative to the stylesheet's own folder.
  const css = (text: string, from: string) => text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q: string, ref: string) => {
    const uri = dataURI(ref.trim(), from);
    return uri ? `url(${q}${uri}${q})` : all;
  });
  let out = html.replace(/<link\b[^>]*>/gi, (tag) => {
    if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
    const href = /\bhref\s*=\s*(["'])(.*?)\1/i.exec(tag)?.[2];
    if (!href || !local(href) || extname(href.split(/[?#]/)[0]).toLowerCase() !== ".css") return tag;
    const file = read(href, dir);
    return file ? `<style>${css(file.data.toString("utf8"), dirname(file.path))}</style>` : tag;
  });
  out = out.replace(/\b(src|poster)\s*=\s*(["'])(.*?)\2/gi, (all, attr: string, q: string, ref: string) => {
    const uri = dataURI(ref, dir);
    return uri ? `${attr}=${q}${uri}${q}` : all;
  });
  return css(out, dir);
}
