<task id="ses_ebe3a4f83ffeHaVlqNiy21sWOk" state="completed">
<task_result>
# Bots Mac app: design spec for the React/Electron port

**Scope.** I read every file in `BotKitUI/Sources/BotKitUI`, the visual files in `BotMac/Sources`, `design/DIRECTION.md`, and the token source `replica/design/tokens.json` and `tokens.light.json`. I also looked at `BotKitUI/Sources/DesignGallery/main.swift`, which draws the app icon.

**How the numbers convert.** All sizes are SwiftUI points; use 1 pt = 1 CSS px. For shadows, SwiftUI's `radius` is about half of CSS blur, so `shadow(radius: r, y: y)` becomes `box-shadow: 0 y (2r) …`.

**Things that may surprise you:**
- Messages and sidebar rows have no timestamps. The only times shown are day separators and the "N respostas" line under threads.
- The generated Swift tokens say the sidebar is 280 wide, but `tokens.json` says 220. The app uses 280.
- `SourcesRow` (link chips) exists in BotKitUI but the Mac app never uses it.
- Some controls use the operating system's accent colour, not the app's. Details are in §4.

---

## 1. Design tokens

### 1.1 Colours
Source: `BotKitUI/Sources/BotKitUI/Tokens.generated.swift`, which is generated from `replica/design/tokens.json` and `tokens.light.json`. Colours switch between light and dark at draw time.

| Token (Swift) | CSS var | Light | Dark | Role |
|---|---|---|---|---|
| bg | `--bg` | `#FFFFFF` | `#161616` | Conversation, panel, modal background |
| sidebar | `--sidebar` | `#F5F5F5` | `#101010` | Sidebar, settings left column |
| surface | `--surface` | `#F2F2F2` | `#222222` | Bot bubble, cards, menus, toasts |
| surface2 | `--surface-2` | `#EBEBEB` | `#2A2A2A` | Composer, question/approval/draft cards, selected row, icon buttons |
| surfaceHover | `--surface-hover` | `#E3E3E3` | `#303030` | Hover, letter badges, attachment chip |
| border | `--border` | `#E2E2E2` | `#2E2E2E` | Hairlines and dividers |
| borderInput | `--border-input` | `#767676` | `#808080` | Text-editor outlines (often at 0.5–0.6 opacity) |
| overlay | `--overlay` | `#000000` | `#000000` | Dimming behind dialogs |
| text | `--text` | `#171717` | `#ECECEC` | |
| textMuted | `--text-muted` | `#555555` | `#A3A3A3` | |
| textSubtle | `--text-subtle` | `#666666` | `#969696` | |
| accent | `--accent` | `#2F5BD3` | `#7AA2FF` | App blue |
| onAccent | `--on-accent` | `#FFFFFF` | `#0B0F1A` | |
| unread | `--unread` | `#2F5BD3` | `#7AA2FF` | Unread dot |
| focus | `--focus` | `#2F5BD3` | `#7AA2FF` | Focus ring and focused inputs |
| danger | `--danger` | `#C62828` | `#FF6B6B` | |
| onDanger | `--on-danger` | `#FFFFFF` | `#1A0B0B` | |
| success | `--success` | `#18794E` | `#4ADE80` | |
| warning | `--warning` | `#8A5A00` | `#FBBF24` | Working badge, primary-Bot star |
| bubbleUser | `--bubble-user` | `#2F5BD3` | `#3558C0` | Your bubble |
| onBubbleUser | `--on-bubble-user` | `#FFFFFF` | `#FFFFFF` | |
| link | `--link` | `#2450C4` | `#8FB0FF` | Links, "1 resposta", sign-in text links |

Fixed greys used in the mascots, from `Color(white:)`:
- 0.97 → `#F7F7F7`
- 0.16 → `#292929`
- 0.14 → `#242424`
- 0.08 → `#141414`
- 0.06 → `#0F0F0F`

**Bot hues** (`BotHue.all`, the same in both themes):

| # | Fill | Ink, light | Ink, dark | Name of the colour |
|---|---|---|---|---|
| 0 | `#FF5A5F` | `#DA0007` | `#FF5A5F` | red |
| 1 | `#FF8A3D` | `#B84900` | `#FF8A3D` | orange |
| 2 | `#22C55E` | `#157B3B` | `#22C55E` | green |
| 3 | `#38BDF8` | `#0674A5` | `#38BDF8` | sky |
| 4 | `#A78BFA` | `#7346F7` | `#A78BFA` | violet |
| 5 | `#F472B6` | `#D11075` | `#F472B6` | pink |
| 6 | `#EAB308` | `#876705` | `#EAB308` | yellow |
| 7 | `#E5E5E5` | `#6D6D6D` | `#E5E5E5` | grey/white |
| 8 | `#14B8A6` | `#0D786C` | `#14B8A6` | teal |
| 9 | `#6366F1` | `#5558F0` | `#7F82F3` | indigo |
| 10 | `#84CC16` | `#4E790D` | `#84CC16` | lime |
| 11 | `#C08457` | `#935F37` | `#C08457` | brown |

"Ink" is the hue used as text, for example a Bot's name in a group.

**Per-conversation accent** (`Accent.swift`, `AccentColors`). Inside a direct conversation, when the "Destaque: Cor do Bot" setting is on (the default), the accent is the Bot's hue. Groups, and the "Azul" setting, use the standard accent.

```
standard:  fill=accent  onFill=onAccent  ink=link  bubble=bubbleUser  onBubble=onBubbleUser

bot(i), for i != 7:
  fill     = BotHue.all[i]
  onFill   = #FFFFFF for i in {0,4,5,9,11}, otherwise #0F0F0F
  ink      = BotHue.ink[i]
  bubble   = deep[i]
  onBubble = #FFFFFF
deep = [#CF494D, #B5622B, #188A42, #2681A9, #826CC3, #B9578A,
        #987405, (unused), #0F887B, #6366F1, #57870F, #A16F49]

bot(7), the grey Bot:
  fill = text, onFill = bg, ink = ink[7], bubble = text, onBubble = bg
```

Where each accent role is used:
- **fill:** send, call and stop buttons; primary buttons; the voice-memo play button; card outlines (approval at 0.6, pending draft at 0.7, takeover); the reply-quote bar; reaction pills.
- **ink:** links, the "NOVAS" divider, the HandoffRow icon, voice-memo bars that have played, "Ver texto".
- **bubble:** your messages.

`.accentColors()` also sets the SwiftUI tint to `ink`. It is applied only to the conversation column and the details panel (RootView).

```css
:root, [data-theme="light"] {
  --bg:#FFFFFF; --sidebar:#F5F5F5; --surface:#F2F2F2; --surface-2:#EBEBEB; --surface-hover:#E3E3E3;
  --border:#E2E2E2; --border-input:#767676; --overlay:#000;
  --text:#171717; --text-muted:#555555; --text-subtle:#666666;
  --accent:#2F5BD3; --on-accent:#FFFFFF; --unread:#2F5BD3; --focus:#2F5BD3;
  --danger:#C62828; --on-danger:#FFFFFF; --success:#18794E; --warning:#8A5A00;
  --bubble-user:#2F5BD3; --on-bubble-user:#FFFFFF; --link:#2450C4;
  /* accent scope (override per conversation) */
  --accent-fill:var(--accent); --accent-on-fill:var(--on-accent); --accent-ink:var(--link);
  --accent-bubble:var(--bubble-user); --accent-on-bubble:var(--on-bubble-user);
}
[data-theme="dark"] {
  --bg:#161616; --sidebar:#101010; --surface:#222222; --surface-2:#2A2A2A; --surface-hover:#303030;
  --border:#2E2E2E; --border-input:#808080;
  --text:#ECECEC; --text-muted:#A3A3A3; --text-subtle:#969696;
  --accent:#7AA2FF; --on-accent:#0B0F1A; --unread:#7AA2FF; --focus:#7AA2FF;
  --danger:#FF6B6B; --on-danger:#1A0B0B; --success:#4ADE80; --warning:#FBBF24;
  --bubble-user:#3558C0; --on-bubble-user:#FFFFFF; --link:#8FB0FF;
}
:root {
  --hue-0:#FF5A5F; --hue-1:#FF8A3D; --hue-2:#22C55E; --hue-3:#38BDF8; --hue-4:#A78BFA; --hue-5:#F472B6;
  --hue-6:#EAB308; --hue-7:#E5E5E5; --hue-8:#14B8A6; --hue-9:#6366F1; --hue-10:#84CC16; --hue-11:#C08457;
}
```

### 1.2 Typography
Source: `TypeToken` and `Foundation.swift`.

The font is the system font, `.system(size:weight:)`, which is SF Pro, with SF Mono for monospace. The app bundles no fonts. Line height is applied as `lineSpacing = lineHeight − size×1.2`, so the pitch between lines comes out at about the token's line height. On iPhone every size gets +3; ignore that for the Mac port.

| Token | Size | Line height | Weight |
|---|---|---|---|
| caption | 11 | 14 | 500 (medium) |
| small | 12 | 16 | 400 |
| body | 13 | 19 | 400 |
| callout | 14 | 20 | 600 (semibold) |
| title | 17 | 22 | 600 |
| display | 24 | 30 | 500 |

Weight overrides that appear often:
- `.fontWeight(.semibold)` on body text: names, card titles.
- `.fontWeight(.medium)`: question prompts, file names.
- The display title on sign-in is semibold.

Explicit sizes outside the tokens:

| Size / weight | Where |
|---|---|
| 15 regular | "Conectar aplicativos" pill |
| 14 semibold, 13 regular | In-app banner title and body |
| 26 semibold, monospaced digits | Usage stats |
| 20 semibold | QR dialog title |
| 24 semibold | About dialog title |
| 10 medium | Chart annotations |
| 15px/1.4 | Widget HTML |

**Letter-spacing.** The only explicit tracking is `"NOVAS"`: caption, semibold, `letter-spacing: 1px`. Everything else gets SF Pro's automatic optical tracking. For a non-Apple font, these approximate values are a starting point; tune them visually:

| Size | Approx. tracking |
|---|---|
| 11 | +0.06px |
| 12 | 0 |
| 13 | −0.08px |
| 14 | −0.15px |
| 17 | −0.43px |
| 24 | ~+0.07px |

**Fonts on Windows.** SF Pro's licence does not allow use on Windows. The closest metrics are Inter (variable) or Segoe UI Variable Text. For monospace use `"SF Mono", "Cascadia Mono", Consolas, monospace`.

```css
:root {
  --font-sans: "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  --font-mono: "Cascadia Mono", "SF Mono", Consolas, monospace;
  --type-caption: 500 11px/14px var(--font-sans);
  --type-small:   400 12px/16px var(--font-sans);
  --type-body:    400 13px/19px var(--font-sans);
  --type-callout: 600 14px/20px var(--font-sans);
  --type-title:   600 17px/22px var(--font-sans);
  --type-display: 500 24px/30px var(--font-sans);
}
```

### 1.3 Spacing, radii, layout

**Spacing** (`Space`):

| Name | none | xxs | xs | sm | md | lg | xl | xxl | xxxl | huge |
|---|---|---|---|---|---|---|---|---|---|---|
| Value | 0 | 2 | 4 | 8 | 12 | 16 | 20 | 24 | 32 | 48 |

**Radii** (`Radius`):

| Name | xs | sm | md | lg | xl | pill |
|---|---|---|---|---|---|---|
| Value | 4 | 6 | 10 | 14 | 18 | 999 |

Most cards use `style: .continuous`, which is Apple's superellipse corner. Plain `border-radius` is close enough. Optionally, Chromium's newer `corner-shape: superellipse(…)` gets closer, but Apple's curve is milder than `squircle`.

One-off radii:

| Radius | Where |
|---|---|
| 5 | RoleTag |
| 5.5 | Logo ring |
| 1.5 | Reply bar |
| 3 | Favicons, pie-chart slice corners |
| 4 | Bar-chart bars |
| 8 | Widget inputs |
| 23 | iPhone glass composer (not needed on Mac) |
| size × 0.32 | Avatar photos |
| size × 0.24 | App logos |

**Layout** (`Layout` and `SideWidths`):

| Item | Value |
|---|---|
| Window default / minimum | 1240×820 / 760×560 |
| Sidebar | 280 default; drag range 220–420; below 170 it snaps to a 92-wide rail |
| Details panel | 280 default; drag range 260–1400; the conversation keeps at least 360 |
| Column dividers | 1px `--border`; resize handle is a 7px-wide hit strip that tints `text` at 12% on hover |
| Header heights | `headerHeight` = 48 (thread panel); conversation and sidebar top row = 52 (the traffic-light line) |
| Message max width | 560 |
| Conversation column | max width 760, padding 20 horizontal, 16 top |
| Composer | min height 44; its area has padding 20 horizontal, 16 bottom, 8 between stacked items |
| Modal / palette tokens | 640 / 440. In practice the palette is 560, settings 860×600, connectors 780×820, setup 720×640, what's-new 520 wide × up to 640 |

```css
:root {
  --sp-2:2px; --sp-4:4px; --sp-8:8px; --sp-12:12px; --sp-16:16px; --sp-20:20px; --sp-24:24px; --sp-32:32px; --sp-48:48px;
  --r-xs:4px; --r-sm:6px; --r-md:10px; --r-lg:14px; --r-xl:18px; --r-pill:999px;
  --sidebar-w:280px; --panel-w:280px; --rail-w:92px; --header-h:52px;
  --msg-max:560px; --col-max:760px; --composer-min-h:44px;
}
```

### 1.4 Shadows, elevation, materials, borders

**Elevation tokens.** The dark theme uses the token opacity; the light theme uses a third of it (`ElevationModifier`).
- pop: `y 12, blur 32, α .45` → dark `0 12px 32px rgba(0,0,0,.45)`, light `rgba(0,0,0,.15)`.
- modal: `y 24, blur 64, α .55` → dark `0 24px 64px rgba(0,0,0,.55)`, light `rgba(0,0,0,.183)`.

The same ⅓ rule applies to these two only. All the shadows below use the same value in both themes:

| Shadow | CSS | Used on |
|---|---|---|
| Dialog | `0 12px 60px rgba(0,0,0,.4)` | About, Update and QR dialogs |
| Search palette | `0 10px 60px rgba(0,0,0,.4)` | Cmd+K palette |
| Menu / toast | `0 8px 36px rgba(0,0,0,.35)` | Right-click menu, in-app banner |
| New-chat picker | `0 8px 40px rgba(0,0,0,.35)` | "Para:" picker |
| Call bar | `0 4px 24px rgba(0,0,0,.18)` | Minimised call |
| Scroll-down button | `0 3px 16px rgba(0,0,0,.25)` | Arrow back to the latest message |
| Onboarding notification | `0 6px 32px rgba(0,0,0,.18)` | Tour step 4 drawing |

**Dimming behind overlays:**

| Overlay | Black at |
|---|---|
| OverlaySheet (Settings, Connectors, Setup, What's new) | 0.50 |
| Search palette, TeachStage | 0.72 |
| About, Update, QR dialogs | 0.45 |
| New-chat picker | none (an invisible 0.001 layer that closes it on click) |

**Materials.**
- The Mac composer is solid. `.regularMaterial` exists only in the iPhone "glass" variant.
- The conversation header floats over the messages. On macOS 26 it uses the system soft scroll-edge blur; on older systems a gradient from `bg` to transparent that extends 24px below the header.
  - CSS: a header with `backdrop-filter: blur(12px)` plus `mask-image: linear-gradient(#000 60%, transparent)`, or simply `background: linear-gradient(var(--bg), transparent)` with 24px of overhang.
- The call orb uses a blur of side × 0.09 (§5).

**Borders.**
- 1px `--border` on composer, modals, code blocks, chat images, palette, menus (at 0.8 opacity).
- Settings and connector cards: border at 0.6 opacity.
- RoleTag: 0.5px at 0.6 opacity.
- App logos: 0.5px at 0.5 opacity.
- Focus ring (`focusRing`): 2px `--focus` drawn 3px outside the shape, with radius + 2.

---

## 2. Mascot and avatar system (`Mascot.swift`, `Avatar.swift`, `Team.swift`)

### 2.1 Seed → shape and hue

Seed formats:
- `"m:<shape>:<hue>"`: an explicit pick. Shape 0–12, where 12 is the character Bix; hue 0–11.
- `"hue:<n>"`: an explicit hue; the shape comes from the hash of the whole string.
- Anything else (bot ids, `"empty"`): both are hashed. The hue hash only picks from the first 8 hues.

Swift `split(separator:":")` drops empty pieces, and `Int("…")` requires the whole string to be an integer. Both hashes use 32-bit wrapping arithmetic over Unicode code points.

```ts
const codepoints = (s: string) => Array.from(s, ch => ch.codePointAt(0)!);
const isInt = (s: string) => /^[+-]?\d+$/.test(s);

export function hueIndex(seed: string): number {
  if (seed.startsWith("hue:") && isInt(seed.slice(4))) { const n = +seed.slice(4); if (n >= 0 && n < 12) return n; }
  const p = seed.split(":").filter(x => x.length);
  if (p.length === 3 && p[0] === "m" && isInt(p[2])) { const n = +p[2]; if (n >= 0 && n < 12) return n; }
  let h = 7;
  for (const cp of codepoints(seed)) h = (Math.imul(h, 31) + cp) >>> 0;
  return h % 8;                       // only the first 8 hues (legacy)
}
export function shapeIndex(seed: string): number {
  const p = seed.split(":").filter(x => x.length);
  if (p.length === 3 && p[0] === "m" && isInt(p[1])) { const n = +p[1]; if (n >= 0 && n <= 12) return n; }
  let h = 17;
  for (const cp of codepoints(seed)) h = (Math.imul(h, 131) + cp) >>> 0;
  return h % 12;                      // never Bix (12) from a hash
}
export const seedFor = (shape: number, hue: number) => `m:${shape}:${hue}`;
```

**Shapes.** The order is `round, squircle, pill, drop, bean, ghost, cat, tv, hex, flower, star, gem, bix`. The Portuguese labels are: Bola, Quadradinho, Pílula, Gota, Feijão, Fantasma, Gato, Antena, Hexágono, Flor, Estrela, Losango, Bix.

**Eye height**, as a fraction of size:

| Shapes | eyeY |
|---|---|
| drop, bix | 0.60 |
| cat, tv | 0.56 |
| bean | 0.54 |
| star | 0.50 |
| ghost | 0.44 |
| all others | 0.47 |

The default Bix seed is `"m:12:3"`. The "Padrão" button resets a Bot to `seed(shape: shapeIndex(bot.id), hue: hueIndex(bot.id))`.

### 2.2 Body outline: a ring of radii, smoothed with Catmull-Rom

Every shape is the same ring of 96 radius samples. Angle 0 points right and +π/2 points down, because y grows downward. This is what lets one shape morph into another: interpolate the 96 radii from one shape to the next, then rebuild the path.

```ts
const SAMPLES = 96, UP = -Math.PI / 2;
export function radius(shape: number, t: number): number {
  const c = Math.cos(t), s = Math.sin(t);
  const se = (a: number, b: number, n: number) => Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n);
  const bump = (at: number, w: number) => { const d = Math.atan2(Math.sin(t - at), Math.cos(t - at)); return Math.exp(-(d * d) / (2 * w * w)); };
  const poly = (n: number, rot: number) => {
    const seg = 2 * Math.PI / n; let a = (t - rot) % seg; if (a < 0) a += seg;
    return 0.82 * Math.cos(Math.PI / n) / Math.cos(a - Math.PI / n) + 0.18;   // softened polygon
  };
  switch (shape) {
    case 0:  return 1;                                                    // round
    case 1:  return se(1, 1, 4);                                          // squircle
    case 2:  return se(1, 0.72, 2.6);                                     // pill
    case 3:  return 0.82 + 0.5 * Math.pow(Math.max(0, -s), 7);            // drop (point up)
    case 4:  return se(1, 0.8, 2.2) - 0.13 * bump(UP, 0.35);              // bean (dent on top)
    case 5:  return s < 0 ? 1 : se(1, 1.12, 3.2) * (1 + 0.05 * Math.cos(8 * t)); // ghost (wavy hem)
    case 6:  return se(1, 0.92, 3) + 0.36 * bump(UP - 0.62, 0.14) + 0.36 * bump(UP + 0.62, 0.14); // cat ears
    case 7:  return se(1, 0.78, 5) + 0.42 * bump(UP, 0.06);               // tv / antenna
    case 8:  return poly(6, 0);                                           // hex
    case 9:  return 1 + 0.12 * Math.cos(6 * t);                           // flower
    case 10: return 0.82 + 0.18 * Math.cos(5 * (t - UP));                 // star
    case 11: return poly(4, UP);                                          // gem (diamond)
    case 12: {                                                            // bix: onigiri head
      const top = Math.max(0, -s);
      const a = 1 - 0.3 * Math.pow(top, 1.7);
      const b = s < 0 ? 1.0 : 0.62;
      const n = s < 0 ? 2.0 : 3.2;
      return Math.pow(Math.pow(Math.abs(c) / a, n) + Math.pow(Math.abs(s) / b, n), -1 / n);
    }
  }
  return 1;
}
export const radiiFor = (shape: number) =>
  Array.from({ length: SAMPLES }, (_, i) => radius(shape, i / SAMPLES * 2 * Math.PI));

/** Fit into rect by the samples' bounding box (aspect kept, centred), then a closed Catmull-Rom curve. */
export function bodyPath(radii: number[], x: number, y: number, w: number, h: number): string {
  const n = radii.length;
  let pts = radii.map((r0, i) => { const t = i / n * 2 * Math.PI, r = Math.max(0.05, r0); return [r * Math.cos(t), r * Math.sin(t)]; });
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const k = Math.min(w / (maxX - minX), h / (maxY - minY));
  const dx = x + w / 2 - (minX + maxX) / 2 * k, dy = y + h / 2 - (minY + maxY) / 2 * k;
  pts = pts.map(([px, py]) => [px * k + dx, py * k + dy]);
  const f = (v: number) => v.toFixed(2);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)},${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)},${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])},${f(p2[1])}`;
  }
  return d + "Z";
}
```

### 2.3 Composition of one mascot (size `s`, frame s×s)

State: `look` = {x, y}, each in −1…1; `close` (the pointer is very near); `blinking`.

**Body.** Inset `s×0.04` on every side, so the body rect is `(0.04s, 0.04s, 0.92s, 0.92s)`. Draw three layers with the same path:
1. Fill with `HUES[hue]`. Bix is `#F7F7F7` instead; its colour goes on its X.
2. Fill with a linear gradient from the rect's top-left to its bottom-right: `rgba(255,255,255,.22)` at 0, transparent at 0.5, `rgba(0,0,0,.12)` at 1. In SVG use `gradientUnits="userSpaceOnUse"` with x1,y1 at the inset corner and x2,y2 at the opposite inset corner.
3. Stroke `rgba(0,0,0,.10)`, width `max(0.5, s×0.012)`, centred on the path. This is the "10% hairline" from DIRECTION.md, so white and grey Bots still show on light backgrounds.

**Eyes**, for every shape except Bix:
- `r = 0.1s`. Eye centres are at `x = s/2 ± 0.165s`, `y = s×eyeY`.
- Each eye's frame is `2r × grow`, where grow is 1.15 when `close`, otherwise 1.
- White: a white disc filling the frame, plus a stroke `rgba(0,0,0,.18)` of width `max(0.5, 0.012s)` on the frame edge.
- Pupil: diameter `1.1r`, colour `#141414`.
  - Offset x = `look.x · r · travel`.
  - Offset y = `(look is exactly 0 ? −0.15 : look.y) · r · travel`, so at rest it looks slightly up.
  - travel = 0.6 when `s < 40`, otherwise 0.45.
- Highlight, only when `s ≥ 24`: white disc at 0.9 opacity, diameter `0.32r`. Its centre is at pupil centre + `(+0.29r, −0.27r)`; that comes from anchoring it top-right inside the pupil, then offsetting (−0.1r, +0.12r).
- Blink: `scaleY(0.1)` about the eye centre.

**Mouth**, only when `s ≥ 44`:
- Centre: `(s/2 + look.x·0.03s, s·(eyeY+0.17) + look.y·0.02s)`.
- Normal: a smile in a box of w=`0.12s`, h=`0.05s`. Path in box coordinates: `M0,0 Q w/2,1.6h w,0`. Stroke `rgba(0,0,0,.7)`, width `0.028s`, round caps.
- When `close`: an "o" mouth, an ellipse `rgba(0,0,0,.75)` of `0.07s × 0.09s`.

**Whole-figure transform** (`transform-origin: 50% 100%`): `translate(look.x·0.03s px, look.y·0.02s px) rotate(look.x·(s<40 ? 10 : 7) deg)`.

**Bix's face**, which replaces the eyes and mouth. gaze = `look × s × (s<40 ? 0.035 : 0.028)`.
- **X**, the hue goes here:
  - Frame `0.36s` square, centred at `(0.5s + look.x·0.02s, 0.16s)`.
  - Rotation: `-3 + look.x·14 (+10 if close)` degrees. Scale 1.08 when close.
  - Shape: two bars, each w long and 0.36w tall with fully rounded ends (rx = h/2), rotated ±45° about the centre, as one union.
  - Layers on the union, in order:
    1. Fill with the hue.
    2. Radial gradient centred at (0.32w, 0.22w), from white 0.5 to white 0, radius 0.55w.
    3. Linear gradient from (0.5w, 0.45w) to the bottom, transparent to `rgba(0,0,0,.22)`.
    4. Stroke `rgba(0,0,0,.1)`, width `max(0.5, 0.02w)`.
    5. Glints, when w ≥ 14: a capsule (white 0.75, 0.2w × 0.075w, rotated 45°, at (0.27w, 0.24w)) and a dot (white 0.6, diameter 0.06w, at (0.73w, 0.2w)).
    6. Drop shadow under the whole X: `rgba(0,0,0,.18)`, offset 0.04w, CSS blur ≈ 0.08w.
  - For SVG, use a `<clipPath>` made of the two rects and fill gradient rects inside it. The stroke must outline only the union; build the union path, or stroke with a mask, so the crossing lines don't show.
- **Brow:** capsule `#292929`, size `0.36s × max(1.2, 0.052s)`. Rotation −5° (−9° when close). Centre `(0.52s + gaze.x·0.6, s·(close ? .425 : .45) + gaze.y·0.5)`.
- **Eyes:** ellipses `#242424`, size `0.115s × 0.175s` (×1.1 wide and ×1.08 tall when close).
  - Centres: x = `s·(0.5 ∓ 0.105) + gaze.x`. y = `0.61s` for the left eye, `0.595s` for the right, plus gaze.y.
  - Highlight when s ≥ 44: an ellipse of white at 0.18 opacity, `0.03s × 0.045s`, anchored top-right and offset (−0.02s, +0.02s).
  - Blink: `scaleY(0.1)`.
- **Mouth**, when s ≥ 24: ellipse `#292929`, `0.035s × 0.045s` (when close: `0.06s × 0.07s`), centred at `(0.535s + gaze.x·0.8, 0.775s + gaze.y·0.6)`.

### 2.4 Mascot behaviour and animation

**Pointer follow** (`MascotFollow`):
- `.near(d)` follows when the pointer is within d points. The details avatar uses 260 and the sign-in mascot 320.
- `.when(hover)` follows while the sidebar or rail row is hovered.
- Math, where v = pointer minus mascot centre:
  - `reach = min(1, |v| / (1.5s))`
  - `look = v/|v| · reach`
  - `close = |v| < 0.75s`
  - Animate with interactiveSpring(response 0.25, damping 0.7).
- Rest: spring(0.6, 0.7) back to look = 0 and close = false.

**Blink**, only when `blinks` is on (details panel, call, tour, sign-in, thinking):
- Loop: wait a random 2.5–6 s.
- Close: easeIn 0.07 s to scaleY 0.1.
- Hold 110 ms.
- Open: easeOut 0.10 s.

**Busy** (avatar state `working`, when not following and reduced motion is off):
- Glances cycle through (−0.8, −0.3), (0.8, −0.3), (0.2, 0.4), (−0.4, −0.6).
- Each move is easeInOut 0.45 s, then a random wait of 700–1100 ms.
- When work stops, easeOut 0.3 s back to 0.

**Morph and colour:**
- Shape change: spring(response 0.55, damping 0.62) on the 96 radii and on the face positions.
- Hue change: easeInOut 0.35 s cross-fade of the fill.

### 2.5 BotAvatar, badges, PersonAvatar, GroupAvatar

**BotAvatar(size, state, photo).** A photo (data URL) is drawn `cover` and clipped to a rounded rect with radius `0.32·size`. Without a photo, it draws the Mascot.

**WorkingBadge** (state working):
- Diameter `0.3·size`, anchored bottom-right, offset (+2, +2).
- A disc in `--warning` with a 2px stroke in `--sidebar` (centred stroke, so 1px sits outside).
- A ripple ring: stroke `--warning` 1.5px; scale `1 + p·1.1`; opacity `0.8·(1−p)`; `p = (t mod 1.4)/1.4`, linear.
- With reduced motion the ring is hidden.

**PrimaryBadge** (the main Bot, shown when not working):
- 13px disc in `--warning`, with a 1.5px ring in `--sidebar` outside it.
- White `star.fill` glyph, 7.15px, bold.
- Anchored bottom-right, offset (+3, +3).

**PersonAvatar:**
- With a photo: a circle crop with a 0.5px `--border` stroke.
- Without: a circle in `--surface-2` with a 1px `--border` stroke.
  - Initials (the first letter of the first two words, uppercased) at `0.38·size`, semibold, `--text`.
  - With no name, or the name "Você": the `person.fill` glyph at `0.44·size`, medium, `--text-muted`.

**GroupAvatar(size).** The cut-out composition:
- Tiles:
  - With 2 or more Bots: the first two Bots.
  - With 1 Bot: [you (PersonAvatar), Bot].
- Tile size `small = 0.66·size`. Tile 0 sits at (0, 0); tile 1 at `(size−small, size−small)`, the bottom-right diagonal, in front.
- The front tile is cut out of the background: behind it, 12 copies of its own silhouette (mascot body, photo rounded-rect or circle, including any badge) filled with `--bg`. Each copy is offset by `ring = 0.05·size` at angles `k·30°`.
  - SVG equivalent: draw the front tile's outline path with `fill: var(--bg); stroke: var(--bg); stroke-width: 2·ring; stroke-linejoin: round` underneath the front tile. Or use `feMorphology dilate radius=ring` on its alpha.
  - Quirk: the cut-out is `Color.bg` even in the sidebar, which is `--sidebar`. Reproduce it if you want pixel parity.
- With `working`, the last tile gets `state: .working`.

**Avatar sizes in use:**

| Size | Where |
|---|---|
| 30 | Sidebar row |
| 34 | Rail item, call bar |
| 20 | Header pill, new-chat picker |
| 26 | Group messages, search palette |
| 16 | Thread faces, thread links, mentions |
| 64 | Details panel |
| 56 | Empty state, group panel, What's new |
| 36 | In-app banner, account button |
| 76 | Call screen |
| 22 | Thinking indicator |
| 84 | Sign-in, tour |

### 2.6 "Thinking" indicator (`BotThinking.swift`)

Used when one Bot is working in its own chat. Layout:
- HStack, spacing 8: a 34×22 figure, then the label (small, `--text-muted`), then an optional "Parar" ghost-sm button.
- Labels: "Na fila" (queued), "Pensando" (thinking), "Chegando" (arriving).
- After a minute, the label gets " · N min" or " · H h M min" appended.
- The label cross-fades over 0.25 s.

`t` is seconds since the indicator appeared.

```ts
const ease = (x: number) => 1 - Math.pow(1 - x, 3);
// 1) mascot (seed, size 22, blinking), anchored bottom-centre:
const pop = ease(Math.min(1, t / 0.35));
const squash = t < 0.6 ? 0 : Math.min(1, (t - 0.6) / 0.25);
const gone = t < 0.85 ? 0 : Math.min(1, (t - 0.85) / 0.2);
//   draw only if gone < 1:
//   scaleX = (0.4 + 0.6*pop) * (1 + 0.25*squash) * (1 - gone)
//   scaleY = (0.4 + 0.6*pop) * (1 - 0.35*squash) * (1 - gone)
//   opacity = pop * (1 - gone)
// 2) three dots in HUES[hue]:
const split = t < 0.85 ? 0 : ease(Math.min(1, (t - 0.85) / 0.3));
const fold  = phase === "arriving" ? ease(Math.min(1, Math.max(0, (t - 1.6) / 0.4))) : 0;
for (let i = 0; i < 3; i++) {
  const side = i - 1;
  const wave = (Math.sin((t - 1.15) * 6 - i * 0.9) + 1) / 2;
  const big = i === 1 ? 1.25 : 1;
  const spread = 11 * split * (1 - fold);
  const angle = t * 4 + i * 2 * Math.PI / 3;
  const orbit = fold * (i === 1 ? 0 : 7);
  const x = side * spread + (i === 1 ? 0 : Math.cos(angle) * orbit);
  const y = -3.5 * wave * (1 - fold) + (i === 1 ? 0 : Math.sin(angle) * orbit * 0.6);
  const d = (i === 1 && fold > 0 ? 7 : (fold > 0 ? 3.5 : 6 * big)) * (0.4 + 0.6 * split);
  const opacity = fold > 0 && i !== 1 ? 0.75 : 0.45 + 0.55 * wave;
  // circle diameter d, centred at (17 + x, 11 + y) in the 34×22 box
}
// Reduced motion: three static 6px dots, hue at 0.8 opacity, gap 4.
```

### 2.7 Other animated pieces drawn in code

**TypingIndicator** (groups, several Bots, and threads):
- Three 5px dots in `--text-muted`, gap 3.
- `wave = (sin(t·5 − i·0.9)+1)/2`, with t = wall-clock seconds.
- Opacity `0.3+0.7·wave`; translateY `−2.5·wave`.
- Then an 8px gap and the label (small, muted).

**CallOrb** (Canvas, 30 fps):
- A circle clip. Base fill: hue at 0.16.
- Four blobs, each `(orbit, speed, phase, size, tint)`: `(.22,.35,0,.62,1)`, `(.28,−.27,2.1,.52,.75)`, `(.18,.46,4.2,.46,.55)`, `(.30,−.18,1.1,.40,.9)`.
- Per blob:
  - `a = t·speed + phase`
  - `wobble = 1 + .12·sin(.9t + i)`
  - centre `(cx + cos(a)·r·orbit·wobble, cy + sin(1.3a)·r·orbit)`
  - diameter `side·size·(1 + level·.35)`
  - colour: hue at `.35 + .45·tint`
- The blob layer is blurred `side·0.09`. t is multiplied by 1.6 while the Bot is speaking.
- Then a radial highlight (white 0.28 → transparent) centred at `(cx − .35r, cy − .45r)`, radius .9r.
- A rim stroke of width `.06·side`: a radial gradient from transparent at .7r to black 0.25 at r.
- The whole orb scales `1 + level·0.06`, easeOut 0.12 s.

**CallWaveform:** bars 2px wide on a 4px pitch, height `max(2, level·H)`, corner radius 1, colour tint at `.35 + .65·level`.

**Voice-memo peaks:** a deterministic pattern from the transcript.

```ts
function peaks(transcript: string): number[] {
  const cps = Array.from(transcript).map(c => c.codePointAt(0)!); let h = 5381n; const M = (1n << 64n) - 1n;
  return Array.from({ length: 28 }, (_, i) => {
    const idx = i % Math.max(1, cps.length);            // Swift uses Character count; same for normal text
    h = (h * 33n + BigInt(cps[idx] ?? 7)) & M;
    return 0.25 + Number(h % 75n) / 100;
  });
}
```

---

## 3. Chat

### 3.1 Bubbles (`MessageBubble`)

**Padding and shape:**
- Padding 12 horizontal, 10 vertical.
- Radius 14 (continuous), no border, no tail.
- Max width 560, aligned left for the Bot and right for you.
- Spacer of at least 32 on the opposite side.

**Bot bubble:** background `--surface`. Content is a MarkdownView (§3.2). While streaming, " ▍" is appended and any trailing "Fontes:" block is hidden.

**Your bubble:**
- Background `--accent-bubble`, text `--accent-on-bubble`, body 13/19, selectable.
- A reply quote at the top when present, 4 above the text:
  - Bar: 3px wide, radius 1.5, onBubble at 0.7.
  - Author: small semibold, onBubble.
  - Text: small, 2 lines, onBubble at 0.8.

**Reactions:**
- The Bot's reaction on your message is a `ReactionBadge`:
  - A 24px circle in `--surface-2` with a 2px stroke in `--bg`, emoji at 13px.
  - Placed at the bubble's outer top corner: top-left offset (−10, −10) on your bubbles, top-right (+10, −10) on the Bot's.
- Your reactions under a Bot message are `ReactionPills`:
  - Height 22, padding 4, emoji 12px.
  - Capsule background accent-fill at 0.18, with a 1px accent-fill border at 0.5.
  - Gap 2; 2 below the bubble.

**Hover actions (`MessageActions`):**
- They spill outward from the bubble's edge: after the end of the Bot's bubble, before the start of yours. Offset 4 horizontally, 4 from the top.
- Buttons are 28×28, icon 15 medium, `--text-muted`, gap 2:
  - `face.smiling` (React, Bot messages only)
  - `arrowshape.turn.up.left` (Reply)
  - `ellipsis` (More)
- They fade in and out over 0.12 s.
- React opens a popover with the ReactionPicker. Choices: 👍 ❤️ 😂 🎉 👀 🙏.
  - Each emoji is 14px in a 26×24 cell; selected cells get accent-fill at 0.2 with radius 6.
  - Padding 2, capsule `--surface-2`, 1px border, pop elevation.

**Rhythm (`ChatRhythm`):**
- 4px between messages from the same author.
- 16px when the author changes, and before and after cards or status lines (author nil).

**Group or pair conversations:**
- A 26px avatar sits beside the last message of a run, bottom-aligned, with a 4px gap. Earlier messages in the run keep a 26px blank space.
- The Bot's name sits above the first message of a run: small, medium weight, in its hue's ink colour, padding-left 8, padding-top 4, 2 above the bubble. Clicking the name opens that Bot's chat.

**Day separator:**
- Caption, `--text-subtle`, centred.
- Padding 8 vertical, plus 12 more above and below inside the list.
- Labels: "Hoje", "Ontem", or day + full month in pt-BR (e.g. "15 de outubro").

**Unread divider** ("NOVAS"): 1px lines in `--accent-ink` on both sides of the word (caption, semibold, letter-spacing 1, ink colour). Gap 8; padding 4+8 vertical.

**Timestamps:** none on messages.

**Entrance:**
- A message under 4 s old that arrives more than 0.5 s after the chat opened fades in with opacity easeOut 0.2 s.
- Opening a chat shows everything at once.
- `OpenTransition` (opacity plus 16px slide-up, spring(0.45, 0.9)) is defined but not used.

**Scroll:**
- The scroll bar is custom: a 3px capsule, `--text-muted` at 0.55, 3px from the right edge, 4px top inset.
- It shows while scrolling and fades 1.2 s after (opacity transition 0.25 s).
- The "↓" button appears when you are more than 80px from the bottom:
  - 36 circle `--surface-2`, 1px border at 0.8, shadow `0 3px 16px rgba(0,0,0,.25)`, icon arrow.down 15 semibold.
  - Placed 8 above the composer. It enters with opacity + scale 0.9, easeOut 0.12 s.
- "Mostrar mensagens anteriores" is a ghost-sm button. Messages load in pages of 120.

**Conversation header** (52 high, floating):
- A centred pill: height 30, padding 8, capsule `--surface-2` (`--surface` on hover).
- Contents: 20px avatar, name (callout, 14 semibold), gap 4.
- On hover, or while the panel is open, a `chevron.right` (10 bold, muted) slides in; it rotates 180° while the panel is open.
- Pairs (two Bots talking): avatars overlap by −6, each ringed 1.5 in `--surface-2`, name "A e B". There is a back IconButton `chevron.left` at the left.

**Drop target:** dashed 2px accent-fill rounded rectangle (radius 14), inset 8, with "Solte para anexar" in callout ink.

### 3.2 Markdown subset (`Markdown.swift`)

**Block level:**
- Paragraph.
- Heading: `#` renders as title 17/600; `##` and `###` render as callout 14/600.
- Bullets with `- `, `* ` or `• `.
- Numbered lists with `1. ` or `1) `.
- Quote with `>`.
- Fenced code (it works mid-stream, before the closing fence arrives).
- Pipe tables with a `|---|` divider row.

Blocks stack with an 8px gap.

**Inline** (Apple's inline-only markdown parser, keeps whitespace): bold, italic, `code` (monospace, no background), strikethrough, and links.

**Links:**
- `--accent-ink` with a single underline.
- The site's favicon is put before each link: 14×14, radius 3, baseline −2, then a space. It comes from `https://host/favicon.ico`, falling back to `https://icons.duckduckgo.com/ip3/host.ico`.

**Lists:**
- Bullet: "•" in `--text-muted`, gap 4, items 2 apart.
- Numbered: "n." with monospaced digits in muted.

**Quote:** `--text-muted`, padding-left 8, a 2px `--border` bar.

**Code block:**
- Background `--bg`, radius 10, 1px border.
- Header row: the language (or "código") in caption subtle on the left, and a ghost-sm button "Copiar" (which becomes "Copiado" for 1.5 s) on the right. Padding 8 horizontal, 2 top.
- Body: mono 12, `--text`, padding 8, horizontal scroll.

**Table:**
- Grid with 8 between columns and 4 between rows.
- Header cells: small semibold muted.
- A divider under the header; cells small `--text`; row dividers at opacity 0.5; padding 2 vertical.

**Sources:**
- A trailing "Fontes:" list (pt or en headers) is removed from the text.
- Its links are re-attached inline onto words that name the site, using `inliningSources()`.
- Links that match nothing would go to SourcesRow chips: capsule h22 `--surface-2`, favicon or index number, caption label, max 8. The Mac app never renders these chips.

### 3.3 Message kinds (`ConversationView.swift`, `MessageRow`)

| Kind | Rendering |
|---|---|
| text, user | Your bubble. Attachments follow it, right-aligned, 4 apart. |
| text, bot | Bot bubble, hover actions, reaction pills. |
| file / attachment | **Images** (`image/*` except SVG) use **ChatImage**: fit inside max 380×320, radius 14, 1px border; click opens. While loading: a 320×200 `--surface` placeholder with radius 14 and a small spinner. On failure it becomes a FileCard. **Other files** use **FileCard**: see below the table. |
| question, open | **QuestionCard**: see below the table. |
| question, answered | **AnsweredQuestion**: `--surface-2`, radius 14, padding 12/10, max 520. The prompt is body medium. The answer row sits on `--surface` with radius 6, padding 8/6: answer text (body, 2 lines) plus a `checkmark` (14 semibold) in `--success`. With no answer: "Sem resposta" in small subtle. Your answer is not repeated as a bubble. |
| approval, pending | **ApprovalCard**: `--surface-2`, radius 14, padding 12, 8 between parts, 1px border in accent-fill at 0.6, max 560. Label: small semibold muted, icon `terminal` (command) / `envelope` (email) / `checkmark.shield` (step). Detail: monospace 13 for commands, on `--bg` with radius 6 and padding 8. Buttons right-aligned: ghost-sm "Agora não" (or "Descartar") and primary-sm "Permitir" (or "Enviar"), shortcut Cmd+Return. |
| approval, decided | One line (small): icon plus verb plus monospace command in subtle, padding-left 4. `checkmark.circle` in success "Permitido"; `checkmark.shield` in success "Permitido: não muda nada" (auto-reviewed); `xmark.circle` muted "Não permitido"; `clock` subtle "Expirou". |
| draft | **DraftCard**: see below the table. |
| chart | **ChartCard**: `--surface`, radius 14, padding 12, max 460. Title body semibold. Chart height 180 (pie 200). Series palette: [accent-fill, text-muted, hue 2, hue 1]. Bars have corner radius 4 and a value label (10 medium muted) above each bar when there is one series. Line charts add point marks. Pie: inner radius 0.55, angular inset 1.5, corner 3, palette [fill, fill at .7, fill at .45, muted, subtle at .6, border]. The legend shows for several series or for pies. Numbers are formatted pt-BR ("1.349", "0,75"). |
| widget | **WidgetCard**: `--surface`, radius 14, padding 12, max 520. A sandboxed page clipped to radius 10, height clamped to 60–640 and resized from the page. CSS variables injected into the page: `--text`, `--muted`, `--surface` (which is surface2), `--border`, `--accent`. Base CSS: `font:15px/1.4 system-ui`; inputs with `--surface` background, 1px `--border`, radius 8, padding 6px 8px; range inputs use `accent-color`. A page button can call `bots.reply(text)`, which fills the composer. CSP: `default-src 'none'`, inline style and script only, images, fonts and media as data: URLs. |
| voice | **VoiceMemoBubble**: `--surface`, radius 14, padding 12/8, max 360. A 36 circle in accent-fill with `play.fill` / `pause.fill` (14 bold, onFill), or a spinner while loading. 28 bars, 3 wide, gap 2, height 26·peak, inside a 28-high row; played bars in accent-ink, the rest subtle. Time "m:ss" (small, monospaced digits, muted). "Ver texto" / "Esconder texto" (small, ink) toggles the transcript (body). |
| status | A label (small), padding-left 4. `info.circle` in muted, or `exclamationmark.triangle` in `--danger` for errors. |
| status (takeover) | **TakeoverRequest**: `--surface-2`, radius 14, padding 12, max 520, 1px border (accent-fill while waiting, otherwise border). Label `hand.point.up.left` + "{name} precisa que você assuma o computador" in callout medium. Body muted. Primary-sm "Assumir controle", or a success / subtle status line. |
| connector_card | **ConnectorCardView**: `--surface`, radius 14, padding 12, max 380, 1px border at 0.6. App logo 32, name body semibold, "Conectado" / "App para conectar" small muted. Then a `checkmark.circle.fill` in ink, or a primary-sm "Conectar". Body small muted. |
| handoff | **HandoffRow**: small. Icon `arrow.triangle.branch` (or `arrowshape.turn.up.left`) in ink, title muted, `chevron.right` 9 semibold subtle that rotates 90° when open. Collapsed: one subtle line, max 520. Expanded: markdown on `--surface`, radius 10, padding 8, with a 2px accent-fill bar at 0.7 on the left. **IncomingHandoff**: centred "Mensagem de [16 avatar] **Name**". **ThreadLink**: centred "Enviou mensagem para [avatar] **Vega** ›" (small, padding 8/2). |
| routine trigger | Centred label: `clock.arrow.circlepath` + "Rotina · {name}" (small medium, muted). Tap shows the instructions on `--surface-2`, radius 6, padding 4. |
| thread summary | Under the message: up to 3 faces (16px, overlapping by −4); "N respostas" (small semibold, `--link`); relative time (caption subtle, pt-BR); `chevron.right` 9. Padding 4/3, radius 6, `--surface` on hover. |

**FileCard** (the "Other files" case for kind file):
- Width 280, padding 8, radius 14, `--surface-2` (hover `--surface-hover`).
- Icon tile 34×40, radius 6, `--surface-hover`, `doc.text` 16 muted (`doc.badge.ellipsis` when the file is missing).
- Name stem: body medium, 1 line.
- Meta: small muted, "PDF · 1,2 MB". When missing: "Não está mais no disco" in danger.
- `arrow.up.forward.square` in subtle appears on hover.

**QuestionCard** (kind question, open):
- `--surface-2`, radius 14, padding 12, max 560, 4 between rows.
- Header: the prompt (body medium) and a close IconButton `xmark` scaled 0.8, 2 below.
- Each option row:
  - Letter badge "A", "B", "C" in an 18×18 square: caption muted on `--surface-hover`, radius 4.
  - Option text: body, up to 2 lines.
  - Row: padding 8/4, min height 32, radius 6, `--surface` (hover `--surface-hover`).
- Shortcuts Cmd+1… pick an option.
- Footer: "Ou responda no chat abaixo" (small subtle). Typing in the composer answers the open question.

**DraftCard** (kind draft):
- `--surface-2`, radius 14, padding 12, max 560.
- Border: 1px accent-fill at 0.7 while pending, otherwise 1px border.
- Header: `envelope` (or `bubble.left.and.text.bubble.right`) muted + "Rascunho de e-mail" / "Rascunho de mensagem" (callout medium); a status badge on the right.
- "Para" and "Assunto" fields: label small subtle in a 56-wide column, value small.
- Body: text on `--bg`, radius 6, padding 8. When editing: a text editor with min height 120 and a 1px `--border-input` outline.
- Note: small muted.
- Buttons: primary-sm "Enviar pelo Mail", secondary-sm "Copiar", ghost "Editar" / "Pronto", and ghost "Descartar" on the right.
- Discarded drafts are at opacity 0.6.
- Status badges (caption): `paperplane` "Aberto no Mail" success, `doc.on.doc` "Copiado" success, `trash` "Descartado" subtle.

**Working indicators.**
- One Bot in its own chat: BotThinking (§2.6), padding-left 4, 16 above.
- Groups and threads: TypingIndicator with "Trabalhando…", "Na fila…", "{name} está trabalhando…" or "{a, b} estão trabalhando…", plus a "Parar" ghost-sm button.

---

## 4. Chrome components

### Window
- The title bar is hidden; the traffic lights sit in the 52-high top row.
- On Windows: use `titleBarStyle:'hidden'` plus `titleBarOverlay`, keep a 52px top row, and remember the window controls go on the right side, over the conversation or panel.

### Sidebar (`SidebarView.swift`, `BotKitUI/Sidebar.swift`)
Background `--sidebar`, then a 1px `--border` divider.

**Top row:**
- 52 high, padding 8, 12 below.
- Right-aligned IconButtons at 36: `magnifyingglass` ("Buscar (⌘K)") and `plus`, gap 4.

**Offline notice:** InlineError ("Sem conexão com o agente…" in small muted, secondary-sm "Tentar novamente"), padding 12 horizontal, 8 below.

**List:** 2 between rows, padding 8 horizontal.

**BotRow:**
- Height 46, padding 8 horizontal, radius 10.
- Background: selected `--surface-2`, hover `--surface`, otherwise transparent.
- HStack, spacing 10:
  - 30px avatar. The mascot follows the pointer while the row is hovered. A group shows a GroupAvatar at 30.
  - Text column, 1 between lines:
    - Name: body semibold `--text`, 1 line, plus an optional **RoleTag** 4 to its right (caption muted, padding 6/1, radius 5, `--surface-2`, 0.5px border at 0.6).
    - Preview: small `--text-muted`, 1 line, plain text.
  - On the right: `pin.fill` (10, subtle) when pinned and read, or a 7px unread dot in `--unread`.
- Preview text rules:
  - "Trabalhando…" while working.
  - "Rascunho: …" when there is a saved draft.
  - "Você: …" for your last message.
  - "Enviou {file}" for files; "🎤 Áudio: …" for voice; "Pediu sua permissão" for approvals.
  - Markdown is stripped; only the first line shows.
- Sort order: pinned first, then newest.

**Bottom bar:**
- Padding 14 horizontal, 12 vertical, gap 8.
- Account button: PersonAvatar 36.
  - Hover: scale 1.06 and a 2px ring in `--text` at 0.35, 2px outside.
  - Press: scale 0.9 with spring(0.2, 0.6), then back with spring(0.3, 0.7).
- **"Conectar aplicativos" pill:**
  - Height 35, fills the width, capsule `--surface` (hover `--surface-2`), 1px inside border at 0.7.
  - Text: 15 regular `--text`.
  - Logo fan: product logos at 15px, each with 1.5px padding on a radius-5.5 tile in the pill colour, overlapping by −4.
  - On hover the fan spreads (gap +1); each logo tilts ±10° from the middle outward and lifts 1px, with spring(0.35, 0.55).
  - Logo count = `clamp(2 + floor((sidebarW − 280)/22), 1, 7)`, in the order drive, calendar, gmail, github, notion, slack, linear.
- **UpdateButton**, only when an update is ready:
  - A 32 circle in the system accent with `icloud.and.arrow.down` (14 semibold, white).
  - On hover it expands to a capsule with "Atualizar" (callout semibold), padding 12, spring(0.32, 0.82).
  - It appears with scale 0.4 → 1 and opacity, spring(0.45, 0.6), 0.2 s delay.

**Rail** (sidebar width 92):
- Items are 48×48, radius 14. Background: selected `--surface-2`, hover `--surface-hover` at 0.6.
- Avatar 34. Unread dot 8, at the top-right offset (−4, +4). Gap 4.
- At the bottom: update button, IconButtons 36 `plus` and `square.grid.2x2`, and the account button; gap 8, padding 12 at the bottom.

### Composer (`Chat.swift`, `Composer`)
**Container:**
- `--surface-2`, radius 18 continuous, 1px `--border`.
- Padding: 8 left, 6 right, 6 top and bottom. Min height 44.
- VStack with 4 between rows. Rows that can appear above the field:
  - A dictation message.
  - A reply preview: ReplyQuote with author "Respondendo a X", plus a 22 circle in `--surface-2` with `xmark` 11 semibold. It moves in from the bottom with opacity.
  - Attachment chips in a horizontal scroll, gap 4:
    - Thumbnail 28, radius 4; name small, middle-truncated.
    - `xmark.circle.fill` in subtle to remove.
    - Padding 2 left, 4 right, 2 vertical; max width 220; `--surface-hover`, radius 6.

**Main row** (HStack, spacing 8, centred):
1. `plus` IconButton 28. When "Ensinar uma tarefa" is available it opens a popover menu:
   - Width 240, padding 4.
   - Rows 34 high, padding 8, radius 6, hover `--surface-hover`; icon in an 18 column, title body.
   - Items: `paperclip` (muted) "Anexar arquivos", `record.circle` (danger) "Ensinar uma tarefa".
2. Text field: body 13/19, plain, grows 1–8 lines. Placeholder "Mensagem para {Bot}" in subtle. Enter sends; Shift+Enter or Alt+Enter adds a new line.
3. Mic (**DictationButton**):
   - 28 frame, `mic` 16 regular `--text-muted`, no background.
   - While listening: a `--danger` circle with `stop.fill` (11 semibold, onDanger), and a halo in danger at 0.25 that scales `1 + level·0.6`, easeOut 0.12 s.
   - Text above while listening: "Ouvindo… fale à vontade. Para parar, toque no botão vermelho."
4. Action button, a filled IconButton 28 (accent-fill circle with onFill glyph at 12.9px, medium):
   - `arrow.up` when there is text or an attachment;
   - otherwise `stop.fill` while a Bot works;
   - otherwise `waveform` to call (hidden in groups).

**Above the composer** (8 apart):
- **Banner:** padding 12/8, `--surface`, radius 10. Title small `--text`, detail caption muted, 1 between them. A secondary-sm action on the right.
- **SkillSuggestions** ("/"): a list on `--surface` with radius 14 and a 1px border, padding 2 vertical. Rows 34 high, padding 8: `sparkles` 13 muted in an 18 column, "/slug" small semibold, name small muted. Up to 6 rows.
- **MentionSuggestions** ("@"): capsules 26 high in `--surface-2`, padding 4, 16px avatar plus "@Name" (small).
- **ReadOnlyPill**, which replaces the composer in Bot-to-Bot threads: capsule 32 high in `--surface-2`, padding 12, `lock` + "Somente leitura" (small muted).

### Buttons (`Buttons.swift`)

**BotButtonStyle:** always a capsule.

| Variant | Background | Text |
|---|---|---|
| primary | accent-fill | accent-on-fill |
| secondary | `--surface-2` | `--text` |
| ghost | transparent | `--text-muted` |
| danger | `--danger` | `--on-danger` |

| Size | Height | Padding | Font |
|---|---|---|---|
| sm | 24 | 8 horizontal | small (12/400) |
| md | 32 | 12 horizontal | callout (14/600) |

- Pressed: background at 0.8 opacity; a pressed ghost gets a `--surface-hover` capsule overlay.
- Disabled: opacity 0.45.
- All transitions easeOut 0.12 s.
- Loading: the label turns transparent and a small spinner shows in the text colour.

**IconButton:**
- A circle, default 28 (36 in the sidebar).
- Glyph `size·0.46`, medium weight. Colour `--text` when the size is over 28, otherwise `--text-muted`.
- Background `--surface-2`, hover `--surface-hover`. Filled variant: accent-fill with onFill glyph.
- Tooltip shows the label.

**Other buttons:**
- **CallButton:** a circle at 36, 40 or 52 with glyph `size·0.36` semibold. Hang-up: `--danger` with onDanger glyph. Mute when on: `--text` fill with `--bg` glyph.
- **RecordButtonStyle:** height 34, padding 12, radius 6, `--danger`, white callout medium text.
- **AuthPrimaryButton:** full width, height 46, radius 14, `--accent` fill, onAccent body semibold. Disabled: `--surface-2` with subtle text.
- **Auth field:** height 46, radius 14, `--surface`, padding 12. Stroke 1px `--focus` when focused, otherwise `--border-input` at 0.5. "Continuar com Google/GitHub" uses the same outlined look.
- **Sign-in text links:** small, `--link`, padding 4 vertical.
- **HeaderPill:** see §3.1.

### Toggles, segments, chips, menus
- **Toggles** are native macOS switches at small control size; the code never styles them.
  - Approximate them as a 32×18 track with a 16px white knob.
  - On colour: the SwiftUI tint. Inside a conversation or panel that is accent-ink. In the sidebar and overlays it is the system accent, about `#007AFF` light / `#0A84FF` dark, because the app ships no AccentColor asset.
  - Off track ≈ black at 0.09 (light) / white at 0.15 (dark).
- **Segmented pickers:** the native control appears in the memory-type picker, the QR dialog and the setup account picker.
- **SegmentTabs** (details-panel tabs):
  - Capsules 24 high, padding 10 (5 when compact), small text, gap 2.
  - Selected: `--text` on a `--surface-2` capsule. Unselected: `--text-muted`.
  - Changes animate with spring(0.32, 0.86); the tab content swaps instantly.
- **Chip:** height 24, padding 10, small. Selected: `--text` background with `--bg` text. Unselected: `--surface-2` with muted text. Connector category tabs are the same at height 28.
- **ChoiceMenu** (a settings value with a dropdown): "Value␣␣⌄", small `--text`, chevron.down 9 semibold muted, borderless. It opens a menu with a checkmark on the current value.
- **Right-click / "…" menu (AppMenuCard):**
  - Min width 240, padding 2, `--surface`, radius 14, 1px border at 0.8, shadow `0 8px 36px rgba(0,0,0,.35)`.
  - Rows 38 high, padding 8, radius 10, hover `--surface-2`.
  - Row icon 15 in a 22 column, muted (danger for destructive rows). Title body. Optional value small muted; chevron 11 semibold.
  - Divider: 1px border, inset 8, 2 vertical.
  - Reactions row: 38×38 cells, emoji 22, radius 10, hover `--surface-2` and scale 1.12.
  - Opens at the pointer +4 (flips above when it would overflow, 12 margin; clamped 8 from the right) with opacity + scale 0.97 from top-left, easeOut 0.12 s. Closes in 0.1 s.
  - Submenus open beside the row and close after a 180 ms grace period.
- **HoverRowStyle** (pickers): `--surface-hover` with radius 6 on hover or press.

### Sheets, modals, palettes
- **OverlaySheet** (Settings, Connectors, Setup, What's new):
  - Black 0.5 dim; click outside closes.
  - Card `--bg`, radius 14, 1px border, modal elevation.
  - Close: IconButton `xmark` 28 at the top-right, padding 12; Esc closes.
  - Kept at least 20 from the window edges.
  - Fades in and out, easeOut 0.12 s.
- **Small dialogs** (About, Update, QR):
  - Black 0.45 dim. Card `--surface`, radius 18, 1px border at 0.8, shadow `0 12px 60px rgba(0,0,0,.4)`.
  - Enter and exit: scale 0.96 + opacity.
  - Widths: About 360, Update 420, QR 400. Padding 16–20.
  - Close: `xmark` 13 semibold muted in 28, padding 8.
- **Search palette (Cmd+K):**
  - Black 0.72 dim. Card 560 wide, `--surface`, radius 14, 1px border, shadow `0 10px 60px rgba(0,0,0,.4)`, centred.
  - Field row: height 44, padding 12, `magnifyingglass` muted, body text.
  - Filter row: sm buttons Tudo / Mensagens / Bots / Grupos / Arquivos / Rotinas, secondary when selected and ghost otherwise, gap 2. Tab cycles the filter.
  - A divider, then a list (max height 380, padding 4). Rows 46 high, padding 8, radius 6, selected `--surface-2`; 26 avatar or icon; title body, subtitle small muted; checkmark when applicable.
- **New-chat picker ("Para:"):**
  - 300 wide, padding 4, `--surface`, radius 14, 1px border, shadow `0 8px 40px rgba(0,0,0,.35)`.
  - Placed at x = sidebar width + 12, y = 8.
  - Field row 32 high: "Para:" small subtle, field body.
  - Rows 30 high, icon 20 muted: `plus` "Criar novo Bot", `person.2` "Criar chat em grupo", `square.and.arrow.down` "Importar…". Then the Bots with 20px avatars.
- **Settings:**
  - Left column 190 wide, `--sidebar`, padding 8 (+8 top).
  - **SideTab:** 30 high, padding 8, radius 6; icon 13 in an 18 column, small text. Selected: `--text` on `--surface-2`. Hover: `--surface-hover`. Otherwise muted.
  - A 1px divider, then content with padding 20/16. Page title: title semibold. Sections 16 apart.
  - **SettingsGroup:** a small muted title (padding-left 2, 4 above the card). Card `--surface`, radius 14, 1px border at 0.6, padding 4 vertical, rows 2 apart.
  - **SettingsRow:** padding 12/8. Title small semibold; detail small muted, 2 below. 16 between text and control.
  - Usage stat cards: padding 12, `--surface`, radius 14, border 0.6; value 26 semibold.
- **Details panel:**
  - Content starts 40 from the top. Close (`xmark` 13 semibold) and share (`square.and.arrow.up` 14) are 32 circles in `--surface-2` at the top-right (10 from the top, 12 from the right).
  - Padding 16 horizontal. Avatar 64 at 24 from the top, editable: a `pencil.circle.fill` (18) badge appears on hover.
  - Name: title; double-click renames. Label: small subtle.
  - SegmentTabs: Detalhes / Biblioteca / Computador.
  - Sections: title small muted, then a card with padding 12, `--surface`, radius 14. Sections 16 apart.
  - **RoutineCard:** `--surface-2`, radius 10, padding 8; opacity 0.75 when off.
  - Library rows: 32 high, `doc` icon, 1px border separators.
- **Avatar editor popover** (300 wide, padding 12):
  - Tabs as sm buttons (secondary when selected, ghost otherwise): Mascote / Sortear / Foto, plus ghost "Padrão".
  - "Personagens": Bix at 40px with its label.
  - A 6-column grid of 30px mascots (padding 4); the current one gets a 1.5px circle ring in `--text` at 0.7.
  - A 6-column grid of 22px hue dots (padding 3); the current one gets a 2px `--text` ring.
  - Sortear: 8 random mascots at 44px in 4 columns, plus "Sortear de novo" (`dice`).
- **Panel slide:** the panel moves in from the trailing edge with spring(0.32, 0.86).

### Toasts and notices
- **InAppBanner** (another chat got news while the app is in front):
  - Top-right, 48 from the top, 12 from the edge, max width 380.
  - Padding 12/8, `--surface`, radius 18, 1px border at 0.8, shadow `0 8px 36px rgba(0,0,0,.35)`.
  - 36px avatar; title 14 semibold, 1 line; body 13 `--text-muted`, 2 lines.
  - Moves in from the top with opacity, spring(0.38, 0.82). Auto-dismisses after 4 s, but stays while hovered. Swiping up by 20 dismisses. Exit: easeOut 0.2 s. Plays the "Pop" sound. Click opens the chat.
- **CallBar** (minimised call):
  - Capsule `--surface`, shadow `0 4px 24px rgba(0,0,0,.18)`, 1px border at 0.6. Max width 440, 60 from the top.
  - Moves in from the top with opacity, spring(0.4, 0.86).
  - Contents: 34px avatar (scale `1 + level·0.12`), the waveform or status text, and 36px call buttons.
- **CallScreen:** a 150px orb behind a 76px avatar; name title semibold; timer small with monospaced digits; transcript max 560 wide; buttons 52.

### Empty, offline and onboarding screens
- **EmptyStateView:**
  - Mascot for seed `"empty"` at 56; spacing 16; padding 32.
  - "Seu primeiro Bot" (display), then a muted body centred: "Um Bot tem o próprio espaço…".
  - Primary md button "Criar Bot".
- **OfflineView:** max width 420. Title "Não consegui falar com o agente", then muted body text, a monospace snippet on `--surface-2` (radius 6, padding 8), and a secondary "Tentar agora".
- **Sign-in:** max width 360. Mascot `m:7:3` at 84 that follows within 320 and blinks. Title display semibold; subtitle body muted; auth fields and buttons 8 apart; footer caption subtle.
- **Onboarding tour:**
  - Max width 520, padding 20. Illustration 220 high. Title title semibold; text body muted, max 380.
  - Dots: capsules 7 high, 7 wide (18 when active); active `--text`, inactive subtle at 0.4; gap 4.
  - Buttons md. Steps transition with insertion = move from trailing + opacity, removal = opacity, spring(0.45, 0.85).
  - Drawings:
    1. Mascot `m:0:3` at 84, with a typing pill (44 high, capsule `--surface-2`, 38 ms per character, "▍" caret, `arrow.up.circle.fill` 22).
    2. A 300×190 desktop: gradient hue 9 at 0.55 → hue 3 at 0.35, radius 10; mascot `m:7:4` at 58; the cursor moves easeInOut 1.6 s back and forth, forever.
    3. Three mascots `m:6:2`, `m:3:3`, `m:9:5` at 66/82/66 with capsule labels; they pop in 160 ms apart with spring(0.5, 0.7).
    4. A notification card (`--surface-2`, radius 14, border, shadow `0 6px 32px rgba(0,0,0,.18)`) drops 60 with spring(0.55, 0.7), 0.15 s delay.
- **What's new:** mascot `m:0:4` at 56; "Novidades" title. Each item: an icon tile 38×38, radius 10, `--accent` at 0.12, glyph 17 medium in `--accent`; title body semibold; text small muted. Primary "Entendi".
- **Setup checklist:** rows have padding 12, `--surface`, radius 14. Status icon 22: `checkmark.circle.fill` in success, `circle.dashed` in subtle, `exclamationmark.circle.fill` in danger, or a spinner. Brain tiles are `--surface-2` with radius 10 and a 1.5px system-accent stroke when selected.

### Icons: SF Symbols → Lucide

Matching sizes: SF glyphs at point size N render about N to 1.15N px. Use Lucide at about the same px. Stroke width 1.75 for regular weight, 2 for medium and semibold, 2.5 for bold.

| SF Symbol | Lucide | SF Symbol | Lucide |
|---|---|---|---|
| xmark | X | xmark.circle.fill / xmark.circle | CircleX |
| plus | Plus | minus.circle | CircleMinus |
| magnifyingglass | Search | ellipsis | Ellipsis |
| chevron.right/left/up/down | ChevronRight/Left/Up/Down | arrow.up / arrow.down | ArrowUp / ArrowDown |
| arrow.up.circle.fill | CircleArrowUp | arrow.down.circle | CircleArrowDown |
| arrowshape.turn.up.left(.fill) | Reply | arrow.triangle.branch | GitBranch |
| face.smiling | SmilePlus | checkmark | Check |
| checkmark.circle(.fill) | CircleCheck | checkmark.shield | ShieldCheck |
| exclamationmark.circle(.fill) | CircleAlert | exclamationmark.triangle | TriangleAlert |
| info.circle | Info | questionmark.circle | CircleHelp |
| doc / doc.text | File / FileText | doc.badge.ellipsis | FileQuestion |
| doc.on.doc | Copy | paperclip | Paperclip |
| folder | Folder | square.and.arrow.up | Share |
| square.and.arrow.down | Import | square.and.arrow.up.on.square | Share2 |
| plus.square.on.square | CopyPlus | square.on.square | SquareStack |
| arrow.up.forward.square / arrow.up.right.square | SquareArrowOutUpRight | arrow.up.forward.app | AppWindow |
| arrow.up.left.and.arrow.down.right | Maximize2 | arrow.left.arrow.right | ArrowLeftRight |
| trash | Trash2 | pencil / pencil.circle.fill | Pencil / PencilLine |
| pin / pin.fill / pin.slash | Pin / Pin / PinOff | star / star.fill | Star |
| bell.badge | BellDot | eye / eye.slash | Eye / EyeOff |
| lock / lock.shield | Lock / LockKeyhole | link | Link |
| number | Hash | list.bullet | List |
| sparkles / sparkle | Sparkles / Sparkle | dice | Dices |
| mic / mic.fill / mic.slash(.fill) | Mic / Mic / MicOff | waveform | AudioLines |
| stop.fill / stop.circle(.fill) | Square (filled) / CircleStop | record.circle | CircleDot |
| play / play.fill / pause.fill | Play / Play / Pause | pause.circle | CirclePause |
| speaker.wave.2 | Volume2 | phone.bubble | PhoneCall |
| envelope | Mail | paperplane | Send |
| bubble.left | MessageCircle | bubble.left.and.bubble.right / bubble.left.and.text.bubble.right | MessagesSquare |
| text.bubble | MessageSquareText | terminal | SquareTerminal |
| desktopcomputer | Monitor | laptopcomputer | Laptop |
| desktopcomputer.trianglebadge.exclamationmark | MonitorX | iphone | Smartphone |
| moon.zzz / moon | Moon | sun.max | Sun |
| circle.lefthalf.filled | SunMoon (or Contrast) | dot.radiowaves.left.and.right | Radio |
| hand.point.up.left | Pointer | cursorarrow | MousePointer2 |
| clock | Clock | clock.arrow.circlepath | History |
| gearshape(.fill) | Settings | chart.bar | ChartColumn |
| person.fill | User | person.2 | Users |
| person.crop.circle | CircleUser | rectangle.portrait.and.arrow.right | LogOut |
| square.grid.2x2 | LayoutGrid | puzzlepiece.extension | Puzzle |
| chevron.left.forwardslash.chevron.right | Code | book / book.closed | BookOpen / Book |
| icloud.and.arrow.down | CloudDownload | gift | Gift |
| safari | Compass | qrcode.viewfinder | ScanQrCode |
| circle.dashed | CircleDashed | bolt / atom / cloud | Zap / Atom / Cloud |
| forward | FastForward | app / questionmark.app | AppWindow / FileQuestion |
| g.circle.fill | (use the Google "G" logo) | camera.fill | Camera |

---

## 5. Animations and springs

SwiftUI `spring(response, dampingFraction)` uses mass 1, stiffness `(2π/response)²` and damping `4π·dampingFraction/response`. These values plug straight into framer-motion (`type:"spring", stiffness, damping, mass:1`) or react-spring.

| Use | response / damping | stiffness | damping |
|---|---|---|---|
</task_result>
</task>