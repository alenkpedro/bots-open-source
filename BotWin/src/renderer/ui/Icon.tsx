// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// SF Symbol names → Lucide (spec/design.md §4 "Icons"), so the ported screens can keep the Mac's names.
import * as L from "lucide-react";
import { forwardRef, type CSSProperties } from "react";

/** SF's g.circle.fill: a filled circle with a cut-out G (Lucide has no such glyph). */
const GCircle = forwardRef<SVGSVGElement, L.LucideProps>(({ size = 24, color = "currentColor", style, className }, ref) => (
  <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" style={style} className={className} aria-hidden>
    <circle cx="12" cy="12" r="10" fill={color} />
    <path d="M16.2 11.3h-4v1.9h2.1a2.6 2.6 0 1 1-.7-2.8l1.3-1.3a4.5 4.5 0 1 0 1.4 3.4c0-.4 0-.8-.1-1.2z" fill="var(--bg)" />
  </svg>
)) as unknown as L.LucideIcon;

/**
 * The sign for "Bots" where a symbol stands for them (the Bots filter, an empty list): a mascot's head, a soft blob
 * wider than tall with two filled eyes, in outline like the symbols beside it (BotKitUI BotGlyph.swift). The sparkles
 * it replaced read as "AI magic", not as the Bots you talk to (Alex, 14/11).
 */
const BotGlyph = forwardRef<SVGSVGElement, L.LucideProps>(({ size = 24, color = "currentColor", strokeWidth = 1.75, style, className }, ref) => (
  <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" style={style} className={className} aria-hidden>
    <rect x="1.5" y="3" width="21" height="18" rx="8.8" ry="8.6" fill="none" stroke={color} strokeWidth={Math.max(Number(strokeWidth), 2)} />
    <ellipse cx="7.8" cy="11.3" rx="1.6" ry="2.2" fill={color} />
    <ellipse cx="16.2" cy="11.3" rx="1.6" ry="2.2" fill={color} />
  </svg>
)) as unknown as L.LucideIcon;

const MAP: Record<string, L.LucideIcon> = {
  // Esperando você's cards (RequestQueue.swift requestTag, the options' circles) and the Bots' own glyph.
  "largecircle.fill.circle": L.CircleDot, "bubble.left.fill": L.MessageCircle, "creditcard.fill": L.CreditCard, "trash.fill": L.Trash2, "bot.glyph": BotGlyph,
  xmark: L.X, "circle.slash": L.Ban, "xmark.circle.fill": L.CircleX, "xmark.circle": L.CircleX, plus: L.Plus, "plus.circle": L.CirclePlus, "minus.circle": L.CircleMinus,
  magnifyingglass: L.Search, ellipsis: L.Ellipsis, "chevron.right": L.ChevronRight, "chevron.left": L.ChevronLeft,
  "chevron.up": L.ChevronUp, "chevron.down": L.ChevronDown, "arrow.up": L.ArrowUp, "arrow.down": L.ArrowDown,
  "arrow.up.circle.fill": L.CircleArrowUp, "arrow.down.circle": L.CircleArrowDown, "arrowshape.turn.up.left": L.Reply, "arrow.turn.down.right": L.CornerDownRight,
  "arrowshape.turn.up.left.fill": L.Reply, "arrow.triangle.branch": L.GitBranch, "face.smiling": L.SmilePlus, checkmark: L.Check,
  "checkmark.circle": L.CircleCheck, "checkmark.circle.fill": L.CircleCheck, "checkmark.shield": L.ShieldCheck,
  "exclamationmark.circle": L.CircleAlert, "exclamationmark.circle.fill": L.CircleAlert, "exclamationmark.triangle": L.TriangleAlert, "exclamationmark.triangle.fill": L.TriangleAlert,
  "info.circle": L.Info, "questionmark.circle": L.CircleHelp, doc: L.File, "doc.text": L.FileText, "doc.badge.ellipsis": L.FileQuestion,
  "doc.on.doc": L.Copy, paperclip: L.Paperclip, folder: L.Folder, "square.and.arrow.up": L.Share, "square.and.arrow.down": L.Import,
  "square.and.arrow.up.on.square": L.Share2, "plus.square.on.square": L.CopyPlus, "square.on.square": L.SquareStack,
  "arrow.up.forward.square": L.SquareArrowOutUpRight, "arrow.up.right.square": L.SquareArrowOutUpRight, "arrow.up.forward.app": L.AppWindow,
  "arrow.up.left.and.arrow.down.right": L.Maximize2, "arrow.left.arrow.right": L.ArrowLeftRight, trash: L.Trash2, pencil: L.Pencil,
  "pencil.circle.fill": L.PencilLine, pin: L.Pin, "pin.fill": L.Pin, "pin.slash": L.PinOff, star: L.Star, "star.fill": L.Star,
  "bell.badge": L.BellDot, eye: L.Eye, "eye.slash": L.EyeOff, lock: L.Lock, "lock.fill": L.Lock, "lock.open": L.LockOpen,
  "lock.shield": L.LockKeyhole, link: L.Link, number: L.Hash, "list.bullet": L.List, sparkles: L.Sparkles, sparkle: L.Sparkle, paintpalette: L.Palette, "text.book.closed": L.BookText,
  dice: L.Dices, mic: L.Mic, "mic.fill": L.Mic, "mic.slash": L.MicOff, "mic.slash.fill": L.MicOff, waveform: L.AudioLines,
  "stop.fill": L.Square, "stop.circle": L.CircleStop, "stop.circle.fill": L.CircleStop, "record.circle": L.CircleDot,
  play: L.Play, "play.fill": L.Play, "pause.fill": L.Pause, "pause.circle": L.CirclePause, "speaker.wave.2": L.Volume2,
  "phone.bubble": L.PhoneCall, envelope: L.Mail, paperplane: L.Send, "bubble.left": L.MessageCircle,
  "bubble.left.and.bubble.right": L.MessagesSquare, "bubble.left.and.text.bubble.right": L.MessagesSquare, "text.bubble": L.MessageSquareText,
  terminal: L.SquareTerminal, desktopcomputer: L.Monitor, laptopcomputer: L.Laptop, "desktopcomputer.trianglebadge.exclamationmark": L.MonitorX,
  iphone: L.Smartphone, "moon.zzz": L.Moon, moon: L.Moon, "sun.max": L.Sun, "circle.lefthalf.filled": L.SunMoon,
  "dot.radiowaves.left.and.right": L.Radio, "hand.point.up.left": L.Pointer, cursorarrow: L.MousePointer2, clock: L.Clock,
  "clock.arrow.circlepath": L.History, gearshape: L.Settings, "gearshape.fill": L.Settings, "chart.bar": L.ChartColumn,
  "person.fill": L.User, "person.2": L.Users, "person.crop.circle": L.CircleUser, "rectangle.portrait.and.arrow.right": L.LogOut,
  "square.grid.2x2": L.LayoutGrid, "puzzlepiece.extension": L.Puzzle, "chevron.left.forwardslash.chevron.right": L.Code, "g.circle.fill": GCircle,
  book: L.BookOpen, "book.closed": L.Book, "icloud.and.arrow.down": L.CloudDownload, gift: L.Gift, safari: L.Compass,
  "qrcode.viewfinder": L.ScanQrCode, "circle.dashed": L.CircleDashed, bolt: L.Zap, atom: L.Atom, cloud: L.Cloud, forward: L.FastForward,
  app: L.AppWindow, "questionmark.app": L.FileQuestion, "camera.fill": L.Camera, circle: L.Circle, "phone.down.fill": L.PhoneOff,
  "slider.horizontal.3": L.SlidersHorizontal, "arrow.clockwise": L.RotateCw, "arrow.counterclockwise": L.RotateCcw, wifi: L.Wifi,
  "globe": L.Globe, "key": L.KeyRound, "bolt.horizontal": L.Plug, "cpu": L.Cpu, "shield": L.Shield, "hourglass": L.Hourglass,
  "envelope.fill": L.Mail, "questionmark.bubble": L.MessageCircleQuestion, "hand.raised": L.Hand, "hand.raised.fill": L.Hand, power: L.Power,
  // The sidebar's (teams, folders, Esperando você, the create windows).
  "flag.fill": L.Flag, "folder.badge.plus": L.FolderPlus, "folder.badge.minus": L.FolderMinus,
  scope: L.Crosshair, stethoscope: L.Stethoscope, "person.3": L.UsersRound, "wand.and.stars": L.WandSparkles, hare: L.Rabbit, "arrow.up.arrow.down": L.ArrowUpDown, "checkmark.seal": L.BadgeCheck, "square.stack.3d.up": L.Layers,
  "square.and.arrow.down.on.square": L.FileDown, "checkmark.square.fill": L.SquareCheck, square: L.Square,
  // Ajustes' pages and the Bots' computer.
  "brain.head.profile": L.Brain, "apple.terminal": L.SquareTerminal, display: L.Monitor,
  // The Bot's and the group's panel (rows with an icon, the team board, routines).
  "doc.text.fill": L.FileText, "bolt.fill": L.Zap, brain: L.Brain, "apple.terminal.fill": L.SquareTerminal, "square.grid.2x2.fill": L.LayoutGrid,
  "doc.badge.arrow.up": L.FileUp, calendar: L.Calendar, "arrow.triangle.2.circlepath": L.RefreshCw, "person.badge.plus": L.UserPlus,
  "rectangle.split.3x1": L.Columns3, "list.bullet.rectangle": L.ListChecks, "crown.fill": L.Crown, "books.vertical.fill": L.Library,
  photo: L.Image, film: L.Film, "arrow.up.right": L.ArrowUpRight, bell: L.Bell, tray: L.Inbox,
  // The conversation ("Citar", the board's notes, the "/" shortcuts).
  "text.quote": L.TextQuote, checklist: L.ListChecks, graduationcap: L.GraduationCap, "person.badge.key": L.KeyRound,
  // The 1.2 shell and kit (Ajustes' values, empty and error states, notices, the account menu, the list's summaries).
  "chevron.up.chevron.down": L.ChevronsUpDown, "wifi.exclamationmark": L.WifiOff, "megaphone.fill": L.Megaphone, lightbulb: L.Lightbulb,
  "ellipsis.circle": L.CircleEllipsis, "square.and.pencil": L.SquarePen, "text.line.first.and.arrowtriangle.forward": L.ScrollText,
  // The 1.2 chat's menus (Gerar PDF and the rest that conversation/Glyph.tsx drew on its own).
  "key.fill": L.KeyRound, "key.slash": L.Ban, "paperplane.fill": L.Send, "arrow.uturn.backward": L.Undo2, "tray.full.fill": L.Inbox,
  "checkmark.seal.fill": L.BadgeCheck, "photo.on.rectangle.angled": L.Images, phone: L.Phone, "phone.fill": L.Phone, "arrow.right": L.ArrowRight,
  "play.rectangle.fill": L.SquarePlay, "key.viewfinder": L.KeySquare, "doc.text.magnifyingglass": L.FileSearch, "wrench.and.screwdriver": L.Wrench,
  "doc.richtext": L.FileType, "paintbrush.pointed": L.Brush, "arrow.down.to.line": L.Download,
  // The 1.2 panel, teams and Novo Bot (Editar Bot, Fila, Pessoas, the Bot's screen, Bots prontos).
  "person.text.rectangle": L.IdCard, "tag.fill": L.Tag, "gauge.with.dots.needle.50percent": L.Gauge, "bubble.left.and.bubble.right.fill": L.MessagesSquare,
  "tray.full": L.Inbox, "books.vertical": L.Library, "person.2.fill": L.Users, "pip.enter": L.PictureInPicture2, "antenna.radiowaves.left.and.right": L.RadioTower,
  "line.3.horizontal.decrease.circle": L.ListFilter, crown: L.Crown, "app.connected.to.app.below.fill": L.Blocks, "display.2": L.MonitorSmartphone,
  "wifi.slash": L.WifiOff, qrcode: L.QrCode, message: L.MessageSquare,
  // The 1.2 Ajustes (its pages, Pagamentos e logins, Avisos, the windows that open from it).
  "wallet.pass": L.WalletCards, paintbrush: L.Paintbrush, "bell.badge.fill": L.BellDot, questionmark: L.CircleHelp, "house.fill": L.House,
  "person.text.rectangle.fill": L.IdCard, "arrow.down.circle.fill": L.CircleArrowDown, "externaldrive.badge.checkmark": L.HardDriveDownload,
  "person.crop.circle.badge.xmark": L.UserX, "key.horizontal": L.KeyRound, "cloud.fill": L.Cloud, "wrench.adjustable": L.Wrench,
  "lock.shield.fill": L.ShieldCheck, "checkmark.shield.fill": L.ShieldCheck, "speaker.wave.2.fill": L.Volume2,
};

export function Icon({ name, size = 15, weight = "regular", color, style, className }: {
  name: string; size?: number; weight?: "regular" | "medium" | "semibold" | "bold"; color?: string; style?: CSSProperties; className?: string;
}) {
  const C = MAP[name] ?? L.Circle;
  const strokeWidth = weight === "bold" ? 2.5 : weight === "regular" ? 1.75 : 2;
  const filled = name.endsWith(".fill") && ["stop.fill", "play.fill", "pause.fill", "star.fill", "pin.fill", "person.fill", "hand.raised.fill", "flag.fill", "crown.fill", "megaphone.fill", "paperplane.fill", "phone.fill"].includes(name);
  // A filled glyph is filled with its own colour: the library puts `color` on the stroke only, so an amber hand came out
  // amber outside and the text colour inside.
  return <C size={size} strokeWidth={strokeWidth} color={color} fill={filled ? (color ?? "currentColor") : "none"} style={{ flexShrink: 0, ...style }} className={className} aria-hidden />;
}
