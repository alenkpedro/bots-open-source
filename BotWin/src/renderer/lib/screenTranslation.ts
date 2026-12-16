// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Translates what's on screen when the app speaks English (i18n.ts): text nodes and the placeholder, title and
// aria-label attributes, as React draws them. What you type (inputs, text areas, editable text) and the chat's
// messages (marked data-no-i18n) stay as they are. In Portuguese it isn't started: no cost.
import { t } from "./i18n.ts";

const ATTRS = ["placeholder", "title", "aria-label"];
const skip = (el: Element | null): boolean => {
  for (let e = el; e; e = e.parentElement) {
    if (e.hasAttribute("data-no-i18n") || (e as HTMLElement).isContentEditable) return true;
    const tag = e.tagName;
    if (tag === "TEXTAREA" || tag === "SCRIPT" || tag === "STYLE" || tag === "CODE" || tag === "PRE") return true;
  }
  return false;
};

function textNode(n: Text) {
  const v = n.nodeValue;
  if (!v || !/[A-Za-zÀ-ú]/.test(v) || skip(n.parentElement)) return;
  const out = t(v);
  if (out !== v) n.nodeValue = out;
}
function element(el: Element) {
  if (skip(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) { const out = t(v); if (out !== v) el.setAttribute(a, out); }
  }
  if (el.tagName === "INPUT") return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) textNode(n as Text);
    else {
      const e = n as Element;
      if (skip(e)) continue;
      for (const a of ATTRS) { const v = e.getAttribute(a); if (v) { const out = t(v); if (out !== v) e.setAttribute(a, out); } }
    }
  }
}

export function startScreenTranslation(root: HTMLElement = document.body) {
  element(root);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === "characterData") textNode(r.target as Text);
      else if (r.type === "attributes" && r.target instanceof Element && r.attributeName && !skip(r.target)) {
        const v = r.target.getAttribute(r.attributeName);
        if (v) { const out = t(v); if (out !== v) r.target.setAttribute(r.attributeName, out); }
      }
      else r.addedNodes.forEach((n) => { if (n.nodeType === Node.TEXT_NODE) textNode(n as Text); else if (n instanceof Element) element(n); });
    }
  }).observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
