// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// After an update, once: what changed, in a few lines (WhatsNew.swift, spec/screens-2.md §19).
// Someone who just installed sees the tour instead; someone who skipped versions sees everything
// since the last one they opened (the newest two releases, at most).
import { useEffect, useState } from "react";
import * as L from "lucide-react";
import { useApp } from "../../lib/store.ts";
import { pref, setPref } from "../../lib/prefs.ts";
import { native, HOST, IS_MAC, FILE_MANAGER } from "../../lib/native.ts";
import { Mascot, HUES } from "../../ui/Mascot.tsx";
import { Button, OverlaySheet } from "../../ui/kit.tsx";
import { FIXES, RELEASES_SINCE_097, type ReleaseItem } from "./releases12.ts";
import { Icon } from "../../ui/Icon.tsx";
import { CelebrationHeader } from "../../ui/Celebration.tsx";
import { isMilestone, celebrationTally } from "../../lib/shellExtra.ts";
import { isTeam } from "../../lib/models.ts";
import { myBots } from "../../lib/derive.ts";
import { EncryptionLayer } from "../settings/E2ESheets.tsx";
import "./onboarding.css";

type Item = ReleaseItem;
export type Release = { version: string; items: Item[]; fixes: string[] };

const CMD = IS_MAC ? "⌘" : "Ctrl+";
const SYSTEM_SETTINGS = IS_MAC ? "os Ajustes do Sistema" : "as Configurações do Windows";

/**
 * Newest first. Add the version's lines here before publishing it. The Mac's lines (WhatsNew.swift)
 * that apply to Windows, in its words; "mac" marks the desktop's own (shown here), "phone" the
 * iPhone's. Lines about things only the Mac has (iMessage, Liquid Glass…) are left out.
 */
const BEFORE_098: Array<{ version: string; items: Item[] }> = [
  { version: "0.9.7", items: [
    { symbol: "checkmark.shield", title: "Permissões que dá para entender",
      text: "O cartão diz em uma frase o que você está permitindo (\"Isso vai publicar o post…\"), e comandos compostos ganham \"Sempre permitir este comando\"." },
    { symbol: "face.smiling", title: "Reações como no WhatsApp",
      text: "As reações ficam numa pílula na borda do balão; clique nela para ver quem reagiu.", only: "mac" },
    { symbol: "arrow.up.square", title: "Seta para cima repete a mensagem",
      text: "Na caixa de mensagem, ↑ traz o que você mandou antes nessa conversa, como no terminal.", only: "mac" },
    { symbol: "power", title: "O agente volta sozinho",
      text: "Ligar o agente agora reconecta à sua conta, mostra que está ligando e, se não der, diz por quê.", only: "mac" },
  ] },
  { version: "0.9.6", items: [
    { symbol: "chart.bar", title: "Quanto cada Bot gasta",
      text: "Tokens e custo estimado de hoje e dos últimos 7 dias, no perfil de cada Bot e em Ajustes › Uso, do que mais gasta para o que menos." },
    { symbol: "menubar.rectangle", title: "Bots na área de notificação",
      text: "Clique no ícone do Bots perto do relógio para permitir, responder perguntas e responder aos Bots sem abrir o app. O número no ícone diz quantos esperam você. Desliga em Ajustes › Avisos.", only: "mac" },
    { symbol: "person.2", title: "O mesmo Bot no grupo e no privado",
      text: "Num grupo, o Bot sabe o que vocês conversaram no chat dele, e o líder de uma equipe dá os cargos que ficaram vazios." },
    { symbol: "clock.arrow.circlepath", title: "Rotinas mais leves e em JSON",
      text: "A primeira execução do dia lê o plano inteiro e as outras usam um resumo. E dá para importar rotinas de um arquivo JSON, com modelo para baixar." },
    { symbol: "number", title: "ID da tarefa no chat",
      text: "Copie o ID de uma tarefa do quadro e cole em qualquer conversa: o Bot sabe qual é." },
  ] },
  { version: "0.9.5", items: [
    { symbol: "arrow.clockwise", title: "Bots que travavam voltam a responder",
      text: "Quando a conversa do Claude Code quebrava (por exemplo, depois de bater o limite da conta), o Bot repetia \"error_during_execution\". Agora ele recomeça sozinho numa conversa nova, lembrando as últimas mensagens do chat." },
    { symbol: "chart.line.uptrend.xyaxis", title: "RevenueCat com chave",
      text: "O RevenueCat não aceita o login do Bots. Conecte com a chave secreta da API v2 (de preferência só leitura), em Project settings › API keys." },
    { symbol: "shield.lefthalf.filled", title: "Permitir sempre nesta rotina",
      text: "No cartão de aprovação de uma rotina: o que faz parte dela segue sozinho, e qualquer coisa fora volta a perguntar. Desfaz na própria rotina." },
  ] },
  { version: "0.9.4", items: [
    { symbol: "rectangle.stack", title: "Avisos empilhados",
      text: "Vários Bots falando ao mesmo tempo viram uma pilha, com o mais novo em cima. Aponte para abrir, e arraste um aviso para cima para dispensar." },
    { symbol: "eyes", title: "Os Bots olham para você",
      text: "No Entrar, eles seguem o ponteiro e piscam. As casas do código pulam, fazem uma onda ao conferir e tremem se estiver errado." },
    { symbol: "text.quote", title: "Citar um trecho",
      text: "Selecione parte de uma mensagem e cite só aquilo: vai para a caixa como citação, e o Bot lê só o trecho." },
    { symbol: "face.smiling", title: "Grupos mais naturais",
      text: "Quando você fala com todos, todos respondem, um de cada vez, e os colegas reagem com emoji." },
    { symbol: "checklist", title: "Quadro e rotinas",
      text: "Tarefas se riscam com um check que se desenha, e você escolhe quem cuida pelos mascotes. Cada rotina aparece em blocos, com a luz correndo quando você testa." },
    { symbol: "square.and.arrow.down", title: "Arraste arquivos para o Bot",
      text: "Arrastando arquivos para a conversa, o Bot vem buscar.", only: "mac" },
  ] },
  { version: "0.9.3", items: [
    { symbol: "person.crop.circle", title: "Entrar e Crie seu perfil novos",
      text: "O Bot espia por cima do cartão e olha para o campo, e na senha vira os olhos para não ver. O código chega em casas, com Colar, e no perfil a turma toda olha a sua foto." },
    { symbol: "key", title: "Login seguro na tela do Bot",
      text: "Quando a página aberta pelo Bot pede senha, aparece o cartão de login: você entra, inclusive com código de verificação, e o Bot nunca vê a senha. Os sites não saem mais da conta ao trocar de tela." },
    { symbol: "display", title: "Cartão de Computador",
      text: "Mostra a tela ao vivo e quem está com ela, com Assumir, Terminei e Pular, de qualquer aparelho. Os botões dos cartões ficaram retos e dividem a largura." },
    { symbol: "chevron.up.chevron.down", title: "Seletores iguais em todo o app",
      text: "Motor, modelo, conta, líder e os outros seletores mostram o nome e uma setinha." },
  ] },
  { version: "0.8.10", items: [
    { symbol: "checkmark.shield", title: "Todos os cérebros pedem pelo cartão",
      text: `Codex, OpenCode, Grok e Antigravity rodam comandos no seu ${HOST} pelas suas regras e pelo cartão de aprovação, como o Claude Code. Internet, outras pastas e instalar passam por ali.` },
    { symbol: "character.cursor.ibeam", title: "Nome do Bot no lugar",
      text: "Em Criar novo Bot, o cursor começa onde está a dica.", only: "mac" },
  ] },
  { version: "0.8.9", items: [
    { symbol: "ellipsis.bubble", title: "O que o Bot está fazendo",
      text: "Em vez de só “trabalhando”, você vê “Kirk lendo o arquivo”, “executando alguns comandos”, “clicando por aí”… na conversa e na lista." },
    { symbol: "at", title: "Menções como no WhatsApp",
      text: "Um @Nome sai em negrito, na cor do Bot, e um clique abre a conversa com ele." },
    { symbol: "display", title: "Todos os cérebros no computador dos Bots",
      text: "Codex, OpenCode, Grok e Antigravity também usam o navegador e o terminal do computador dos Bots. LM Studio, Ollama e as APIs ganham Gmail, Agenda, Drive e os apps conectados, pedindo aprovação para o que muda algo." },
    { symbol: "phone", title: "Chamada de voz mais natural",
      text: "O Bot não repete mais a sua fala, não corta o começo do que você diz e não interrompe por um “uhum”." },
    { symbol: "bell.slash", title: "Conversa entre os Bots em silêncio",
      text: "Quando os Bots falam entre si, o aviso não toca. Só chega o que é para você." },
    { symbol: "person.3", title: "Painel de grupo e equipe novo",
      text: "No mesmo estilo do perfil do Bot: membros, regras, líder e cargos, quadro e base de conhecimento.", only: "mac" },
    { symbol: "keyboard", title: `${CMD}Enter para mandar depois`,
      text: `Com o Bot trabalhando, ${CMD}Enter deixa a mensagem na fila para quando ele terminar. Enter sozinho interrompe e envia.`, only: "mac" },
    { symbol: "text.alignleft", title: "Texto no lugar",
      text: "Caixa de texto centrada, linhas espaçadas como no Grok Bot e a dica “Mensagem para” o Bot ou o grupo.", only: "mac" },
  ] },
  { version: "0.8.8", items: [
    { symbol: "face.smiling", title: "Ícone novo",
      text: "O mascote azul das boas-vindas espiando de baixo." },
    { symbol: "rectangle.split.3x1", title: "Mais espaço na janela",
      text: "A conversa usa a largura da janela, e o painel do Bot ficou mais largo, com Info, Documentos, Links e Mídia como no iPhone.", only: "mac" },
    { symbol: "bolt", title: "Trocar de conversa sem travar",
      text: "Com muitas equipes e pastas, a lista não engasga mais ao mudar de conversa.", only: "mac" },
  ] },
  { version: "0.8.7", items: [
    { symbol: "paperplane", title: "Enviar de verdade, com a sua aprovação",
      text: "Peça a um Bot para mandar um e-mail ou uma mensagem: ele mostra o cartão com o texto, você edita se quiser e clica em Enviar. Sai pelo seu Gmail ou pelo app conectado (Slack…). Sem o seu clique, nada sai." },
  ] },
  { version: "0.8.6", items: [
    { symbol: "person.3", title: "Grupos mais espertos",
      text: "Sem @, respondem só os Bots a quem a mensagem diz respeito, e ao mesmo tempo. Embaixo aparece quem está trabalhando, com os mascotes juntos." },
    { symbol: "key", title: "Entrar em sites sem o Bot ver a senha",
      text: "Quando o Bot precisa entrar num site, aparece um cartão. Você digita e-mail e senha no app, eles vão direto para a página e nada fica guardado." },
    { symbol: "checkmark.shield", title: "Aprovação num clique",
      text: "Clicar no cartão de aprovação abre o motivo, os detalhes e os botões Permitir e Negar." },
    { symbol: "arrow.down.circle", title: "Botão ↓ certeiro",
      text: "O botão de descer vai até a última mensagem, mesmo com respostas longas." },
  ] },
  { version: "0.8.5", items: [
    { symbol: "clock", title: "Hora dentro do balão",
      text: "A hora fica pequena no canto de cada mensagem, sem uma linha a mais embaixo." },
    { symbol: "photo", title: "Fotos no tamanho certo",
      text: "A foto na conversa tem o tamanho dela, sem a caixa vazia ao lado, e a foto anexada aparece como foto antes de enviar." },
  ] },
  { version: "0.8.4", items: [
    { symbol: "bubble.left", title: "Conversa sem bastidores",
      text: "Saem os cartões de passo a passo, o Feito e as ações liberadas sozinhas. Na conversa fica só o que precisa de você." },
    { symbol: "face.smiling", title: "Mascote trabalhando",
      text: "Enquanto trabalha, o mascote olha em volta e vira a cabeça, até o Bix. Para escrever, vira uma bola e depois três pontinhos." },
  ] },
  { version: "0.8.3", items: [
    { symbol: "checkmark.shield", title: "Aprovação mais clara",
      text: "O cartão diz qual regra sua pausou o pedido, com Editar regra, e depois fica marcado como Aprovado ou Negado. O comando exato fica em Ver o comando." },
    { symbol: "ellipsis.bubble", title: "Trabalhando e digitando",
      text: "O mascote olha em volta enquanto o Bot trabalha e vira três pontinhos enquanto ele escreve; a resposta aparece inteira quando fica pronta." },
    { symbol: "play.rectangle", title: "Vídeos na conversa",
      text: "Um vídeo que o Bot manda toca ali mesmo, sem abrir o arquivo." },
  ] },
  { version: "0.8.2", items: [
    { symbol: "list.bullet.clipboard", title: "Trabalhando ao vivo",
      text: "Enquanto o Bot trabalha, a conversa mostra o que ele já fez e o que está fazendo agora, com Parar e Ver a tela. Quando termina, vira um cartão com o passo a passo." },
  ] },
  { version: "0.8.1", items: [
    { symbol: "cpu", title: "A IA de vários Bots de uma vez",
      text: "Em Ajustes › Lista de conversas, ou no clique direito de um Bot: escolha todos, uma pasta ou uma equipe e troque a IA. O Bot principal também faz isso se você pedir.", only: "mac" },
    { symbol: "hand.tap", title: "Clique no logo para trocar a IA",
      text: `O logo ao lado do nome do Bot abre o menu com as IAs deste ${HOST}.`, only: "mac" },
    { symbol: "square.and.arrow.down", title: "Importar escolhe a IA",
      text: "Ao importar Bots, você vê e escolhe a IA deles, em vez de cair calado no Automático.", only: "mac" },
    { symbol: "clock", title: "Horário das mensagens",
      text: "A hora aparece debaixo de cada sequência de mensagens." },
    { symbol: "checkmark.shield", title: "A IA escolhida fica",
      text: "Se a troca de IA de um Bot não for salva, o app avisa em vez de voltar para a anterior sem dizer nada.", only: "mac" },
  ] },
  { version: "0.8.0", items: [
    { symbol: "gearshape", title: "Ajustes por partes",
      text: "Uma lista curta que abre em páginas. No topo, o que os Bots estão fazendo agora e o botão para pausar todos." },
    { symbol: "person.crop.circle", title: "Perfil do Bot",
      text: "O mascote, o que ele está fazendo e três atalhos: conversar, nova rotina e ver a tela. As habilidades ficam numa página só delas." },
    { symbol: "square.grid.2x2", title: "Conectar apps",
      text: "Os apps que você já usa aparecem no topo; os outros, por categoria, com um só botão: Conectar.", only: "mac" },
    { symbol: "sparkles", title: "E mais",
      text: `Boas-vindas mais curta, a conversa mostra no topo se o Bot está trabalhando e Comandos no ${HOST} explica cada modo.` },
  ] },
  { version: "0.7.1", items: [
    { symbol: "folder", title: "Pastas",
      text: "Crie pastas como Edição de Vídeo, DEV ou Casa (+ › Criar pasta, ou clique direito num Bot). Os Bots de uma pasta ficam dentro dela, só enxergam uns aos outros e guardam os arquivos na pasta de mesmo nome. Para um trabalho com alguns deles, crie uma mesa dentro da pasta.", only: "mac" },
    { symbol: "plus.circle", title: "Criar Bots à mão",
      text: "Novo Bot com nome, função, cargo e cérebro, sem precisar conversar. Em Novo grupo, “+ Novo Bot” cria os Bots e a equipe de uma vez.", only: "mac" },
    { symbol: "bolt", title: "Bots que não param no meio",
      text: "Um Bot que anunciou o que ia fazer e parou continua sozinho. E pode se lembrar de você numa hora: “te cobro em 10 minutos”, “confiro às 15h”." },
    { symbol: "checklist", title: "O quadro acorda a equipe",
      text: "Dar uma tarefa a um Bot no quadro acorda ele; quando algo fica pronto, o líder fica sabendo." },
    { symbol: "display", title: "Cada um na sua tela",
      text: "A aba Computador de um Bot nunca mostra a tela de outro, e a tela de quem está trabalhando não é tirada no meio." },
    { symbol: "bell.badge", title: "Avisos no iPhone pelo Bark",
      text: "Se o app do iPhone não mostra avisos, instale o Bark e cole a chave em Ajustes. Sem o texto da conversa, a não ser que você ligue a criptografia.", only: "mac" },
    { symbol: "wrench.and.screwdriver", title: "E mais",
      text: "Widgets altos rolam, função longa não é cortada, modelo novo aparece na hora, logo do cérebro na lista, clique direito nos Bots da equipe e “Exportar com diagnóstico”." },
  ] },
  { version: "0.7.0", items: [
    { symbol: "person.2.wave.2", title: "Um de cada vez no grupo",
      text: "Os Bots falam em ordem e um lê o que o outro disse. O grupo mostra quem está trabalhando e quem espera a vez, e para sozinho se os Bots ficarem se chamando sem fim." },
    { symbol: "checkmark.shield", title: "Sempre permitir, liberar pasta",
      text: "O cartão de aprovação deixa permitir sempre para aquele Bot ou liberar a pasta inteira. Você desfaz em Ajustes." },
    { symbol: "list.bullet.rectangle", title: "Passo a passo de cada resposta",
      text: "Debaixo da resposta, uma linha com o que o Bot fez (leu, buscou, rodou) e quanto tempo levou. Clique para ver a lista." },
    { symbol: "text.badge.plus", title: "Mandar quando terminar",
      text: "Com o Bot trabalhando, Enter interrompe e envia, ou a mensagem entra numa fila que você vê e pode cancelar." },
    { symbol: "brain", title: "O que os Bots sabem de você",
      text: "As memórias de todos os Bots num lugar, em Ajustes. O que o Bot principal sabe de você passa a valer para todos." },
    { symbol: "arrow.triangle.branch", title: "Modelo reserva",
      text: "No Motor, escolha uma reserva: quando a cota acaba, o Bot avisa e continua com ela. A lista mostra o modelo de cada Bot." },
    { symbol: "hand.raised", title: "Esperando você",
      text: "A mãozinha no topo da lista junta o que está pendente e o que você resolveu nas últimas 24 horas.", only: "mac" },
    { symbol: "magnifyingglass", title: `${CMD}F na conversa e versões salvas`,
      text: `${CMD}F procura dentro da conversa aberta. E cada Bot guarda as versões do nome, da função e das habilidades: clique direito › Versões salvas…`, only: "mac" },
    { symbol: "square.stack.3d.up", title: "E mais",
      text: "Regras do grupo, equipe já com cargos, o Bot principal muda vários Bots de uma vez com a sua aprovação, ordem da lista, importar vários .bots, biblioteca de habilidades e erros que dizem o motivo." },
  ] },
  { version: "0.6.9", items: [
    { symbol: "person.3", title: "Falar com a equipe toda",
      text: "Numa equipe, “pessoal”, “galera”, “time” ou “todos” na mensagem chamam todo mundo. Sem isso, vai para quem acabou de falar com você." },
  ] },
  { version: "0.6.7", items: [
    { symbol: "paperplane", title: "Copiar e abrir no Discord",
      text: "Um rascunho para um canal do Discord (ou Slack, WhatsApp) vem com o botão que copia o texto e abre o canal certo: é só colar e dar Enter. Passe o link do canal ao Bot uma vez (clique direito no canal › Copiar link)." },
  ] },
  { version: "0.6.6", items: [
    { symbol: "person.2.badge.gearshape", title: "Ajustar equipes conversando",
      text: "Peça ao seu Bot principal (ou ao líder) para trocar o líder, mudar cargos ou incluir e tirar Bots de uma equipe. E o líder aparece dentro e fora da equipe na lista." },
    { symbol: "arrowshape.turn.up.left", title: "Responder a quem falou",
      text: "Numa equipe, a mensagem sem @ vai para quem acabou de falar com você (a caixa de texto mostra quem). Sem ninguém falando, vai para o líder." },
  ] },
  { version: "0.6.5", items: [
    { symbol: "list.bullet.indent", title: "Cada Bot dentro da sua equipe",
      text: "As conversas dos Bots de uma equipe ficam dentro dela, sem repetir na lista. Se um deles tem novidade ou espera você, a equipe avisa; abrir a conversa de um membro abre a equipe." },
  ] },
  { version: "0.6.4", items: [
    { symbol: "flag", title: "Equipes na lista",
      text: "A equipe fica junto das conversas. Clique para abrir o grupo; a setinha ao lado mostra os Bots dela e as conversas de cada um, com o líder primeiro (com uma bandeirinha). A estrela continua sendo só do seu Bot principal." },
    { symbol: "person.badge.minus", title: "Tirar, demitir e deletar",
      text: "Peça ao líder para tirar alguém da equipe. Ao seu Bot principal: demitir tira o Bot da lista (nada é apagado, volta pelo +); deletar apaga de verdade Bots ou equipes, depois de você confirmar num cartão." },
  ] },
  { version: "0.6.3", items: [
    { symbol: "film.stack", title: "Frame.io",
      text: "Conecte em Conectar apps › Frame.io e peça: “baixa os vídeos do projeto X” ou mande um link. Os originais baixam em segundo plano, com pastas e subpastas, e chegam no chat.", only: "mac" },
    { symbol: "person.3.sequence", title: "Equipes com líder",
      text: "Num grupo, ligue “Equipe com líder”: você fala com o líder, ele divide o trabalho e chama os outros pelo cargo. Cada equipe tem quadro de tarefas e base de conhecimento." },
    { symbol: "square.grid.2x2", title: "Apps por Bot",
      text: "Em “O que pode acessar”, desligue um app só para aquele Bot. Os Bots novos usam todos." },
    { symbol: "slash.circle", title: "Atalhos no /",
      text: "Digite / no começo da mensagem: /ensinar, /rotina, /parar e /login aparecem sempre, antes das habilidades." },
    { symbol: "doc.richtext", title: "PDFs no chat e versões de arquivos",
      text: "Um PDF aparece com a primeira página. Quando o Bot revisa um arquivo, chega um cartão novo (“Versão 2”) e o anterior continua abrindo a versão dele." },
    { symbol: "megaphone", title: "Bots postam nos grupos",
      text: "Um Bot pode deixar recado num grupo dele, e só acorda quem ele chamar por @nome." },
    { symbol: "sparkles", title: "Habilidades do próprio Bot",
      text: "Bots novos criam habilidades sobre o que eles fazem, apagam as que não servem, e importam habilidades de arquivos SKILL.md." },
    { symbol: "person.badge.clock", title: "Pedido de acesso com o app fechado",
      text: `Quando alguém pede para usar o Bots, o ${HOST} avisa mesmo com o app fechado; o aviso abre a lista.`, only: "admin" },
  ] },
  { version: "0.6.2", items: [
    { symbol: "rectangle.split.2x2", title: "Uma tela para cada Bot",
      text: "No computador dos Bots, cada Bot que está trabalhando usa a própria tela: dois Bots não disputam mais o mesmo navegador. Os logins valem para todos." },
    { symbol: "hand.point.up.left", title: "Assumir a tela de um Bot só",
      text: "Na aba Computador do perfil de um Bot você vê e assume a tela dele, sem parar os outros." },
    { symbol: "photo.badge.plus", title: "Arraste imagens para o chat",
      text: `Do navegador ou de um print, não só arquivos do ${FILE_MANAGER}.`, only: "mac" },
  ] },
  { version: "0.6.1", items: [
    { symbol: "cpu", title: "Modelo por Bot",
      text: "No perfil do Bot, abaixo do Motor: Opus num, Sonnet ou Haiku noutro, Gemini Flash rápido no Antigravity. Economize no que é simples." },
    { symbol: "person.3", title: "Grupos sem limite de 6",
      text: "Em grupos grandes, mensagem sem @menção vai para o coordenador (o Bot principal), que chama os outros. E ninguém fica perguntando “posso começar?”." },
    { symbol: "hand.raised.fill", title: "Quem está esperando você",
      text: `A conversa de um Bot com pergunta, aprovação ou pedido para assumir o computador aparece marcada, e ${IS_MAC ? "o ícone do app" : "o ícone na barra de tarefas"} mostra quantos.` },
    { symbol: "slash.circle", title: "Habilidades no meio da frase",
      text: `Digite / em qualquer ponto para chamar uma habilidade. No ${HOST}, Tab completa @nomes e /habilidades.` },
    { symbol: "arrow.clockwise", title: "Reiniciar o computador dos Bots",
      text: "Se a tela ou o teclado travarem, reinicie pelo painel Computador." },
  ] },
  { version: "0.6.0", items: [
    { symbol: "photo.on.rectangle.angled", title: "Cole imagens no chat",
      text: `${CMD}V com um print (ou arquivos copiados no ${FILE_MANAGER}) anexa à mensagem.`, only: "mac" },
    { symbol: "doc.on.clipboard", title: "Cole imagens no chat",
      text: "Copiou uma imagem? No + do chat aparece “Colar imagem”.", only: "phone" },
    { symbol: "person.badge.plus", title: "O Bot principal cria Bots",
      text: "Peça ao seu Bot principal um Bot novo para uma tarefa: ele cria, com nome e função, e o novo se apresenta na conversa dele." },
    { symbol: "bell.badge", title: "Notificações sem botão travado",
      text: `Se o ${HOST} já tinha recusado, “Permitir” abre ${SYSTEM_SETTINGS} no lugar certo.`, only: "mac" },
  ] },
  { version: "0.5.9", items: [
    { symbol: "puzzlepiece.extension", title: "Conecte apps pelo iPhone",
      text: `Em Ajustes › Apps conectados, ou no cartão “App para conectar” no chat: entre na sua conta do app ou cole o token. O acesso vai direto para o seu ${HOST}, onde os Bots trabalham.`, only: "phone" },
  ] },
  { version: "0.5.8", items: [
    { symbol: "doc.badge.arrow.up", title: "PDFs e arquivos do iCloud",
      text: "Anexar um arquivo que ainda está só no iCloud Drive funciona: o iPhone baixa antes de mandar. E se algo der errado, ele avisa.", only: "phone" },
    { symbol: "doc.viewfinder", title: "Arquivos dos Bots abrem no iPhone",
      text: "“Toque para abrir” voltou a abrir os arquivos que os Bots entregam.", only: "phone" },
    { symbol: "lock.doc", title: "Arquivos sem nome no servidor",
      text: "Com a criptografia ligada, nem o nome dos arquivos fica no servidor, e os que já estavam lá foram cifrados também." },
  ] },
  { version: "0.5.7", items: [
    { symbol: "lock.shield", title: "Criptografia de ponta a ponta",
      text: `Em Ajustes › Privacidade no ${HOST}. Suas conversas, arquivos e memórias saem dos seus aparelhos já cifrados: nem o servidor nem quem cuida dele consegue ler.` },
    { symbol: "qrcode.viewfinder", title: "Chave no iPhone por QR",
      text: `Com a criptografia ligada, o iPhone pede a chave uma vez: escaneie o QR que o ${HOST} mostra, ou digite o código de recuperação.`, only: "phone" },
    { symbol: "person.2.crop.square.stack", title: "Avatares de grupo mais nítidos",
      text: "O recorte em volta do Bot da frente segue a forma dele." },
  ] },
  { version: "0.5.6", items: [
    { symbol: "bell.badge", title: "A mensagem fica na tela",
      text: "Abrindo uma conversa pela notificação, a mensagem nova às vezes sumia depois de um segundo. Agora ela fica." },
    { symbol: "text.cursor", title: "Campo de texto inteiro",
      text: "Com o perfil do Bot aberto ao lado, textos longos não ficam mais cortados no topo do campo.", only: "mac" },
    { symbol: "arrow.down.to.line", title: "Abre na última mensagem",
      text: "Conversas longas abrem mostrando a mensagem mais nova, sem precisar rolar." },
  ] },
  { version: "0.5.5", items: [
    { symbol: "stop.circle", title: "Parar um Bot",
      text: "Ao lado de \"Pensando\" e no lugar do botão de enviar: um toque e o Bot para o que está fazendo." },
    { symbol: "phone.bubble", title: "Na ligação, ele te escuta",
      text: "Se o Bot estiver esperando você assumir o computador e você falar, ele para de esperar e responde. E diz onde tocar para assumir." },
    { symbol: "arrow.trianglehead.2.clockwise", title: "Fila que não trava",
      text: "Corrigimos um caso em que um Bot ficava preso e as mensagens seguintes não andavam." },
    { symbol: "text.alignleft", title: "Lista de conversas mais limpa",
      text: "Cada conversa mostra só a primeira linha da última mensagem." },
    { symbol: "arrow.down.circle", title: "Atualizações mais leves",
      text: "\"Procurar atualizações\" sempre responde, mostra quanto já baixou, e o download tem metade do tamanho.", only: "mac" },
    { symbol: "person.badge.shield.checkmark", title: "Acesso por aprovação",
      text: "Contas novas esperam você aprovar. Os pedidos aparecem em Ajustes.", only: "admin" },
  ] },
];

/** Every version, newest first, each with what it fixed (FIXES, from the 1.0 on). */
export const RELEASES: Release[] = [...RELEASES_SINCE_097, ...BEFORE_098].map((r) => ({ ...r, fixes: FIXES[r.version] ?? [] }));

/** Whether this device shows an item (the iPhone's and, for others, the admin's are left out). */
export const releaseShows = (i: Item, isAdmin: boolean) => i.only == null || i.only === "mac" || (i.only === "admin" && isAdmin);

const SYMBOLS: Record<string, L.LucideIcon> = {
  // 0.9.8 to 1.2.
  link: L.Link, message: L.MessageCircle, "number.square": L.SquareAsterisk, "person.2.badge.plus": L.UserPlus, alarm: L.AlarmClock,
  "plus.square.on.square": L.CopyPlus, "list.bullet": L.List, envelope: L.Mail, plus: L.Plus, "photo.on.rectangle": L.Images,
  "app.connected.to.app.below.fill": L.Blocks, "rectangle.portrait.and.arrow.right": L.LogOut, cloud: L.Cloud, "arrow.uturn.backward": L.Undo2,
  creditcard: L.CreditCard, speedometer: L.Gauge, qrcode: L.QrCode, "antenna.radiowaves.left.and.right": L.RadioTower, "lock.fill": L.Lock,
  "checkmark.bubble": L.MessageSquareCheck, safari: L.Compass, "arrowshape.turn.up.left.2": L.ReplyAll, pin: L.Pin, "doc.text": L.FileText,
  "square.grid.3x3": L.Grid3x3, "key.fill": L.KeyRound, "person.3.fill": L.Users, "exclamationmark.bubble.fill": L.MessageSquareWarning,
  "text.bubble.fill": L.MessageSquareText, "doc.richtext.fill": L.FileText, "checkmark.seal.fill": L.BadgeCheck,
  "bubble.left.and.text.bubble.right.fill": L.MessagesSquare, textformat: L.Type, "phone.arrow.up.right": L.PhoneOutgoing,
  "textformat.123": L.Hash, paintpalette: L.Palette, "envelope.badge": L.MailPlus, leaf: L.Leaf, waveform: L.AudioLines,
  "slider.horizontal.3": L.SlidersHorizontal, lightbulb: L.Lightbulb, "server.rack": L.Server,
  "photo.on.rectangle.angled": L.Images, "doc.on.clipboard": L.ClipboardPaste, "person.badge.plus": L.UserPlus,
  "bell.badge": L.BellDot, "puzzlepiece.extension": L.Puzzle, "doc.badge.arrow.up": L.FileUp, "doc.viewfinder": L.ScanText,
  "lock.doc": L.FileLock, "lock.shield": L.LockKeyhole, "qrcode.viewfinder": L.ScanQrCode, "person.2.crop.square.stack": L.Users,
  "text.cursor": L.TextCursor, "arrow.down.to.line": L.ArrowDownToLine, "stop.circle": L.CircleStop, "phone.bubble": L.PhoneCall,
  "arrow.trianglehead.2.clockwise": L.RefreshCw, "text.alignleft": L.AlignLeft, "arrow.down.circle": L.CircleArrowDown,
  "person.badge.shield.checkmark": L.UserCheck,
  "checkmark.shield": L.ShieldCheck, "face.smiling": L.Smile, "arrow.up.square": L.SquareArrowUp, power: L.Power, key: L.KeyRound,
  "chart.bar": L.ChartColumn, "menubar.rectangle": L.PanelBottom, "person.2": L.Users, "clock.arrow.circlepath": L.History,
  number: L.Hash, "arrow.clockwise": L.RotateCw, "chart.line.uptrend.xyaxis": L.ChartLine, "shield.lefthalf.filled": L.ShieldHalf,
  "rectangle.stack": L.Layers2, eyes: L.Eye, "text.quote": L.TextQuote, checklist: L.ListChecks, "square.and.arrow.down": L.Import,
  "person.crop.circle": L.CircleUser, display: L.Monitor, "chevron.up.chevron.down": L.ChevronsUpDown, "character.cursor.ibeam": L.TextCursorInput,
  "ellipsis.bubble": L.MessageCircleMore, at: L.AtSign, phone: L.Phone, "bell.slash": L.BellOff, "person.3": L.Users, keyboard: L.Keyboard,
  "rectangle.split.3x1": L.Columns3, bolt: L.Zap, paperplane: L.Send, photo: L.Image, clock: L.Clock, "bubble.left": L.MessageCircle,
  "play.rectangle": L.SquarePlay, "list.bullet.clipboard": L.ClipboardList, cpu: L.Cpu, "hand.tap": L.Pointer, gearshape: L.Settings,
  "square.grid.2x2": L.LayoutGrid, sparkles: L.Sparkles, folder: L.Folder, "plus.circle": L.CirclePlus, "wrench.and.screwdriver": L.Wrench,
  "person.2.wave.2": L.Users, "list.bullet.rectangle": L.ListTodo, "text.badge.plus": L.ListPlus, brain: L.Brain,
  "arrow.triangle.branch": L.GitBranch, "hand.raised": L.Hand, "hand.raised.fill": L.Hand, magnifyingglass: L.Search,
  "square.stack.3d.up": L.Layers, "person.2.badge.gearshape": L.UserCog, "arrowshape.turn.up.left": L.Reply,
  "list.bullet.indent": L.ListIndentIncrease, flag: L.Flag, "person.badge.minus": L.UserMinus, "film.stack": L.Film,
  "person.3.sequence": L.Users, "slash.circle": L.Slash, "doc.richtext": L.FileText, megaphone: L.Megaphone,
  "person.badge.clock": L.UserRoundCog, "rectangle.split.2x2": L.LayoutGrid, "hand.point.up.left": L.Pointer, "photo.badge.plus": L.ImagePlus,
};

/** Numeric compare of dotted versions, like String.compare(options: .numeric). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0), pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const markSeen = (current: string) => setPref("whatsNewSeen", current);

/** What to show on this launch (empty: nothing). Someone new is marked as up to date. */
export function pending(current: string): Release[] {
  const seen = pref("whatsNewSeen");
  if (!pref("tourDone")) { markSeen(current); return []; }
  if (seen === current) return [];
  const newer = RELEASES.filter((r) => compareVersions(r.version, current) <= 0
    && (seen != null ? compareVersions(r.version, seen) > 0 : r.version === current));
  if (newer.length === 0) markSeen(current);
  return newer;
}

// Decided once per launch (like RootView's @State): finishing the tour now doesn't show it too.
let launch: { current: string; releases: Release[] } | null = null;
const launchReady: Promise<void> = (typeof window !== "undefined" && window.bots
  ? native.app.version().catch(() => "0")
  : Promise.resolve("0")).then((current) => { launch = { current, releases: pending(current) }; });

export function WhatsNewSheet() {
  const isAdmin = useApp((s) => s.isAccessAdmin);
  const [news, setNews] = useState<{ current: string; releases: Release[] } | null>(launch);
  useEffect(() => { if (!launch) void launchReady.then(() => setNews(launch)); }, []);
  // After the tour and what's new: the encryption code to keep, or the invitation to turn it on (SetupLayers).
  if (!news || news.releases.length === 0) return news ? <EncryptionLayer /> : null;

  const close = () => { markSeen(news.current); launch = { ...news, releases: [] }; setNews(launch); };
  const milestone = news.releases.some((r) => isMilestone(r.version));
  return (
    <OverlaySheet width={520} height={milestone ? 720 : 640} fitsContent onClose={close}>
      <WhatsNewBody releases={news.releases} current={news.current} isAdmin={isAdmin} onClose={close} />
    </OverlaySheet>
  );
}

/** The cast from the welcome screen, gathered for the news; each item's tile takes a colour of the cast, in turn. */
const CAST = ["m:5:5", "m:3:4", "m:0:3", "m:1:1", "m:9:2"];
const TILE_HUES = [3, 5, 4, 2, 1, 9, 6];

/** Your Bots' faces for a milestone's party, the main one in the middle (AppModel.celebrationCast). */
function useCelebration(): { cast: string[]; tally: string | null } {
  const bots = useApp((s) => s.bots);
  const me = useApp((s) => s.me);
  const primary = useApp((s) => s.primaryBotId);
  const conversations = useApp((s) => s.conversations);
  const routines = useApp((s) => s.routines);
  const mine = myBots({ bots, me } as Parameters<typeof myBots>[0]).filter((b) => !b.hidden).sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!mine.length) return { cast: CAST, tally: null };
  const picked = mine.filter((b) => b.id !== primary).slice(0, 6);
  if (primary && bots[primary]) picked.splice(Math.floor(picked.length / 2), 0, bots[primary]);
  const teams = Object.values(conversations).filter(isTeam).length;
  return { cast: picked.slice(0, 7).map((b) => b.avatar_seed), tally: celebrationTally(mine.length, teams, Object.keys(routines).length) };
}

function WhatsNewBody({ releases, current, isAdmin, onClose }: { releases: Release[]; current: string; isAdmin: boolean; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); onClose(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  const party = useCelebration();
  /** A new major version (1.0…) among what's shown: the party instead of the plain header. */
  const milestone = releases.map((r) => r.version).find(isMilestone);
  const items = releases.flatMap((r) => r.items).filter((i) => releaseShows(i, isAdmin));
  return (
    <div className="whats-new col">
      {milestone ? (
        <div style={{ padding: "32px 32px 24px", position: "relative", zIndex: 1 }}><CelebrationHeader version={milestone} cast={party.cast} tally={party.tally} /></div>
      ) : (
        <div className="whats-new-head col">
          <div className="whats-new-cast row" aria-hidden>
            {CAST.map((seed, i) => (
              <span key={seed} style={{ zIndex: i === 2 ? 1 : 0, transform: i === 2 ? undefined : "translateY(8px)", marginLeft: i ? -10 : 0 }}>
                <Mascot seed={seed} size={i === 2 ? 64 : 46} blinks={i === 2} />
              </span>
            ))}
          </div>
          <div className="whats-new-title">Novidades</div>
          <div className="t-small muted">{releases.length > 1 ? `Desde a versão que você usava até a ${current}` : `Versão ${releases[0]?.version ?? current}`}</div>
        </div>
      )}
      <div className="whats-new-scroll">
        <div className="whats-new-list col">
          {items.map((item, i) => {
            const S = SYMBOLS[item.symbol];
            const hue = HUES[TILE_HUES[i % TILE_HUES.length]];
            return (
              <div key={item.title + i} className="whats-new-item row">
                <span className="whats-new-tile" aria-hidden style={{ background: `linear-gradient(${hue}, color-mix(in srgb, ${hue} 78%, #000))` }}>
                  {S ? <S size={16} strokeWidth={2.4} color="#fff" /> : <Icon name={item.symbol} size={16} weight="bold" color="#fff" />}
                </span>
                <div className="col grow" style={{ gap: 2 }}>
                  <div className="t-body semibold" style={{ color: "var(--text)" }}>{item.title}</div>
                  <div className="t-small muted">{item.text}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="whats-new-foot"><Button variant="primary" size="lg" style={{ width: 240 }} onClick={onClose}>{milestone ? "Vamos lá" : "Entendi"}</Button></div>
    </div>
  );
}

/**
 * Every version, newest first: what it brought and what it fixed, more than the Novidades sheet (Pessoa1, 20/10).
 * The newest one open; the others open with a click (Ajustes › Atualizações › Ver todas as versões).
 */
export function ReleaseHistory({ isAdmin, current, releases = RELEASES }: { isAdmin: boolean; current: string; releases?: Release[] }) {
  const shown = releases.filter((r) => r.fixes.length > 0 || r.items.some((i) => releaseShows(i, isAdmin)));
  const [open, setOpen] = useState<Set<string>>(new Set([shown[0]?.version ?? ""]));
  const count = (n: number, f: number) => [n ? `${n} ${n === 1 ? "novidade" : "novidades"}` : null, f ? `${f} ${f === 1 ? "correção" : "correções"}` : null].filter(Boolean).join(" · ");
  return (
    <div className="col" style={{ gap: 8 }}>
      {shown.map((r) => {
        const items = r.items.filter((i) => releaseShows(i, isAdmin));
        const isOpen = open.has(r.version);
        return (
          <div key={r.version} className="release-card">
            <button type="button" className="row release-card-head" aria-expanded={isOpen}
              onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(r.version)) n.delete(r.version); else n.add(r.version); return n; })}>
              <span className="t-body semibold">Versão {r.version}</span>
              {r.version === current && <span className="release-this t-caption">Esta versão</span>}
              <span className="grow" />
              <span className="t-caption subtle">{count(items.length, r.fixes.length)}</span>
              <Icon name="chevron.right" size={11} weight="semibold" color="var(--text-subtle)" style={{ transform: isOpen ? "rotate(90deg)" : undefined, transition: "transform var(--disclose)" }} />
            </button>
            {isOpen && (
              <div className="col selectable disclosed" style={{ gap: 12, padding: "2px 16px 16px" }}>
                {items.length > 0 && <div className="t-caption semibold muted">Novidades</div>}
                {items.map((item) => (
                  <div key={item.title} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                    <span style={{ width: 20, display: "inline-flex", justifyContent: "center", marginTop: 2 }}>
                      {SYMBOLS[item.symbol] ? (() => { const S = SYMBOLS[item.symbol]; return <S size={13} color="var(--text-muted)" />; })() : <Icon name={item.symbol} size={13} color="var(--text-muted)" />}
                    </span>
                    <div className="col" style={{ gap: 2 }}>
                      <span className="t-small medium">{item.title}</span>
                      <span className="t-caption subtle">{item.text}</span>
                    </div>
                  </div>
                ))}
                {r.fixes.length > 0 && <div className="t-caption semibold muted">Correções</div>}
                {r.fixes.map((fix) => (
                  <div key={fix} className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                    <span style={{ width: 20, display: "inline-flex", justifyContent: "center", marginTop: 2 }}><Icon name="wrench.and.screwdriver" size={12} color="var(--text-muted)" /></span>
                    <span className="t-caption subtle">{fix}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
