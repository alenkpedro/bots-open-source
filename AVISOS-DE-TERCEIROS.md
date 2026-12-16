# Avisos de terceiros

Os Bots são distribuídos sob a [AGPL-3.0](LICENSE). Algumas partes vêm de outros projetos ou usam recursos de
terceiros, cada um com a sua licença, todas compatíveis com a AGPL-3.0. Os avisos de copyright e de licença
exigidos por elas estão aqui.

## Código adaptado de outros projetos

### OpenBot (MIT)

Partes de `botd/src/reviewer.ts` (padrões de aprovação, de `server/src/approvals/policy.ts`),
`botd/src/untrusted.ts` (de `server/src/untrusted-content.ts`) e a ideia de mascarar segredos de
`botd/src/browser-guard.ts` (de `agent-computer/src/secret-masking.ts` e `challenge.ts`).

### opendots (MIT)

O ciclo das chamadas de voz em `botd/src/call-link.ts`, `botd/src/voice.ts` e `BotMac/Sources/Call.swift`
(`VoiceService` begin/expire e `resumePending`).

### Clicky (MIT)

O cursor que acompanha o Bot na tela, em `BotMac/Sources/CursorBuddy.swift` (de `AgentGhostCursor` e
`OverlayWindow`) e `botd/src/cursor-buddy.ts` (de `ActionLocator`, em `ComputerUseGateway.py`), e as curvas e
cores da ilha do notch em `BotMac/Sources/NotchIsland.swift`.

Os três projetos acima estão sob esta licença, com os avisos de copyright abaixo:

```
OpenBot:  Copyright (c) 2026 CopilotKit
opendots: Copyright (c) Atai Barkai
Clicky:   Copyright (c) 2026 Farza

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Fonte

A fonte Inter (`BotKitUI/Sources/BotKitUI/Fonts/`, `botd/src/assets/`, `BotWin/src/renderer/assets/fonts/`),
Copyright 2020 The Inter Project Authors, está sob a SIL Open Font License 1.1, cujo texto vai junto de
cada cópia (`OFL.txt`).

## Dependências

As dependências não ficam neste repositório: o npm e o Swift Package Manager baixam cada uma com a sua licença.
As principais:

| Onde | Pacote | Licença |
| --- | --- | --- |
| botd | `ai`, `@ai-sdk/*` (Vercel AI SDK) | Apache-2.0 |
| botd | `@electric-sql/pglite` | Apache-2.0 |
| botd | `@playwright/mcp` | Apache-2.0 |
| botd, BotWin | `@supabase/supabase-js` | MIT |
| botd | `@whiskeysockets/baileys` | MIT |
| botd | `libsignal` (dependência do Baileys) | GPL-3.0 |
| botd | `croner`, `uqr`, `ws`, `zod` | MIT |
| botd, BotWin, relay | `sharp` e `@img/sharp-libvips-*` (dependências indiretas) | Apache-2.0 e LGPL-3.0-or-later |
| BotWin | `electron`, `react`, `react-dom`, `zustand`, `qrcode`, `vite` | MIT |
| BotWin | `@huggingface/transformers`, `pdfjs-dist` | Apache-2.0 |
| BotWin | `lucide-react` | ISC |
| BotWin (só na compilação) | `javascript-obfuscator` / `rollup-plugin-obfuscator` | BSD-2-Clause / MPL-2.0 |
| relay (só na compilação) | `wrangler` | MIT ou Apache-2.0 |
| Mac e iPhone | `supabase-swift` | MIT |
| Mac e iPhone | `swift-crypto`, `swift-asn1`, `swift-http-types` (via supabase-swift) | Apache-2.0 |
| Mac e iPhone | `swift-clocks`, `swift-concurrency-extras`, `swift-issue-reporting`, `xctest-dynamic-overlay` (via supabase-swift) | MIT |

A GPL-3.0 do `libsignal` é compatível com a AGPL-3.0 (seção 13 das duas licenças). As LGPL-3.0 entram como
bibliotecas separadas, que podem ser trocadas.
