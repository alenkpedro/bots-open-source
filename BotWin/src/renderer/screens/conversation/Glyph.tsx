// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// The SF Symbols the 1.2 chat uses that ui/Icon.tsx doesn't map yet (it draws a circle for those): mapped
// here to Lucide, everything else goes on to Icon. Kept beside the conversation so ui/ stays its owner's.
import * as L from "lucide-react";
import type { CSSProperties } from "react";
import { Icon } from "../../ui/Icon.tsx";

const EXTRA: Record<string, L.LucideIcon> = {
  "key.fill": L.KeyRound, "key.slash": L.Ban, "paperplane.fill": L.Send, "arrow.uturn.backward": L.Undo2, "tray.full.fill": L.Inbox,
  "checkmark.seal.fill": L.BadgeCheck, "photo.on.rectangle.angled": L.Images, phone: L.Phone, "phone.fill": L.Phone, "arrow.right": L.ArrowRight,
  "play.rectangle.fill": L.SquarePlay, "key.viewfinder": L.KeySquare, "doc.text.magnifyingglass": L.FileSearch, "wrench.and.screwdriver": L.Wrench,
  "doc.richtext": L.FileType, cursorarrow: L.MousePointer2, "paintbrush.pointed": L.Brush, "arrow.down.to.line": L.Download,
  checklist: L.ListChecks,
  // /compactar and /limpar (AppModel.shortcuts, 14/11).
  "arrow.down.right.and.arrow.up.left": L.Minimize2, eraser: L.Eraser,
};

export function Glyph({ name, size = 15, weight = "regular", color, style, className }: {
  name: string; size?: number; weight?: "regular" | "medium" | "semibold" | "bold"; color?: string; style?: CSSProperties; className?: string;
}) {
  const C = EXTRA[name];
  if (!C) return <Icon name={name} size={size} weight={weight} color={color} style={style} className={className} />;
  const strokeWidth = weight === "bold" ? 2.5 : weight === "regular" ? 1.75 : 2;
  const filled = name === "paperplane.fill" || name === "phone.fill";
  // filled with its own colour, like ui/Icon.tsx (`color` alone only reaches the stroke)
  return <C size={size} strokeWidth={strokeWidth} color={color} fill={filled ? (color ?? "currentColor") : "none"} style={{ flexShrink: 0, ...style }} className={className} aria-hidden />;
}
