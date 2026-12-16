# Port of the Mac 1.2 living pages and Hoje/Ajuste comparisons

Screens for the pages the data layer already reads (`port-1.2-data.md`: store actions, `derive.pageInfo`,
`lib/pages.ts`). Texts are the Mac's, in Portuguese. Tests: `test/port-12-pages.test.ts` (same vectors as
`BotKitUI/Tests/PagesTests.swift`).

## Ported

| BotWin | Mac source | Notes |
|---|---|---|
| `screens/pages/pageCharts.ts`: `renderCharts(html, locked)`, `renderBars(html)`, `CHARTS_CSS`, `niceStep`, `niceMax`, `chartNumber` | BotKitUI `PageCharts.swift` | `<figure data-chart='{…}'>` drawn as plain SVG (bar, hbar, line, donut/pie), the data kept on the figure; `ul.bars` lengths from `data-value`. No chart dependency. |
| `screens/pages/pageDocument.ts`: `cleanPage`, `pageBody`, `pageVars`, `pageDocument(page, mode, vars, thumbScale)`, `pageScript(edit)`, `PAGE_CSP` | `Pages.swift` `PageDocument` | Same CSS (pdf.ts's scale, the ready-made blocks, tabs, change marks) and the same bridge (links, marks fading, the formatting bar, save after 2 s, `apply` of the Bot's version block by block). The bridge speaks `postMessage` (`{ page: 1, … }`) instead of WebKit's handlers; the link's address is asked by the app (an iframe has no `prompt`). |
| `screens/pages/look.ts`: `currentPageVars(seed, dark)`, `lightPageVars(seed)`, `pageAccent` | `PageDocument.vars`, `WidgetPage.accent` | The app's tokens (the app's theme, not the system's); the Bot's deep colour as accent. |
| `screens/pages/PageCard.tsx`: `PageCard({ m })` or `PageCard({ id, title? })`, `PageUpdateRow` | `Pages.swift` `PageCard`, `PageUpdateRow`; `ConversationView.swift` "widget" case | A message with `payload.page` gets the card, one with `payload.page_update` the line "Atualizei … · vN  Ver o que mudou". Writing: skeleton and "Escrevendo a página…"; deleted: "Página apagada". |
| Card picture | `PageSnapshot` / `PageSnapshots` (macOS) | Made once by the main process (`src/main/features/pages.ts`, `pages:snapshot`): one hidden offscreen window, one page at a time, 4 s at most, 250 ms to settle, then kept in memory by page, version, theme and accent. The card's size is fixed (324×132), so nothing is measured and nothing is re-made while the window resizes (the Mac's CPU loops). 2× pictures on 2× screens. If a picture can't be made, a sandboxed frame with no script stands in (the Mac's fallback). |
| `screens/pages/PageView.tsx`: `PageHost`, `PageScreen({ id, onClose })` | `Pages.swift` `PageView` (macOS), `PagesModel.swift` `PageScreen`, `App.swift` `OpensPages` | Header (Bot, title, "· atualizada hoje 9:00" / "· editando" / "· salvando…", "Rafa mexendo junto" or the routine chip, Versão N menu, Ler/Editar, Exportar PDF, ⋯ with Copiar link / Manter atualizada… or "Atualiza …" / Parar de atualizar / Apagar página), the conflict notice (Ver as dele / Juntar), the old-version notice (Ver a atual / Voltar a esta versão…), the confirmations, and "Pedir mudança ao …" at the bottom. Editing is frozen while you type (a new version comes in by `apply`, not by reloading). Unsaved text is saved before Ler or closing. |
| Exportar PDF | `PageExport.pdf`, `PageScreen.export` | `pages:pdf` prints the print html (light, no marks) in a hidden window to A4, then "Salvar como". Errors: "Não deu para gerar o PDF da página." / "O PDF não foi salvo: …". |
| Nothing loads from outside | `PageBlocker`, `WidgetPage.csp` | In the app: a sandboxed iframe (`allow-scripts` only) with the CSP `default-src 'none'`. In the main process: the `bots-pages` session cancels every request that isn't `data:`/`about:`/`blob:`, and JavaScript is off there (the charts are drawn before). |
| `lib/pagesExtra.ts`: `compareVideo(approval, message)`, `compareAspect`, `arrangementLabel`, `changeAsked`, `changeMessage`, `compareBoxHeight`, types `CompareVideo`, `CompareClip`, `CompareArrangement` | `CompareClips.swift` `compareVideo/clip`, `CompareVideo.swift` | Pure. |
| `screens/pages/CompareVideo.tsx`: `CompareVideoPlayer({ video })`, `CompareAnswers({ a, m })`, `askChange(a, conv, text)` | `CompareVideo.swift` `CompareVideoPlayer`, `FullScreenCompare`; `Chat.swift` ApprovalCard's compare foot; `CompareClips.swift` `askChange`, `compareURL` | #0d0d0d player, muted, loop, 0,5x; chips Pausar/Tocar, Loop, 0,5x/1x, layout ("Lado a lado" / "Um em cima do outro") keeping the moment; click: full screen with controls and Fechar. The clip comes from this PC or the Storage copy (waits up to 20 s for its row). Recusar / Mudar / Aprovar (Ctrl+Enter); Mudar's line "O que mudar? · ex.: \"mola mais suave\"" sends "Mudar: …" first, then refuses 1.5 s later (and clears the "Por quê?" a refusal would ask). |

## Mount points for other areas

- **Conversation** (`screens/conversation/Message.tsx`, the `"widget"` case): when `pageRef(m)` (from `lib/pages.ts`) is not null,
  render `<PageCard m={m} />` from `screens/pages/PageCard.tsx` instead of `WidgetCard` (it handles both the card and the
  update line). `payload.html` is only for apps that don't know pages.
- **Conversation** (the approval card, `screens/conversation/Cards.tsx` `ApprovalMessage`): with
  `const video = compareVideo(a, m)` (re-exported by `screens/pages/CompareVideo.tsx`, defined in `lib/pagesExtra.ts`):
  show `<CompareVideoPlayer video={video} />` under the title, and while pending `<CompareAnswers a={a} m={m} />` instead of
  the usual buttons. Once refused, the foot says `changeAsked(a) ? "Você pediu para mudar" : "Você recusou"`, and the
  refused line / "Por quê?" shows only when `!changeAsked(a)` (as `ConversationView.swift` does).
- **Shell** (`App.tsx`, `MainLayout`): mount `<PageHost />` from `screens/pages/PageView.tsx` once (next to `<CallScreen />`).
  It opens whatever is put in `openPageId` (a card's Abrir via `openPage(id)` in `screens/pages/usePage.ts`, or a
  `bots-app://pagina?id=…` link through the store's `openPageLink` / `handleOfferLink`) and clears it.
- **Links**: `screens/onboarding/Services.tsx` should pass `bots-app://pagina` links to `handleOfferLink` (already noted in
  `port-1.2-data.md`).
- The Mac has **no list of pages** (no Library, panel or sidebar entry): pages are reached from their cards and links only.
  `PageCard({ id })` is there if one is wanted later.

## Not ported

- **A window of its own per page.** The Mac opens each page in its own window; here it's one window inside the app's window
  (opening another page replaces it). A second Electron window would need its own store and connection.
- **iPhone layout** (`#if os(iOS)` parts: toolbar, keyboard bar, "Descartar o que não foi salvo?"): not a desktop thing.
- **Inter embedded in the page.** The Mac embeds its Inter font as a data URL; BotWin ships no Inter file, so pages use
  Inter when installed, else Segoe UI Variable (the app's own font).
- **`previewPage` debug default** (AppModel opening a page at launch): Mac debug only.
- Not verified on Windows or in the running app: no account could be signed in from here. The pure parts are tested;
  the screens type-check.
