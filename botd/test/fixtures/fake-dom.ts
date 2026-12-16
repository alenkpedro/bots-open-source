// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// A very small DOM for the tests: parses a fixture page and answers the few things an adapter's
// in-page read uses (querySelectorAll with simple selectors, attributes, text, a box per element).
// No dependency, no browser. Hidden elements (hidden, display:none, or inside one) have an empty box;
// data-rect="x,y,w,h" gives one its size.

type Node = FakeElement | string;
const VOID = new Set(["input", "br", "img", "meta", "link", "hr", "source"]);

export class FakeElement {
  attrs = new Map<string, string>();
  childNodes: Node[] = [];
  parent: FakeElement | null = null;
  tagName: string;
  constructor(tagName: string) { this.tagName = tagName; }
  get children(): FakeElement[] { return this.childNodes.filter((n): n is FakeElement => typeof n !== "string"); }
  get textContent(): string { return this.childNodes.map((n) => (typeof n === "string" ? n : n.textContent)).join(""); }
  getAttribute(n: string) { return this.attrs.has(n) ? this.attrs.get(n)! : null; }
  hasAttribute(n: string) { return this.attrs.has(n); }
  setAttribute(n: string, v: string) { this.attrs.set(n, String(v)); }
  removeAttribute(n: string) { this.attrs.delete(n); }
  private hidden(): boolean {
    for (let e: FakeElement | null = this; e; e = e.parent) {
      if (e.attrs.has("hidden") || /display:\s*none/.test(e.attrs.get("style") ?? "")) return true;
    }
    return false;
  }
  getBoundingClientRect() {
    if (this.hidden()) return { x: 0, y: 0, width: 0, height: 0 };
    const [x, y, width, height] = (this.attrs.get("data-rect") ?? "0,0,100,20").split(",").map(Number);
    return { x, y, width, height };
  }
  contains(o: FakeElement): boolean { for (let e: FakeElement | null = o; e; e = e.parent) if (e === this) return true; return false; }
  descendants(): FakeElement[] { return this.children.flatMap((c) => [c, ...c.descendants()]); }
  querySelectorAll(sel: string): FakeElement[] { return this.descendants().filter((e) => matches(e, sel, this)); }
  querySelector(sel: string): FakeElement | null { return this.querySelectorAll(sel)[0] ?? null; }
}

type Simple = { tag?: string; id?: string; cls: string[]; attrs: Array<{ name: string; op?: string; value?: string }> };
function compound(src: string): Simple {
  const s: Simple = { cls: [], attrs: [] };
  const re = /^([a-zA-Z*][a-zA-Z0-9-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([*^$]?=)("[^"]*"|'[^']*'|[^\]]+))?\]/g;
  for (const m of src.matchAll(re)) {
    if (m[1] && m[1] !== "*") s.tag = m[1].toLowerCase();
    else if (m[2]) s.id = m[2];
    else if (m[3]) s.cls.push(m[3]);
    else if (m[4]) s.attrs.push({ name: m[4], op: m[5], value: m[6]?.replace(/^["']|["']$/g, "") });
  }
  return s;
}
function one(e: FakeElement, s: Simple) {
  if (s.tag && e.tagName !== s.tag) return false;
  if (s.id && e.getAttribute("id") !== s.id) return false;
  if (s.cls.some((c) => !(e.getAttribute("class") ?? "").split(/\s+/).includes(c))) return false;
  return s.attrs.every(({ name, op, value }) => {
    const v = e.getAttribute(name);
    if (v === null) return false;
    if (!op) return true;
    return op === "=" ? v === value : op === "*=" ? v.includes(value!) : op === "^=" ? v.startsWith(value!) : v.endsWith(value!);
  });
}
function matches(e: FakeElement, sel: string, root: FakeElement): boolean {
  return sel.split(",").some((part) => {
    const chain = part.trim().split(/\s+/).map(compound);
    if (!one(e, chain.at(-1)!)) return false;
    let at: FakeElement | null = e.parent;
    for (let i = chain.length - 2; i >= 0; i--) {
      while (at && at !== root.parent && !one(at, chain[i])) at = at.parent;
      if (!at || at === root.parent) return false;
      at = at.parent;
    }
    return true;
  });
}

/** A fixture page as a `document` (body included). */
export function parseHtml(html: string) {
  const root = new FakeElement("#document");
  let at = root;
  const tok = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/gi;
  for (const m of html.matchAll(tok)) {
    if (m[1]) { for (let e: FakeElement | null = at; e; e = e.parent) if (e.tagName === m[1].toLowerCase()) { at = e.parent ?? root; break; } continue; }
    if (m[2]) {
      const el = new FakeElement(m[2].toLowerCase());
      for (const a of (m[3] ?? "").matchAll(/([^\s=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) el.setAttribute(a[1], (a[2] ?? "").replace(/^["']|["']$/g, "").replace(/&amp;/g, "&"));
      el.parent = at; at.childNodes.push(el);
      if (!m[4] && !VOID.has(el.tagName)) at = el;
      continue;
    }
    if (m[5] && m[5].trim()) at.childNodes.push(m[5].replace(/&nbsp;/g, " ").replace(/&amp;/g, "&"));
  }
  const body = root.querySelector("body") ?? root;
  return { querySelectorAll: (s: string) => root.querySelectorAll(s), querySelector: (s: string) => root.querySelector(s), body };
}
