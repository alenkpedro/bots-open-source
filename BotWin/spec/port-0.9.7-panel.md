# Port of the Mac 0.9.7 right panel (since 717b81b)

Area: `src/renderer/screens/panel/`. Built on the data layer in `port-0.9.7-data.md`.

## Ported

| Feature (commit) | File |
|---|---|
| Bot panel like the iPhone (655e94b): mascot 72, name 20 bold, label · engine, live state with a dot (Agente desligado / Pausado com todos os Bots / Esperando você / Trabalhando agora · N tarefas / Livre), actions Nova rotina / Ver a tela / Editar, tabs Info / Documentos / Links / Mídia | `RightPanel.tsx` (DetailsPanel), `PanelParts.tsx` |
| Info rows with an icon: Como trabalha (Instruções, Motor, Modelo, Conta, Reserva, Habilidades, Memória), Rotinas with on/off toggles, Uso, O que pode acessar (Computador, Comandos, Apps conectados "N de M"), Bot principal / Tornar Bot principal, Ocultar | `RightPanel.tsx` (BotInfo, Access), `Brain.tsx` (BrainRows) |
| Documentos (coloured type tile, size · when), Links (from the chat, newest first, logo, site, path), Mídia (3-column grid, play mark, "N fotos, N vídeos"), empty states | `PanelParts.tsx` (PanelFiles) |
| Narrow panel never overflows (d6dd4e1): the column follows the panel's width, titles keep their room and cut the value, tabs go compact under 330 px and scroll sideways | `PanelParts.tsx` (useWidth, PanelTabs), `panel.css` |
| Panel 500 px by default (34e93b9): new pref key `panelWidthV2` so old 280 widths start over, minimum 300, double-click resets to 500 | `lib/prefs.ts`, `lib/store.ts`, `App.tsx` (small edits) |
| Função in a big window with a counter, up to 20 000, never cut, Ctrl+Enter saves (4fd9ab6, 7a84447) | `RightPanel.tsx` (JobEditor) |
| Editar (name + label), Habilidades, Memória, a routine, Tela de <Bot>: each in a window | `RightPanel.tsx`, `PanelParts.tsx` (PanelSheet) |
| Motor keeps the reserve; Modelo, Conta, Reserva menus (9ffcf21, e2c9edf) | `Brain.tsx` |
| Routines as blocks Quando / O quê / Resultado, light running down the wire, "Uma vez · …" reminders (0867754), "Permitir sempre nesta rotina" shown with Voltar a perguntar | `Routines.tsx` |
| Importar rotina (JSON) and Baixar o modelo (753cb5e) | `Routines.tsx` (importRoutineFile, saveRoutineTemplate) |
| Uso hoje e últimos 7 dias with the note (21c967e) | `RightPanel.tsx` |
| Group/team panel (4752368): faces, Grupo · você e N Bots / Equipe · N Bots · líder X, state (N trabalhando · N tarefas abertas / Todos livres), Adicionar Bot / Quadro or Regras / Editar, Membros with the Líder tag and role (each opens its chat), Como trabalham, Trabalho, Excluir grupo/equipe | `GroupPanel.tsx` |
| Team setup (leader, roles, Para que serve), task board with done bar, check that draws itself, strike-through, assignee picked by mascots (pops in), A fazer / Fazendo / Feito, Copiar ID da tarefa, knowledge base with notes | `TeamViews.tsx` |
| Regras do grupo (ec688f5) | `TeamViews.tsx` (GroupRules) |
| Memory list with SegmentTabs; skills with "Dos apps conectados (N)" folded | `Knowledge.tsx` |
| O que os Bots sabem de você (aee7458), Biblioteca de habilidades with Pôr na biblioteca (df4e077) | `Knowledge.tsx` (WhatBotsKnow, SkillLibrary) |
| New icons for the rows | `ui/Icon.tsx` (one additive block) |

## Skipped, and why

- **Profile.swift**: it is the user's own profile (Crie seu perfil, Settings), not the panel.
- **Pickers / BotVersions / brain menus**: the sidebar area built them in `screens/create/` (NewChat, NewGroup, BrainMenu, brainMenuItems, BrainForMany, BotVersions); I removed my copies (`panel/Pickers.tsx` is gone).
- **Old Computador tab and "Pausar todos os Bots" in the panel**: the Mac panel dropped them; Pausar todos lives in Ajustes.

## For other areas to wire

- **Settings** should mount `WhatBotsKnow` (Ajustes › Memórias) and `SkillLibrary` (Ajustes › Habilidades) from `screens/panel/Knowledge.tsx`. Nothing mounts them yet.
- The sidebar width default (320 in 34e93b9) belongs to the sidebar/App: I didn't change it.
