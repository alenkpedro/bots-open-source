// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The invisible 7 px strip over a column divider (SideResize.swift): drag to resize, double-click to toggle.
export function ResizeHandle({ onDrag, start, onDoubleClick }: { onDrag: (dx: number, startWidth: number) => void; start: () => number; onDoubleClick: () => void }) {
  return (
    <div className="resize-handle" onDoubleClick={onDoubleClick}
      onPointerDown={(e) => {
        e.preventDefault();
        const x0 = e.clientX, w0 = start();
        const move = (ev: PointerEvent) => onDrag(ev.clientX - x0, w0);
        const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
        document.body.style.cursor = "col-resize";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }} />
  );
}
