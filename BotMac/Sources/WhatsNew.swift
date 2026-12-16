// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
import SwiftUI
import BotKitUI

/// After an update, once: what changed, in a few lines. Someone who just installed sees the tour
/// instead; someone who skipped versions sees everything since the last one they opened.
enum WhatsNew {
    struct Item: Identifiable {
        enum Only { case mac, phone, admin }
        let symbol: String
        let title: String
        let text: String
        var only: Only? = nil
        var id: String { title }
    }
    struct Release {
        let version: String; let items: [Item]
        /// The bugs it fixed (Ajustes › Atualizações › Histórico de versões).
        var fixes: [String] { WhatsNew.fixes[version] ?? [] }
    }

    /// Bugs fixed in each version, for the version history (Pessoa1, 20/10: what each update fixed,
    /// for every update). Filled from the 1.0 on; older ones show only what was new.
    static let fixes: [String: [String]] = [
        "1.4.4": [
            "Os apps conectados diziam \"Ligado\" mesmo quando o servidor não respondia.",
            "O círculo de seleção empurrava a linha dos apps.",
        ],
        "1.4.3": [
            "Clicar com o botão direito em Sem pasta mostrava uma faixa vazia.",
            "Arrastar um Bot mostrava o + de copiar.",
        ],
        "1.4.2": [
            "Uma resposta digitada para a pergunta de um Bot não aparecia na conversa.",
            "O brilho da tela abrindo não ocupava o bloco inteiro.",
            "No iPhone, a lista de conversas demorava para abrir.",
        ],
        "1.4.1": [
            "Bots no Codex não conseguiam clicar nem digitar no navegador.",
            "Um app que travava ao abrir escondia os outros, e o n8n sumia.",
            "No menu de modelo, o nome do motor grátis passava por cima da linha de baixo.",
            "No iPhone, tocar num pedido abria a conversa, mas não levava até ele.",
        ],
        "1.2.1": [
            "O cartão de conectar o WhatsApp não aparecia, e o Bot ficava parado esperando.",
            "Depois de uma queda de internet, o Mac às vezes perdia a conexão com a conta sem avisar, e o que os Bots faziam não chegava ao app.",
        ],
        "1.2": [
            "No iPhone, o quadro de tarefas não rolava para baixo.",
            "Um Bot ficava 12 minutos parado, sem dizer nada, quando o Mac esperava a permissão para abrir a pasta Documentos.",
            "Depois de um Recusar, o Bot às vezes tentava a mesma coisa por outro caminho.",
            "Na lista de conversas, um pedido já decidido continuava aparecendo como \"Pediu sua permissão\".",
        ],
        "1.1.1": [
            "No Mac, as caixas do código de login (X, Discord…) mostravam um número solto entre elas, e a primeira ficava vazia.",
            "Um código digitado um pouco depois de o Bot parar de esperar dava erro; agora ele ainda entra e o Bot segue.",
        ],
        "1.1": [
            "No grupo de outra pessoa, uma mensagem mandada antes de a chave do grupo chegar ficava ilegível para os outros.",
            "Com a barra lateral do Mac recolhida, Novo Bot e Nova equipe no + não abriam.",
            "Bots dentro de uma equipe apareciam sem etiqueta na lista, mesmo com cargo no painel.",
            "A rodinha de progresso na ilha do Mac e na Dynamic Island perdia o lado esquerdo.",
            "A equipe ficava acordada com todos os Bots dela dormindo.",
        ],
        "1.0.9": [
            "No Mac, o + ia direto para Novo Bot, e criar uma equipe ficava escondido no botão direito.",
            "Com a lista de etapas no chat, a linha de baixo repetia a etapa em vez de dizer o que o Bot estava fazendo.",
            "Um Bot que o dono punha no grupo depois aparecia sem nome nem rosto para os outros.",
            "Às vezes um Bot terminava a mensagem com \u{201C}NO_REPLY\u{201D}.",
        ],
        "1.0.8": [
            "Grupos compartilhados ficavam todos em \u{201C}Mensagem protegida\u{201D}, e no grupo de outra pessoa não dava para mandar mensagem nem ver quem estava nele.",
            "O link de convite para uma equipe não era clicável no WhatsApp.",
            "Tocar em Aprovo num cartão aparecia no chat como se você tivesse escrito, e o cartão continuava pedindo aprovação.",
            "Um Bot dizia que ia ver algo e parava ali, e às vezes respondia em inglês.",
            "\u{201C}Digitando\u{2026}\u{201D} aparecia no meio da conversa ou empilhado.",
            "Uma conversa cortada por um reinício do agente não continuava sozinha.",
        ],
        "1.0.7": [
            "Com Bots na nuvem ligado e a nuvem sem responder, o Mac dizia que o agente estava desligado, e Ligar de novo não resolvia.",
            "Uma nuvem que perdia o login ficava parada o dia todo, sem voltar sozinha.",
        ],
        "1.0.6": [
            "Um Bot que terminava um relatório com \u{201C}Vou seguir agora\u{2026}\u{201D} parava ali e só voltava quando você perguntava.",
            "Mensagens entre Bots chegavam 2 ou 3 vezes depois de uma queda de conexão.",
            "Cartões de aprovação expiravam; agora ficam abertos esperando você.",
            "O OpenCode 2 não funcionava: todo pedido falhava.",
            "Os logins dos cérebros não subiam para os Bots na nuvem.",
            "Uma rodada parada em \u{201C}esperando você\u{201D} segurava a fila inteira do Bot.",
            "Instalar skills enchia o chat de arquivos.",
            "Anexo novo com o nome de um antigo fazia o Bot ler a versão velha.",
            "Habilidades longas eram cortadas sem aviso.",
            "Memórias novas sumiam quando um Bot passava de 60.",
            "No Mac, o QR de Entrar no iPhone ficava embaixo do texto e não dava para escanear.",
            "As equipes perdiam mensagens quando o iPhone voltava ao app.",
            "O app do Mac usava muito processador parado e ao trocar de conversa.",
        ],
        "1.0.4": [
            "O app do iPhone fechava ao abrir na 1.0.3: a parte que atualiza os widgets e a Dynamic Island não recebia os dados do app.",
            "Os Detalhes de um pedido de aprovação eram cortados no meio (\u{201C}não dá pra ler tudo\u{201D}).",
            "Um comando que só lia vídeos parava pela regra de pagamentos: o nome do arquivo e o \u{201C}sem pagar\u{201D} da descrição do Bot contavam como dinheiro.",
            "O botão Editar regra não abria nada na regra fixa Sempre com você; agora o cartão diz que ela não pode ser mudada.",
        ],
        "1.0.3": [
            "O app demorava para abrir (até 9 s): o banco conferia o acesso a cada mensagem lida.",
            "O app não abria (\u{201C}Não consegui falar com o agente\u{201D}) quando o banco estava lento.",
            "A conversa abria rolada para cima quando o histórico chegava depois de abrir.",
            "Um Bot travava depois que o filtro de segurança da Anthropic recusava um pedido. Agora ele tenta de novo numa sessão nova, e /clear (ou /limpar) começa uma conversa limpa.",
            "No iPhone, o app inteiro era redesenhado a cada mensagem e a cada passo de um Bot (widgets e Dynamic Island), o que travava o celular.",
            "Os relatórios de travamento chegavam cortados e todos no mesmo grupo; agora dizem onde o app travou.",
            "A tela do Bot voltava a mostrar ele dormindo assim que a tarefa acabava, mesmo ligada.",
            "A aba Computador ficava carregando para sempre.",
            "As telas 3 a 5 não voltavam depois que o computador dos Bots reiniciava.",
            "O computador dos Bots conseguia acessar serviços do seu Mac; agora fica isolado dele.",
            "Conversas longas gastavam tokens demais: o Claude Code passa a resumir a conversa a partir de 200 mil tokens.",
            "Os botões dos cartões dos Bots (Aprovar e outros) iam para o campo de mensagem em vez de enviar.",
            "Engasgos na voz durante as ligações.",
            "No iPhone, o nome das pastas ficava nítido por cima do desfoque da busca.",
            "As memórias do Bot principal não fechavam.",
            "No carregamento do Mac, o rosto ficava fora do centro e os botões da barra lateral apareciam antes da hora.",
        ],
        "1.0.2": [
            "Um clique que não dava certo (um aviso de cookies na frente) deixava o Bot parado até 15 minutos; agora ele desiste em 10 s e resolve.",
            "Rotinas frequentes deixavam o computador dos Bots ligado o dia todo, ocupando memória do Mac.",
            "O navegador do Bot abria abas sem precisar e não fechava as que não usava mais.",
        ],
        "1.0.1": [
            "Conversas antigas e equipes mais quietas abriam vazias.",
            "Mensagens e recados chegavam duplicados entre os Bots quando um Bot continuava sozinho.",
            "Mensagens fixadas e editadas não ficavam salvas no servidor nem apareciam nos outros aparelhos.",
            "Mercado Livre, Mercado Pago, Stripe, Zapier, Airtable, Perplexity, Intercom, monday, Cloudflare e Calendly não conectavam.",
            "O print da tela do Bot mostrava a aba errada.",
            "No iPhone, a conversa travava ao abrir (relatório de travamento do Pessoa1).",
        ],
        "1.0.0": [
            "Equipes quietas apareciam vazias, só com \u{201C}Grupo criado\u{201D}.",
            "O navegador do computador dos Bots caía e voltava em branco, sem as abas, por falta de memória.",
            "O iPhone travava ao desenhar os menus: Exportar conversa escrevia a conversa inteira a cada redesenho.",
            "O aviso \u{201C}o arquivo não chegou\u{201D} aparecia mesmo com o arquivo na pasta.",
            "Responder um Bot num grupo não chamava esse Bot.",
            "Palavras como \u{201C}todos\u{201D} no meio da frase acordavam a equipe inteira.",
            "Bots diziam \u{201C}Pronto\u{201D} sem conferir o que tinham feito.",
            "No Mac, o botão azul de atualizar abria e fechava sem parar com o mouse em cima.",
        ],
    ]

    /// Newest first. Add the version's lines here before publishing it.
    static let releases: [Release] = [
        Release(version: "1.4.8", items: [
            Item(symbol: "desktopcomputer", title: "Seus Bots neste Mac",
                 text: "Abra o Bots no Mac original e espere a migração terminar. Confira suas conversas e arquivos antes de trocar de computador. As novas conversas pessoais ficam no disco sem criptografia do Bots.", only: .mac),
            Item(symbol: "iphone", title: "Reconecte o iPhone",
                 text: "Depois da migração, gere um código no Mac em Ajustes → Conta → Parear o iPhone. No iPhone, abra Ajustes → Conta → Seu Mac e conecte com o código.", only: .phone),
            Item(symbol: "server.rack", title: "Servidor próprio",
                 text: "Você também pode hospedar os Bots em uma VPS. Uma instalação nova na VPS começa vazia.")
        ]),
        Release(version: "1.4.7", items: []),
        Release(version: "1.4.6", items: []),
        Release(version: "1.4.5", items: []),
        Release(version: "1.4.4", items: [
            Item(symbol: "list.bullet.rectangle", title: "Briefing da edição",
                 text: "Antes de editar um vídeo, o Bot faz as perguntas num cartão só: você escolhe, escreve ou deixa com ele, e manda tudo junto."),
            Item(symbol: "person.2", title: "Líder contrata",
                 text: "O líder de uma equipe cria os Bots da equipe dele: o CEO contrata o CTO, e você fala só com o CEO."),
            Item(symbol: "checkmark.seal", title: "Apps com o estado real",
                 text: "Cada app mostra se o servidor respondeu e quantas ferramentas chegam; o MCP próprio ganha o ícone do site."),
            Item(symbol: "slider.horizontal.3", title: "Janelas novas",
                 text: "Servidor MCP próprio e Nova chave com a cara do Bots."),
        ]),
        Release(version: "1.4.3", items: [
            Item(symbol: "checkmark.seal", title: "Testar conexão dos apps",
                 text: "Ao salvar um app, o Bots já testa: mostra quantas ferramentas chegam aos Bots ou o porquê, como um token recusado."),
            Item(symbol: "key", title: "Ninguém fica trancado",
                 text: "O PC trancado também abre pelo QR do iPhone, e quem não tem a chave em lugar nenhum pode começar com uma chave nova."),
            Item(symbol: "message", title: "Lista como no WhatsApp",
                 text: "A equipe é uma conversa e os Bots dela aparecem soltos na lista também."),
            Item(symbol: "square.grid.2x2", title: "Arrastar entre pastas",
                 text: "Arraste um Bot ou uma equipe para outra pasta, e o nome de uma pasta para trocar a ordem."),
        ]),
        Release(version: "1.4.2", items: [
            Item(symbol: "speedometer", title: "Raciocínio no Claude",
                 text: "Bots no Opus e no Sonnet escolhem quanto pensar, de Leve a Máximo, como no Codex."),
            Item(symbol: "list.bullet.rectangle", title: "Etapas que acompanham você",
                 text: "Se você muda o plano no meio da tarefa, o Bot atualiza a lista de etapas antes de seguir."),
            Item(symbol: "message", title: "Conversa sobe na lista",
                 text: "Mensagem nova leva a conversa para o topo na hora, como no WhatsApp, em grupos e nos Bots."),
            Item(symbol: "key", title: "Sem código de recuperação",
                 text: "Um Mac novo da mesma conta Apple abre sozinho, e um Mac trancado se destranca pelo iPhone com um QR."),
            Item(symbol: "text.viewfinder", title: "Perguntar sobre a tela",
                 text: "No iPhone, aperte o Botão de Ação em qualquer app e pergunte: o Bot vê a tela e responde por cima. Ajustes › Perguntar sobre a tela."),
            Item(symbol: "plus", title: "Pastas no iPhone",
                 text: "Nova pasta no botão +, e Excluir Bot ao segurar um Bot na lista."),
        ]),
        Release(version: "1.4.1", items: [
            Item(symbol: "checkmark.shield", title: "Pedidos numa fila",
                 text: "Esperando você mostra o pedido de cima inteiro, com o comando e o porquê, e Abrir leva direto ao pedido na conversa."),
            Item(symbol: "cpu", title: "Menu de modelo novo",
                 text: "Cada modelo com ícone e uma linha dizendo para que serve, e os motores numa página só."),
            Item(symbol: "hand.raised", title: "Lista mais arrumada",
                 text: "Pastas de volta em Todos, a função dos Bots fixados embaixo do nome e só Bots na aba Bots."),
            Item(symbol: "checkmark.seal", title: "Apps em todos os motores",
                 text: "O n8n e os outros apps que pedem aprovação funcionam também no Codex e no motor grátis."),
            Item(symbol: "arrow.down.circle", title: "Atualizar sem entrar",
                 text: "Uma versão nova já aparece na tela de entrar, e o computador dos Bots ganhou tema escuro e ícones novos."),
        ]),
        Release(version: "1.4", items: [
            Item(symbol: "server.rack", title: "Os Bots mudaram de servidor",
                 text: "Conversas, Bots e memórias vieram junto; os anexos antigos voltam até 17/11."),
        ]),
        Release(version: "1.3", items: [
            Item(symbol: "paintpalette", title: "Bots com cara nova",
                 text: "Perfil, Editar Bot e equipes com o topo na cor do Bot, as instruções num cartão e a tela do computador ligando com o mascote acordando."),
            Item(symbol: "sparkles", title: "Ofertas do dia",
                 text: "Ligue em Ajustes e, às 9h, o Bot principal olha seu e-mail, agenda e conversas e oferece até 3 coisas que pode fazer por você."),
            Item(symbol: "message", title: "WhatsApp direto",
                 text: "Conecte o WhatsApp em Conectar apps. Os Bots mandam fotos e arquivos, e cada envio tem Desfazer."),
            Item(symbol: "text.book.closed", title: "Tópicos, Fixados e mais",
                 text: "Tópicos dentro de uma equipe, fixar arquivos na Biblioteca, buscar numa página com ⌘F, Só não lidas com ⇧⌘U e o app em inglês."),
            Item(symbol: "power", title: "Computador dos Bots do seu jeito",
                 text: "Reinicie em Ajustes e escolha se ele liga sozinho quando um Bot precisa ou só quando você mandar."),
        ]),
        Release(version: "1.2.1", items: [
            Item(symbol: "message", title: "Conectar o WhatsApp de novo",
                 text: "O cartão para conectar o WhatsApp aparece na conversa, com o QR ou um código pelo seu número (o jeito no iPhone). Enquanto você conecta, o Bot continua conversando."),
        ]),
        Release(version: "1.2", items: [
            Item(symbol: "slider.horizontal.3", title: "Ajustes de cara nova",
                 text: "Menos texto e um jeito só para cada coisa: chave para ligar, valor para escolher, azul para abrir. O modo simples mostra só o essencial."),
            Item(symbol: "paperplane", title: "O que você manda, sai na hora",
                 text: "Pediu para mandar uma mensagem num grupo ou conversa que você nomeou? O Bot manda e mostra a linha com Desfazer por 10 segundos. O que ele decide sozinho continua pedindo seu ok."),
            Item(symbol: "hand.raised", title: "Recusou, o Bot para",
                 text: "Ao recusar um cartão, o Bot para e não tenta de outro jeito. Dá para dizer o porquê em uma linha."),
            Item(symbol: "key", title: "Logins e dados salvos",
                 text: "No pedido de login, Salvar para a próxima guarda o login no Mac. Na próxima vez, o Bot entra sozinho. Seus dados para formulários ficam em Pagamentos e logins."),
            Item(symbol: "link", title: "Entrar no site ou conectar o app",
                 text: "Quando o site tem um app em Conectar apps, o cartão oferece conectar o app primeiro: um toque, e vale para todos os Bots."),
            Item(symbol: "play.rectangle", title: "Hoje e Ajuste em vídeo",
                 text: "Para aprovar uma mudança de tela, o Bot mostra a animação de hoje e a ajustada lado a lado, em câmera lenta."),
            Item(symbol: "message", title: "WhatsApp na hora",
                 text: "Uma rotina pode acordar quando chega mensagem no WhatsApp, sem esperar a próxima volta."),
            Item(symbol: "folder.badge.questionmark", title: "Pastas do Mac",
                 text: "Se o Mac pedir permissão para uma pasta, a conversa avisa em vez de o Bot ficar parado. Preparar este Mac pede isso antes.", only: .mac),
        ]),
        Release(version: "1.1.1", items: [
            Item(symbol: "number.square", title: "Código de login sem tropeço",
                 text: "As caixas do código (X, Discord e outros) ficaram firmes no Mac, e um código digitado um pouco depois ainda entra e o Bot segue."),
        ]),
        Release(version: "1.1", items: [
            Item(symbol: "person.2.badge.plus", title: "Seus Bots no grupo dos outros",
                 text: "Num grupo de outra pessoa em que você é admin, Adicionar meus Bots traz os seus Bots. Cada um responde do seu computador, com o seu cérebro, e ali só conversa e pesquisa na web."),
            Item(symbol: "bell.badge", title: "Avisos no grupo",
                 text: "O grupo avisa quando alguém entra, sai, é tirado, vira admin ou traz um Bot. Membros mostra a foto de cada pessoa junto com os Bots."),
            Item(symbol: "alarm", title: "Bots que voltam sozinhos",
                 text: "Quando um Bot deixa um build, um render ou uma exportação rodando, ele volta na hora em que termina e conta o resultado."),
            Item(symbol: "plus.square.on.square", title: "Novo Bot e Nova equipe de cara nova",
                 text: "Novo Bot com uma prévia viva ao lado; Nova equipe com os mascotes para tocar e o jeito de trabalhar num seletor.", only: .mac),
            Item(symbol: "list.bullet", title: "Listas ao escrever",
                 text: "No campo de mensagem, \"- \" vira \"• \" e a próxima linha já continua a lista."),
            Item(symbol: "envelope", title: "Entrar ficou mais simples",
                 text: "Uma porta só: digite o e-mail e toque em Continuar. Se for a primeira vez, o código já cria a sua conta."),
        ]),
        Release(version: "1.0.9", items: [
            Item(symbol: "person.2", title: "Pessoas e Bots juntos no grupo",
                 text: "Em Membros aparecem as pessoas, com a foto, e os Bots, numa lista só. O @ chama também as pessoas."),
            Item(symbol: "rectangle.split.3x1", title: "Liberar só o quadro da equipe",
                 text: "Num grupo com colegas, você pode liberar o quadro, os cargos e as notas da equipe sem liberar o seu Mac."),
            Item(symbol: "plus", title: "Criar pelo +",
                 text: "No Mac, o + da barra lateral oferece Novo Bot e Nova equipe, como no iPhone.", only: .mac),
        ]),
        Release(version: "1.0.8", items: [
            Item(symbol: "photo.on.rectangle", title: "Fotos e vídeos como no WhatsApp",
                 text: "Mídias seguidas viram um álbum. No iPhone, passe para o lado para ver as outras; no Mac, os arquivos abrem dentro da janela, com as setas para os outros da conversa."),
            Item(symbol: "list.bullet.rectangle", title: "Etapas de um trabalho longo",
                 text: "Ao começar algo grande, o Bot monta a lista de etapas e marca cada uma. Depois da resposta, uma linha mostra o que ele fez e quanto tempo levou."),
            Item(symbol: "person.3", title: "Bots sabem o que foi dito nos grupos",
                 text: "Na conversa direta, o Bot sabe o que mudou nos grupos de que participa e pode ler um grupo inteiro."),
            Item(symbol: "at", title: "Marcar com @",
                 text: "Num grupo, o @ mostra cada Bot com o mascote, o nome e o que ele faz."),
            Item(symbol: "plus.bubble", title: "Novo Bot no iPhone",
                 text: "Igual ao Mac: do zero, com mascote, nome, formas e cores, ou um Bot pronto.", only: .phone),
            Item(symbol: "app.connected.to.app.below.fill", title: "Apps conectados",
                 text: "Outros apps do seu Mac podem ler seus Bots, as memórias e o trabalho ao vivo, com uma chave só deles. Só leitura.", only: .mac),
        ]),
        Release(version: "1.0.7", items: [
            Item(symbol: "rectangle.portrait.and.arrow.right", title: "Sair da conta de um cérebro",
                 text: "Em Ajustes › Cérebro, cada cérebro pronto tem Sair: Claude Code, Codex, OpenCode e Grok. Para usar outra conta, entre de novo.", only: .mac),
            Item(symbol: "cloud", title: "Bots na nuvem mais confiáveis",
                 text: "Se a nuvem parar de responder, ela recomeça sozinha. Enquanto isso, o app avisa e oferece Voltar para o Mac."),
        ]),
        Release(version: "1.0.6", items: [
            Item(symbol: "person.3", title: "Grupos com colegas",
                 text: "Num grupo seu, Convidar pessoas gera um link (e um QR) que vale 3 dias. Quem entra vê a conversa e fala com os seus Bots; o que é só seu fica de fora, e você escolhe o que os Bots podem usar ali."),
            Item(symbol: "doc.richtext", title: "Páginas vivas",
                 text: "O Bot cria páginas com números, gráficos, abas e tabelas. Elas aparecem no chat como cartão, abrem para ler ou editar junto com ele, guardam as versões e viram PDF."),
            Item(symbol: "arrow.uturn.backward", title: "Selecionar vários, com Desfazer",
                 text: "Memórias, habilidades, rotinas, regras, apps conectados, o quadro da equipe e a lista de conversas: selecione vários, apague, mova ou oculte de uma vez, e desfaça em até 8 segundos."),
            Item(symbol: "key", title: "Chaves num campo seguro",
                 text: "Quando um Bot precisa de uma chave de API, ele pede num campo seguro: ela vai direto para o Mac e nunca entra na conversa. Em Ajustes › Chaves você vê, troca e apaga as chaves."),
            Item(symbol: "creditcard", title: "Compras pequenas, dentro dos seus limites",
                 text: "Em Ajustes › Pagamentos você liga, escolhe quais Bots podem pagar e define um limite por compra e por mês. O chat avisa cada pagamento. Vem desligado.", only: .mac),
            Item(symbol: "envelope", title: "Organizar o Gmail de uma vez",
                 text: "O Bot propõe arquivar, mover ou marcar muitos e-mails, mostra exemplos, testa com 50 e só depois aplica no resto. Dá para desfazer por 30 dias, e ele nunca apaga."),
            Item(symbol: "lock.rectangle", title: "Entrar em sites com o 1Password",
                 text: "No cartão de login, \u{201C}Usar o 1Password\u{201D} pede o Touch ID e leva o login direto para a página no computador dos Bots, sem passar pela conversa.", only: .mac),
            Item(symbol: "brain", title: "Cérebro leve e forte",
                 text: "Com \u{201C}Leve e forte\u{201D}, o Bot conversa no modo leve e sobe sozinho para o forte quando o pedido pede: explicar, desenhar, código, análise. \u{201C}Upgrade cerebral\u{201D} deixa o forte ligado por 1 hora."),
            Item(symbol: "text.bubble", title: "Mandar mensagem sem interromper",
                 text: "Com o Bot trabalhando, o que você manda entra no que ele está fazendo, sem parar o trabalho. Vale para o Claude Code; os outros cérebros ainda param para ler."),
            Item(symbol: "list.bullet.rectangle", title: "Etapas e o rosto do que ele faz",
                 text: "Num trabalho longo, o Bot mostra as etapas e marca cada uma. O mascote faz a cara do que está fazendo, e quem está parado há um tempo cochila na lista."),
            Item(symbol: "hand.raised", title: "Responder direto do Esperando você",
                 text: "No Mac, passe o mouse para permitir ou recusar, ou use Permitir todos. No iPhone, deslize a linha. Pedidos de senha, dinheiro e compartilhamento nunca são permitidos em massa."),
            Item(symbol: "capsule", title: "Ilha no notch",
                 text: "Os Bots aparecem no notch do Mac: trabalhando, esperando você ou terminados. Passe o mouse para abrir e responder. Num monitor sem notch, ela desenha um.", only: .mac),
            Item(symbol: "speedometer", title: "Bem mais leve",
                 text: "O app do Mac parado quase não usa mais o processador, e trocar de conversa, abrir os Ajustes e o perfil de um Bot ficaram bem mais leves. As imagens do chat ocupam muito menos memória."),
        ]),
        Release(version: "1.0.5", items: [
            Item(symbol: "person.2.badge.gearshape", title: "Bots prontos",
                 text: "No Novo Bot, oito cargos já com o trabalho escrito: chefe de gabinete, vendas, suporte, financeiro, recrutamento, conteúdo, concorrência e código. Cada um se apresenta, oferece uma rotina e só cria depois do seu sim."),
            Item(symbol: "waveform", title: "Sete vozes novas nas ligações",
                 text: "As vozes Phonon, em português e com sotaques diferentes, começam a falar quase na hora. Para ouvi-las, aceite os termos em huggingface.co/gradium/phonon-40m-pt e entre no Hugging Face no Mac; sem isso, elas falam como a Lia ou o Caio. As vozes Clara e Tomás saíram.", only: .mac),
            Item(symbol: "pause.circle", title: "Pausar um Bot e ver a fila dele",
                 text: "O que ele está fazendo termina e o resto espera até você retomar. A fila mostra o que vai rodar (rotinas, mensagens de outros Bots, as suas), e dá para tirar qualquer coisa dela."),
            Item(symbol: "rectangle.topthird.inset.filled", title: "Os Bots na tela",
                 text: "Quando um Bot trabalha ou espera você, ele aparece em volta do recorte da câmera, ou só os mascotes ao lado dele, ou numa coluna na borda da tela. Passe o mouse para permitir, negar ou responder sem abrir o Bots. Em Ajustes › Geral › Avisos.", only: .mac),
            Item(symbol: "qrcode", title: "Entrar no iPhone pelo QR do Mac",
                 text: "Em Bots no iPhone › Entrar no iPhone, um QR de uso único entra no iPhone com a sua conta e já traz a chave das conversas, sem e-mail nem código."),
            Item(symbol: "antenna.radiowaves.left.and.right", title: "Rotinas que o Stripe, o HubSpot e outros acordam",
                 text: "Peça \"quando um cliente pagar, me avisa\": a rotina ganha um endereço próprio para colar no serviço, e cada aviso acorda o Bot com o evento."),
            Item(symbol: "arrow.down.circle", title: "Avisos de atualização dos motores",
                 text: "Quando sai uma versão nova do Claude Code, do Codex, do OpenCode ou do Grok, aparece um aviso com Atualizar. O Cursor também passa a ser um cérebro para os Bots.", only: .mac),
            Item(symbol: "slider.horizontal.3", title: "Ajustes mais simples",
                 text: "Com o Modo avançado desligado (no topo de Ajustes › Geral), ficam só Geral, Bots, Memórias e Atualizações, sem uso, tokens e outros controles técnicos. Nada é apagado."),
            Item(symbol: "lock.fill", title: "Contas novas já começam cifradas",
                 text: "As conversas saem do Mac cifradas de ponta a ponta desde o primeiro dia, e o app pede para você guardar o código de recuperação."),
        ]),
        Release(version: "1.0.4", items: [
            Item(symbol: "iphone", title: "O iPhone abre de novo",
                 text: "A 1.0.3 fechava o app do iPhone logo ao abrir. Corrigido.", only: .phone),
            Item(symbol: "checkmark.shield", title: "Pedidos de aprovação mais claros",
                 text: "Os detalhes de um pedido aparecem inteiros e organizados, e pedidos longos abrem a folha em tela cheia. Um comando que só lê vídeos não para mais como se fosse pagamento."),
        ]),
        Release(version: "1.0.3", items: [
            Item(symbol: "cloud", title: "Bots na nuvem (experimental)",
                 text: "Em Ajustes › Geral, ligue Bots na nuvem e os seus Bots passam a trabalhar num servidor na nuvem o tempo todo, com o Mac ligado ou desligado, inclusive o computador deles, com os mesmos logins e o mesmo cérebro (Claude, Codex, Antigravity…). Desligue para voltar ao Mac. Ainda é um teste: avise o que não funcionar.", only: .mac),
            Item(symbol: "sidebar.right", title: "Painel do Bot mais limpo",
                 text: "O painel do Bot ficou só com Detalhes, Biblioteca e Computador. Nome e função se editam clicando neles, e o resto (instruções, cérebro, habilidades, memória, uso) fica em Editar Bot…, no botão direito, que também ficou mais curto.", only: .mac),
            Item(symbol: "bolt", title: "Abre bem mais rápido",
                 text: "O Mac e o iPhone abrem em menos de um segundo: o app pede tudo de uma vez e o banco confere o seu acesso uma vez por consulta, não a cada mensagem."),
            Item(symbol: "display", title: "Cada Bot com a sua tela",
                 text: "No computador dos Bots, cada Bot tem uma tela só dele, que liga quando ele vai usar e desliga quando ninguém usa (30 s depois que você sai da conversa ou 15 min parada). Até 5 ligadas ao mesmo tempo, e na aba Computador ele dorme até você clicar."),
            Item(symbol: "hand.raised", title: "Assumir na janela toda",
                 text: "Assumir controle abre a tela do Bot ocupando a janela inteira, com só Terminei embaixo (⌘↩).", only: .mac),
            Item(symbol: "checkmark.bubble", title: "Aprovar respostas num cartão",
                 text: "Quando um Bot prepara respostas para posts, ele mostra cada um com o print e o rascunho, e você aprova, muda ou descarta ali mesmo. Os botões dos cartões enviam na hora."),
            Item(symbol: "photo.on.rectangle", title: "Biblioteca completa",
                 text: "A Biblioteca do Bot mostra imagens, PDFs e links, não só arquivos de texto."),
            Item(symbol: "qrcode", title: "Entrar no WhatsApp por QR",
                 text: "Quando um Bot precisa do WhatsApp Web, o cartão mostra o QR ou o código de pareamento para você entrar pelo celular."),
            Item(symbol: "mic", title: "Ditado com pontuação",
                 text: "O ditado escreve com pontuação e letras maiúsculas.", only: .phone),
            Item(symbol: "square.and.arrow.up", title: "Bots na folha de compartilhar",
                 text: "Ao compartilhar qualquer coisa no iPhone, seus Bots aparecem como contatos: um toque e vai direto para ele.", only: .phone),
            Item(symbol: "iphone.radiowaves.left.and.right", title: "Agite para relatar",
                 text: "Agite o iPhone para mandar um problema com o print da tela.", only: .phone),
            Item(symbol: "list.bullet.rectangle", title: "O que está fazendo, no Mac",
                 text: "Clique em Pensando… ou Digitando… para ver o que cada Bot está fazendo, passo a passo, e parar.", only: .mac),
            Item(symbol: "eyes", title: "Bots fixados vivos",
                 text: "Os Bots fixados no topo da lista olham para o mouse e piscam, como os outros.", only: .mac),
            Item(symbol: "gearshape", title: "Ajustes mais organizados",
                 text: "Página Cérebro com o logo de cada motor, habilidades agrupadas por Bot, Uso com cada Bot recolhido e o histórico de todas as versões em Atualizações."),
        ]),
        Release(version: "1.0.2", items: [
            Item(symbol: "bolt", title: "Bots mais rápidos no computador",
                 text: "Quando um botão não dá para clicar (um aviso de cookies na frente, uma janela), o Bot percebe em segundos e resolve, em vez de ficar parado até 15 minutos. E ele abre nova aba só quando precisa, fechando as que não usa mais."),
            Item(symbol: "moon.zzz", title: "O computador dos Bots dorme de verdade",
                 text: "Ele só liga quando um Bot vai usar o navegador, não a cada mensagem nem antes de cada rotina. Uma rotina a cada meia hora deixava o computador ligado o dia todo, ocupando memória do seu Mac.", only: .mac),
            Item(symbol: "display", title: "Tela do Bot mais simples",
                 text: "No painel do Bot, a aba Computador mostra a tela ao vivo. Abrir deixa ela grande, com um botão só: Assumir controle. O resto (mexer junto, janelinha, dormir, reiniciar) fica no menu ….", only: .mac),
            Item(symbol: "waveform", title: "Voz mais natural",
                 text: "Os áudios dos Bots saem no Voxtral, da Mistral AI, o português mais natural até agora. Nas ligações, as vozes novas Clara e Tomás usam ele também."),
            Item(symbol: "person.3", title: "Sem limite de Bots",
                 text: "O Bot principal cria quantos Bots você quiser, até 8 por pedido."),
        ]),
        Release(version: "1.0.1", items: [
            Item(symbol: "clock.arrow.circlepath", title: "Conversas antigas de volta",
                 text: "Equipes e conversas mais quietas abriam vazias. Agora cada uma traz as suas mensagens, e Mostrar mensagens anteriores busca o resto."),
            Item(symbol: "arrowshape.turn.up.left.2", title: "Responder passando para outro Bot",
                 text: "Responda a mensagem de um Bot e diga o nome de outro (\"pode cuidar disso, Rui?\"): quem você citou responde, mesmo sem @. Chamar pelo nome no começo ou no fim também chama só ele."),
            Item(symbol: "pin", title: "Fixar e editar ficam salvos",
                 text: "Mensagens fixadas e a sua mensagem editada agora ficam guardadas e aparecem nos outros aparelhos."),
            Item(symbol: "doc.text", title: "Menos arquivos .md no chat",
                 text: "As anotações e listas que um Bot guarda para ele mesmo ficam na pasta dele, sem aparecer como arquivo na conversa."),
            Item(symbol: "macwindow.on.rectangle", title: "Os Bots usam os apps do seu Mac",
                 text: "Em Conectar apps, Apps do Mac: os Bots mexem no Finder, no Premiere, no DaVinci ou em qualquer app em segundo plano, sem tirar o seu mouse, com o cursor deles na tela. Uma permissão por tarefa, e rotinas nesses apps gravam os passos e repetem nas próximas vezes.", only: .mac),
            Item(symbol: "safari", title: "Cada Bot com o próprio navegador",
                 text: "As abas e os logins de cada Bot ficam com ele: o Discord que você pediu ontem continua aberto. E a tela do Bot nunca fica num Chrome em branco: mostra o que ele está fazendo."),
            Item(symbol: "person.2", title: "Mexer junto e ver numa janelinha",
                 text: "Na tela do Bot, Mexer junto: você usa a tela e ele continua trabalhando. A tela também abre numa janelinha por cima dos outros apps, com o uso de processador, memória e disco."),
            Item(symbol: "bell.badge", title: "Notificações com botões",
                 text: "Responda numa linha, escolha uma das opções de uma pergunta ou Permita e Negue um pedido direto na notificação, sem abrir o app."),
            Item(symbol: "square.grid.3x3", title: "Apps que não conectavam",
                 text: "Mercado Livre, Mercado Pago, Stripe, Zapier, Airtable, Perplexity, Intercom, monday, Cloudflare e Calendly voltaram a conectar. O Composio pede só a chave, e cada app conecta com um toque no chat quando o Bot precisar."),
            Item(symbol: "key.fill", title: "Login mais rápido",
                 text: "O cartão de login já vem com o seu e-mail, e no Mac dá para usar o login que você já tem no Chrome, sem digitar a senha."),
            Item(symbol: "paperclip", title: "Mais anexos no iPhone",
                 text: "Até 20 por mensagem, arquivos de até 250 MB e vídeos de até 1 GB.", only: .phone),
            Item(symbol: "bolt", title: "Mais rápido e mais barato",
                 text: "A conversa abre sem travar no iPhone, uma conversa longa começa de novo resumida em vez de pesar em toda resposta, rotinas não falam à toa e as mensagens não chegam mais duplicadas entre os Bots."),
        ]),
        Release(version: "1.0.0", items: [
            Item(symbol: "person.3.fill", title: "Equipes",
                 text: "Grupos e equipes viraram uma coisa só. Sem @, responde o Bot que faz mais sentido; o líder, se houver, coordena. Toda equipe tem quadro de tarefas e notas, e responder a mensagem de um Bot chama ele."),
            Item(symbol: "checkmark.circle.fill", title: "Avisa quando o Bot termina",
                 text: "Como o pedido no iFood: a Atividade ao Vivo vira \"Lia terminou ✓\" com o começo da resposta e fica na tela bloqueada.", only: .phone),
            Item(symbol: "exclamationmark.bubble.fill", title: "Precisa de atenção",
                 text: "Uma pílula âmbar na lista leva ao Bot que está esperando você, antes das não lidas."),
            Item(symbol: "text.bubble.fill", title: "A conversa ganhou de tudo",
                 text: "Fixar mensagens, buscar na conversa, fotos e arquivos, Mandar depois, Continuar quando o Bot para, editar a sua última mensagem (o Bot responde de novo) e o texto dos áudios que você manda."),
            Item(symbol: "doc.richtext.fill", title: "Relatórios em PDF",
                 text: "Pesquisa, radar ou comparação chegam num PDF bonito, com capa, seções e fontes. E qualquer mensagem vira PDF pelo menu."),
            Item(symbol: "button.horizontal.top.press.fill", title: "Botão de Ação e Atalhos",
                 text: "Mandar mensagem, Ligar para o Bot, Seus Bots, Perguntar a um Bot, Quem está trabalhando e Ver pendências, sem montar nada. No app Atalhos, também tarefas, habilidades, arquivos e rotinas."),
            Item(symbol: "eye.fill", title: "Espiar sem abrir",
                 text: "Segure uma conversa na lista para ver as últimas mensagens; ela continua não lida. Fotos fecham arrastando para baixo e o lápis desenha nelas para mandar de volta.", only: .phone),
            Item(symbol: "person.2.badge.plus", title: "Várias contas",
                 text: "Mais de um Gmail, e \"+ Conta\" em qualquer app conectado, como Notion · Trabalho. Os Bots usam todas pelo nome."),
            Item(symbol: "checkmark.seal.fill", title: "Bots que terminam o que começam",
                 text: "Eles conferem antes de dizer pronto, e render, exportação ou download grande seguem em segundo plano até acabar."),
            Item(symbol: "bubble.left.and.text.bubble.right.fill", title: "Relay mais completo",
                 text: "Os Bots leem um dia inteiro de uma conversa do WhatsApp ou Telegram, baixam os anexos, ouvem os áudios e sabem quem disse o quê."),
            Item(symbol: "desktopcomputer", title: "Computador dos Bots do seu tamanho",
                 text: "Em Ajustes, escolha memória, processadores e quantas telas, com o recomendado para o seu Mac. E o navegador dele não cai mais.", only: .mac),
            Item(symbol: "checkmark.shield.fill", title: "Permitir direto no widget",
                 text: "Os pedidos dos Bots ganham Permitir no widget de Aprovação; só o que apaga, paga ou transfere pede para abrir.", only: .phone),
        ]),
        Release(version: "0.9.10", items: [
            Item(symbol: "button.horizontal.top.press", title: "Falar com o Bot pelo Botão de Ação",
                 text: "Em Ajustes › Botão de Ação › Controle, escolha Falar com o Bot: um toque abre o Bot que você escolher já ouvindo. Também na Central de Controle, na tela bloqueada e pela Siri, sem instalar atalhos.", only: .phone),
            Item(symbol: "person.crop.circle", title: "Perfil do Bot novo",
                 text: "O Bot grande, o nome e Editar; logo abaixo, Rotinas, Biblioteca (links, arquivos e imagens por semana), Computador e Habilidades, e as notificações de cada Bot.", only: .phone),
            Item(symbol: "bell.slash", title: "Silenciar um Bot",
                 text: "Desligue as Notificações no perfil de um Bot e ele para de avisar, no iPhone e no Mac."),
            Item(symbol: "folder.badge.plus", title: "Pastas mais fáceis",
                 text: "Nova pasta pede só o nome e já leva o Bot que você segurou. Segure o título de uma pasta para Renomear, Mover para cima ou para baixo e Excluir.", only: .phone),
            Item(symbol: "phone.connection", title: "Ligação mais rápida em casa",
                 text: "No mesmo Wi-Fi do Mac, a ligação vai direto, sem passar pela nuvem, e o Bot para de falar na hora quando você fala por cima. A ligação aparece no chat como uma linha que abre o que foi dito, e há duas vozes mais calmas, Lia e Caio."),
            Item(symbol: "textformat", title: "Letra nova",
                 text: "O app agora usa a Inter. As outras continuam em Ajustes › Aparência."),
            Item(symbol: "lightbulb", title: "Sugerir uma ideia e enviar feedback",
                 text: "Em Ajustes › Ajuda, mande uma ideia ou conte um problema direto para quem faz o app."),
        ]),
        Release(version: "0.9.9", items: [
            Item(symbol: "phone.arrow.up.right", title: "Ligações sem aquela espera",
                 text: "Numa ligação, o Bot já fica pronto para a sua próxima frase e começa a falar em cerca de um segundo, não mais em três a cinco."),
            Item(symbol: "waveform", title: "Uma voz mais natural",
                 text: "Nos Macs com chip Apple, a voz das ligações ficou mais humana e com emoção leve: sorri numa boa notícia e fica mais calma numa ruim. Ela se atualiza sozinha."),
            Item(symbol: "textformat.123", title: "Números, valores e datas falados direito",
                 text: "R$ 1.250,90, 19/10 e 9h30 saem por extenso, como uma pessoa falaria, e \"sexta\" não sai mais \"secsta\"."),
            Item(symbol: "menubar.rectangle", title: "Barra de menus opcional",
                 text: "O ícone ao lado do relógio vem desligado. Para usar, ligue em Ajustes › Avisos.", only: .mac),
        ]),
        Release(version: "0.9.8", items: [
            Item(symbol: "folder", title: "Pastas e fixados na lista",
                 text: "Cada pasta vira uma seção da lista, os Bots fixados ficam grandes no topo, e uma pílula leva às conversas não lidas. No Mac, a lista ficou como a do iPhone."),
            Item(symbol: "paintpalette", title: "Temas e fontes",
                 text: "Meia-noite, Papel e Floresta, e letras arredondadas ou com serifa, em Ajustes › Aparência."),
            Item(symbol: "envelope.badge", title: "Rotinas que começam com um e-mail",
                 text: "Peça \"quando chegar e-mail de tal pessoa, faça isso\": o Bot olha o Gmail a cada 2 minutos e age quando chega."),
            Item(symbol: "sparkles", title: "Rotinas sugeridas pelo uso",
                 text: "Pediu a mesma coisa três vezes perto do mesmo horário? O Bot oferece fazer sozinho, uma vez, com Sim, Outro horário e Não."),
            Item(symbol: "leaf", title: "Rotinas que gastam menos",
                 text: "Uma rotina pode checar antes se há algo novo e só chamar a IA quando houver."),
            Item(symbol: "hare", title: "Computador dos Bots mais rápido",
                 text: "Quando você começa a digitar para um Bot que usa o computador, ele já vai acordando, e a tela e o navegador abrem de uma vez.", only: .mac),
            Item(symbol: "arrowshape.turn.up.left", title: "Responder fotos e arquivos",
                 text: "Fotos, vídeos, PDFs e áudios também podem ser respondidos, e o Bot sabe qual é. Tocar na citação leva até a mensagem respondida."),
            Item(symbol: "heart", title: "❤️ com dois toques",
                 text: "Dois toques num balão dão ❤️, e fotos e arquivos fecham arrastando para baixo.", only: .phone),
            Item(symbol: "checklist", title: "Perguntas com várias respostas",
                 text: "Quando o Bot pergunta algo com mais de uma resposta certa, você marca quantas quiser e toca em Concluído."),
            Item(symbol: "bell.badge", title: "Aviso só onde você está",
                 text: "Se você está usando o iPhone, o Mac não avisa, e vice-versa. O Bark para de tocar com o app aberto."),
            Item(symbol: "square.grid.2x2", title: "Trello, PostHog, beehiiv e Robinhood",
                 text: "Novos apps no catálogo, e daqui em diante apps novos chegam sem precisar atualizar o Bots."),
            Item(symbol: "arrow.triangle.2.circlepath", title: "O agente se atualiza sozinho",
                 text: "Correções do agente chegam sozinhas, quando nenhum Bot está trabalhando, sem atualizar o app.", only: .mac),
        ]),
        Release(version: "0.9.7", items: [
            Item(symbol: "checkmark.shield", title: "Permissões que dá para entender",
                 text: "O cartão diz em uma frase o que você está permitindo (\"Isso vai publicar o post…\"), e comandos compostos ganham \"Sempre permitir este comando\"."),
            Item(symbol: "face.smiling", title: "Reações como no WhatsApp",
                 text: "As reações ficam numa pílula na borda do balão; toque nela para ver quem reagiu. No iPhone, as suas agora aparecem.", only: .phone),
            Item(symbol: "list.bullet", title: "Lista com o seu Bot principal no topo",
                 text: "Seu Bot principal em destaque, e Grupos e Bots em seções que abrem e fecham.", only: .phone),
            Item(symbol: "hand.draw", title: "Rolagem mais lisa",
                 text: "A conversa rola de qualquer lugar da tela, inclusive começando em cima de um balão, e a seta para ir ao fim fica no meio.", only: .phone),
            Item(symbol: "arrow.up.square", title: "Seta para cima repete a mensagem",
                 text: "Na caixa de mensagem, ↑ traz o que você mandou antes nessa conversa, como no Terminal.", only: .mac),
            Item(symbol: "power", title: "O agente volta sozinho",
                 text: "Ligar o agente agora reconecta à sua conta, mostra que está ligando e, se não der, diz por quê.", only: .mac),
            Item(symbol: "key", title: "Trazer logins num Mac novo",
                 text: "Trazer os logins do navegador funciona mesmo quando o navegador do computador dos Bots ainda não estava aberto.", only: .mac),
        ]),
        Release(version: "0.9.6", items: [
            Item(symbol: "chart.bar", title: "Quanto cada Bot gasta",
                 text: "Tokens e custo estimado de hoje e dos últimos 7 dias, no perfil de cada Bot e em Ajustes › Uso, do que mais gasta para o que menos."),
            Item(symbol: "person.2", title: "O mesmo Bot no grupo e no privado",
                 text: "Num grupo, o Bot sabe o que vocês conversaram no chat dele, e o líder de uma equipe dá os cargos que ficaram vazios."),
            Item(symbol: "clock.arrow.circlepath", title: "Rotinas mais leves e em JSON",
                 text: "A primeira execução do dia lê o plano inteiro e as outras usam um resumo. E dá para importar rotinas de um arquivo JSON, com modelo para baixar."),
            Item(symbol: "key", title: "Logins de muitos navegadores, ou à mão",
                 text: "Dia, Opera, Vivaldi, Comet, Zen e outros entram na lista. Ou entre num site você mesmo no computador dos Bots, ou cole um token.", only: .mac),
            Item(symbol: "display.2", title: "Quem está em cada tela",
                 text: "Ajustes › Computador dos Bots mostra cada tela e qual Bot está nela. Status \"trabalhando\" e \"Digitando…\" presos agora se resolvem sozinhos.", only: .mac),
            Item(symbol: "number", title: "ID da tarefa no chat",
                 text: "Copie o ID de uma tarefa do quadro e cole em qualquer conversa: o Bot sabe qual é."),
            Item(symbol: "square.grid.2x2", title: "Widget com qualquer loja",
                 text: "O widget agora funciona também quando o Bots foi instalado pela FlareStore, ESign e parecidas.", only: .phone),
        ]),
        Release(version: "0.9.5", items: [
            Item(symbol: "arrow.clockwise", title: "Bots que travavam voltam a responder",
                 text: "Quando a conversa do Claude Code quebrava (por exemplo, depois de bater o limite da conta), o Bot repetia \"error_during_execution\". Agora ele recomeça sozinho numa conversa nova, lembrando as últimas mensagens do chat."),
            Item(symbol: "chart.line.uptrend.xyaxis", title: "RevenueCat com chave",
                 text: "O RevenueCat não aceita o login do Bots. Conecte com a chave secreta da API v2 (de preferência só leitura), em Project settings › API keys."),
            Item(symbol: "shield.lefthalf.filled", title: "Permitir sempre nesta rotina",
                 text: "No cartão de aprovação de uma rotina: o que faz parte dela segue sozinho, e qualquer coisa fora volta a perguntar. Desfaz na própria rotina."),
            Item(symbol: "arrow.down.circle", title: "Baixar o Relay",
                 text: "Se o Bots não acha o Relay neste Mac, Ajustes › Relay e Mensagens mostra o link para baixar.", only: .mac),
        ]),
        Release(version: "0.9.4", items: [
            Item(symbol: "rectangle.stack", title: "Avisos empilhados",
                 text: "Vários Bots falando ao mesmo tempo viram uma pilha, com o mais novo em cima. Puxe para baixo (ou aponte no Mac) para abrir, e suba um aviso para dispensar."),
            Item(symbol: "sparkles.rectangle.stack", title: "O Bot na Dynamic Island",
                 text: "Enquanto um Bot trabalha, ele aparece na ilha e na tela bloqueada, dizendo o que está fazendo.", only: .phone),
            Item(symbol: "hand.draw", title: "Deslize para permitir",
                 text: "Pedidos que apagam, pagam ou não têm volta pedem um deslize, para um toque sem querer não aprovar.", only: .phone),
            Item(symbol: "mic", title: "Segure para falar",
                 text: "Segure o microfone, fale e solte para enviar. Deslize para o lado para cancelar.", only: .phone),
            Item(symbol: "plus.circle", title: "Menu do +",
                 text: "O + abre em leque: Novo Bot, Novo grupo, Importar Bots e Seus Bots.", only: .phone),
            Item(symbol: "eyes", title: "Os Bots olham para você",
                 text: "No Entrar, eles seguem o dedo (ou o ponteiro) e piscam. As casas do código pulam, fazem uma onda ao conferir e tremem se estiver errado."),
            Item(symbol: "text.quote", title: "Citar um trecho",
                 text: "Selecione parte de uma mensagem e cite só aquilo: vai para a caixa como citação, e o Bot lê só o trecho."),
            Item(symbol: "face.smiling", title: "Grupos mais naturais",
                 text: "Quando você fala com todos, todos respondem, um de cada vez, e os colegas reagem com emoji."),
            Item(symbol: "checklist", title: "Quadro e rotinas",
                 text: "Tarefas se riscam com um check que se desenha, e você escolhe quem cuida pelos mascotes. Cada rotina aparece em blocos, com a luz correndo quando você testa."),
            Item(symbol: "square.and.arrow.down", title: "Arraste arquivos para o Bot",
                 text: "Arrastando arquivos para a conversa, o Bot vem buscar. E o botão de ligar e desligar dos Ajustes ficou líquido.", only: .mac),
        ]),
        Release(version: "0.9.3", items: [
            Item(symbol: "person.crop.circle", title: "Entrar e Crie seu perfil novos",
                 text: "O Bot espia por cima do cartão e olha para o campo, e na senha vira os olhos para não ver. O código chega em casas, com Colar, e no perfil a turma toda olha a sua foto."),
            Item(symbol: "key", title: "Login seguro na tela do Bot",
                 text: "Quando a página aberta pelo Bot pede senha, aparece o cartão de login: você entra, inclusive com código de verificação, e o Bot nunca vê a senha. Os sites não saem mais da conta ao trocar de tela."),
            Item(symbol: "display", title: "Cartão de Computador",
                 text: "Mostra a tela ao vivo e quem está com ela, com Assumir, Terminei e Pular, de qualquer aparelho. Os botões dos cartões ficaram retos e dividem a largura."),
            Item(symbol: "chevron.up.chevron.down", title: "Seletores iguais em todo o app",
                 text: "Motor, modelo, conta, líder e os outros seletores mostram o nome e uma setinha, no lugar do menu do sistema."),
            Item(symbol: "paperclip", title: "Cartão de mensagem com arquivos",
                 text: "Leva arquivos pelo WhatsApp, Gmail e iMessage, e o Enviar do Relay aparece mesmo se o Relay for ligado depois."),
            Item(symbol: "hand.point.up.left", title: "Modo trackpad mais firme",
                 text: "Segurar o dedo antes de mover não vira mais clique direito, o ponteiro não pula, e dois dedos fazem o clique direito.", only: .phone),
        ]),
        Release(version: "0.9.2", items: [
            Item(symbol: "square.grid.2x2", title: "Widgets em mais lojas",
                 text: "Nas lojas que assinam o app com um certificado próprio (FlareStore e outras), os widgets e o Compartilhar › Bots passam a ler o app pelo chaveiro. Abra o Bots uma vez depois de atualizar.", only: .phone),
        ]),
        Release(version: "0.9.1", items: [
            Item(symbol: "square.grid.2x2", title: "Widgets funcionando",
                 text: "Os widgets mostravam \u{201C}Abra o Bots\u{201D} porque não conseguiam ler o app. Agora eles mostram seus Bots, os pedidos e a equipe.", only: .phone),
            Item(symbol: "square.and.arrow.up", title: "Compartilhar › Bots",
                 text: "Mandar uma foto, um link ou um texto de outro app para um Bot volta a funcionar sem abrir o Bots.", only: .phone),
        ]),
        Release(version: "0.9.0", items: [
            Item(symbol: "square.grid.2x2", title: "Widgets",
                 text: "Seus Bots na tela de início: o Bot principal, o que espera por você, todos os Bots, a sua equipe com o quadro e um pedido de aprovação com Permitir e Negar que responde sem abrir o app. Toque e mantenha pressionado na tela de início › Editar › Adicionar widget › Bots.", only: .phone),
            Item(symbol: "lock", title: "Na tela bloqueada",
                 text: "O Bot principal trabalhando, quantos pedidos esperam por você e o que ele está fazendo, embaixo do relógio.", only: .phone),
            Item(symbol: "circle.circle", title: "Ponto de trabalhando no lugar",
                 text: "Na lista, o ponto verde de quem está trabalhando ganha um anel que se espalha, no lugar certo.", only: .phone),
        ]),
        Release(version: "0.8.10", items: [
            Item(symbol: "checkmark.shield", title: "Todos os cérebros pedem pelo cartão",
                 text: "Codex, OpenCode, Grok e Antigravity rodam comandos no seu Mac pelas suas regras e pelo cartão de aprovação, como o Claude Code. Internet, outras pastas e instalar passam por ali."),
            Item(symbol: "paperplane", title: "Mensagem pelo Relay mais fácil",
                 text: "O cartão da mensagem acha sozinho a conversa pelo nome em \u{201C}Para\u{201D} e já mostra o Enviar."),
            Item(symbol: "character.cursor.ibeam", title: "Nome do Bot no lugar",
                 text: "Em Criar novo Bot, o cursor começa onde está a dica.", only: .mac),
        ]),
        Release(version: "0.8.9", items: [
            Item(symbol: "ellipsis.bubble", title: "O que o Bot está fazendo",
                 text: "Em vez de só \u{201C}trabalhando\u{201D}, você vê \u{201C}Kirk lendo o arquivo\u{201D}, \u{201C}executando alguns comandos\u{201D}, \u{201C}clicando por aí\u{201D}… na conversa e na lista."),
            Item(symbol: "at", title: "Menções como no WhatsApp",
                 text: "Um @Nome sai em negrito, na cor do Bot, e um toque abre a conversa com ele."),
            Item(symbol: "display", title: "Todos os cérebros no computador dos Bots",
                 text: "Codex, OpenCode, Grok e Antigravity também usam o navegador e o terminal do computador dos Bots. LM Studio, Ollama e as APIs ganham Gmail, Agenda, Drive e os apps conectados, pedindo aprovação para o que muda algo."),
            Item(symbol: "phone", title: "Chamada de voz mais natural",
                 text: "O Bot não repete mais a sua fala, não corta o começo do que você diz e não interrompe por um \u{201C}uhum\u{201D}."),
            Item(symbol: "bell.slash", title: "Conversa entre os Bots em silêncio",
                 text: "Quando os Bots falam entre si, o aviso não toca. Só chega o que é para você."),
            Item(symbol: "person.3", title: "Painel de grupo e equipe novo",
                 text: "No mesmo estilo do perfil do Bot: membros, regras, líder e cargos, quadro e base de conhecimento.", only: .mac),
            Item(symbol: "keyboard", title: "⌘ Enter para mandar depois",
                 text: "Com o Bot trabalhando, ⌘ Enter deixa a mensagem na fila para quando ele terminar. Enter sozinho interrompe e envia.", only: .mac),
            Item(symbol: "text.alignleft", title: "Texto no lugar",
                 text: "Caixa de texto centrada, linhas espaçadas como no Grok Bot e a dica \u{201C}Mensagem para\u{201D} o Bot ou o grupo.", only: .mac),
        ]),
        Release(version: "0.8.8", items: [
            Item(symbol: "bubble.left.and.bubble.right", title: "WhatsApp, Telegram e Signal pelo Relay",
                 text: "Os Bots acham e leem suas conversas pelo Relay deste Mac, e o cartão da mensagem envia por ele quando você clica em Enviar. O iMessage vai pelo Mensagens do Mac. Ligue em Ajustes › Apps."),
            Item(symbol: "face.smiling", title: "Ícone novo",
                 text: "O mascote azul das boas-vindas espiando de baixo."),
            Item(symbol: "rectangle.split.3x1", title: "Mais espaço no Mac",
                 text: "A conversa usa a largura da janela, e o painel do Bot ficou mais largo, com Info, Documentos, Links e Mídia como no iPhone.", only: .mac),
            Item(symbol: "bolt", title: "Trocar de conversa sem travar",
                 text: "Com muitas equipes e pastas, a lista não engasga mais ao mudar de conversa.", only: .mac),
        ]),
        Release(version: "0.8.7", items: [
            Item(symbol: "paperplane", title: "Enviar de verdade, com a sua aprovação",
                 text: "Peça a um Bot para mandar um e-mail ou uma mensagem: ele mostra o cartão com o texto, você edita se quiser e clica em Enviar. Sai pelo seu Gmail ou pelo app conectado (Slack…). Sem o seu clique, nada sai."),
        ]),
        Release(version: "0.8.6", items: [
            Item(symbol: "person.3", title: "Grupos mais espertos",
                 text: "Sem @, respondem só os Bots a quem a mensagem diz respeito, e ao mesmo tempo. Embaixo aparece quem está trabalhando, com os mascotes juntos."),
            Item(symbol: "key", title: "Entrar em sites sem o Bot ver a senha",
                 text: "Quando o Bot precisa entrar num site, aparece um cartão. Você digita e-mail e senha no app, eles vão direto para a página e nada fica guardado."),
            Item(symbol: "checkmark.shield", title: "Aprovação num toque",
                 text: "Tocar no cartão de aprovação abre o motivo, os detalhes e os botões Permitir e Negar."),
            Item(symbol: "display", title: "Computador dos Bots em tela cheia",
                 text: "Mexa com os dedos: toque clica, segurar é botão direito, dois dedos rolam e a pinça dá zoom. Tem teclado e você pode colar e copiar entre o telefone e o computador.", only: .phone),
            Item(symbol: "arrow.down.circle", title: "Botão ↓ certeiro",
                 text: "O botão de descer vai até a última mensagem, mesmo com respostas longas."),
        ]),
        Release(version: "0.8.5", items: [
            Item(symbol: "person.2", title: "Grupos como no WhatsApp",
                 text: "Quando o mesmo Bot manda várias mensagens seguidas, o nome aparece só na primeira e o mascote fica ao lado da última, como foto.", only: .phone),
            Item(symbol: "clock", title: "Hora dentro do balão",
                 text: "A hora fica pequena no canto de cada mensagem, sem uma linha a mais embaixo."),
            Item(symbol: "photo", title: "Fotos no tamanho certo",
                 text: "A foto na conversa tem o tamanho dela, sem a caixa vazia ao lado, e a foto anexada aparece como foto antes de enviar."),
        ]),
        Release(version: "0.8.4", items: [
            Item(symbol: "bubble.left", title: "Conversa sem bastidores",
                 text: "Saem os cartões de passo a passo, o Feito e as ações liberadas sozinhas. Na conversa fica só o que precisa de você."),
            Item(symbol: "face.smiling", title: "Mascote trabalhando",
                 text: "Enquanto trabalha, o mascote olha em volta e vira a cabeça, até o Bix. Para escrever, vira uma bola e depois três pontinhos."),
            Item(symbol: "hand.tap", title: "Segurar mensagem",
                 text: "Segurar uma mensagem abre só o painel de reações e ações, sem o menu do sistema por cima.", only: .phone),
        ]),
        Release(version: "0.8.3", items: [
            Item(symbol: "checkmark.shield", title: "Aprovação mais clara",
                 text: "O cartão diz qual regra sua pausou o pedido, com Editar regra, e depois fica marcado como Aprovado ou Negado. O comando exato fica em Ver o comando."),
            Item(symbol: "list.bullet.rectangle", title: "Regras pela conversa",
                 text: "Em Comandos no Mac › Regras, crie uma regra dizendo o que o Bot pode fazer sozinho e o que pergunta antes.", only: .phone),
            Item(symbol: "ellipsis.bubble", title: "Trabalhando e digitando",
                 text: "O mascote olha em volta enquanto o Bot trabalha e vira três pontinhos enquanto ele escreve; a resposta aparece inteira quando fica pronta."),
            Item(symbol: "hand.tap", title: "Segure uma mensagem",
                 text: "Reações, responder, marcar como não lida, copiar e selecionar o texto, tudo num painel que sobe de baixo.", only: .phone),
            Item(symbol: "square.grid.2x2", title: "Conectar apps",
                 text: "Destaques e categorias numa lista só, e os seus apps num toque, no botão de instalados.", only: .phone),
            Item(symbol: "iphone.radiowaves.left.and.right", title: "Retorno tátil",
                 text: "Um toque leve ao enviar, quando o Bot responde e ao permitir ou negar. Desligue em Ajustes › Retorno tátil.", only: .phone),
            Item(symbol: "play.rectangle", title: "Vídeos na conversa",
                 text: "Um vídeo que o Bot manda toca ali mesmo, sem abrir o arquivo."),
        ]),
        Release(version: "0.8.2", items: [
            Item(symbol: "list.bullet.clipboard", title: "Trabalhando ao vivo",
                 text: "Enquanto o Bot trabalha, a conversa mostra o que ele já fez e o que está fazendo agora, com Parar e Ver a tela. Quando termina, vira um cartão com o passo a passo."),
            Item(symbol: "bubble.left.and.bubble.right", title: "Conversa mais limpa",
                 text: "As mensagens ficam embaixo, perto de onde você escreve, com o dia acima delas; ligar fica no topo; segure o nome do Bot para as outras opções.", only: .phone),
        ]),
        Release(version: "0.8.1", items: [
            Item(symbol: "cpu", title: "A IA de vários Bots de uma vez",
                 text: "Em Ajustes › Lista de conversas, ou no clique direito de um Bot: escolha todos, uma pasta ou uma equipe e troque a IA. O Bot principal também faz isso se você pedir.", only: .mac),
            Item(symbol: "hand.tap", title: "Clique no logo para trocar a IA",
                 text: "O logo ao lado do nome do Bot abre o menu com as IAs deste Mac.", only: .mac),
            Item(symbol: "square.and.arrow.down", title: "Importar escolhe a IA",
                 text: "Ao importar Bots, você vê e escolhe a IA deles, em vez de cair calado no Automático.", only: .mac),
            Item(symbol: "clock", title: "Horário das mensagens",
                 text: "A hora aparece debaixo de cada sequência de mensagens."),
            Item(symbol: "link", title: "Links que abrem",
                 text: "No iPhone, tocar num link da resposta abre a página de novo. Para copiar o texto, toque e segure na mensagem.", only: .phone),
            Item(symbol: "checkmark.shield", title: "A IA escolhida fica",
                 text: "Se a troca de IA de um Bot não for salva, o app avisa em vez de voltar para a anterior sem dizer nada.", only: .mac),
        ]),
        Release(version: "0.8.0", items: [
            Item(symbol: "gearshape", title: "Ajustes por partes",
                 text: "Uma lista curta que abre em páginas. No topo, o que os Bots estão fazendo agora e o botão para pausar todos."),
            Item(symbol: "person.crop.circle", title: "Perfil do Bot",
                 text: "O mascote, o que ele está fazendo e três atalhos: conversar, nova rotina e ver a tela. As habilidades ficam numa página só delas."),
            Item(symbol: "list.bullet", title: "A lista diz quem está trabalhando",
                 text: "Bolinha verde no mascote quando o Bot trabalha, amarela quando espera você. Filtros no topo; busca e + embaixo, perto do dedo.", only: .phone),
            Item(symbol: "photo.on.rectangle", title: "Fotos, documentos e links",
                 text: "No perfil, as fotos numa grade e os documentos e links numa lista só, sem os links que só abrem no Mac.", only: .phone),
            Item(symbol: "person.3", title: "Grupos e equipes",
                 text: "O perfil da equipe mostra os membros com o líder, as regras, o quadro e a base de conhecimento.", only: .phone),
            Item(symbol: "square.grid.2x2", title: "Conectar apps",
                 text: "Os apps que você já usa aparecem no topo; os outros, por categoria, com um só botão: Conectar.", only: .mac),
            Item(symbol: "sparkles", title: "E mais",
                 text: "Boas-vindas mais curta, a conversa mostra no topo se o Bot está trabalhando e Comandos no Mac explica cada modo."),
        ]),
        Release(version: "0.7.1", items: [
            Item(symbol: "folder", title: "Pastas",
                 text: "Crie pastas como Edição de Vídeo, DEV ou Casa (+ › Criar pasta, ou clique direito num Bot). Os Bots de uma pasta ficam dentro dela, só enxergam uns aos outros e guardam os arquivos na pasta de mesmo nome. Para um trabalho com alguns deles, crie uma mesa dentro da pasta.", only: .mac),
            Item(symbol: "plus.circle", title: "Criar Bots à mão",
                 text: "Novo Bot com nome, função, cargo e cérebro, sem precisar conversar. Em Novo grupo, “+ Novo Bot” cria os Bots e a equipe de uma vez.", only: .mac),
            Item(symbol: "bolt", title: "Bots que não param no meio",
                 text: "Um Bot que anunciou o que ia fazer e parou continua sozinho. E pode se lembrar de você numa hora: “te cobro em 10 minutos”, “confiro às 15h”."),
            Item(symbol: "checklist", title: "O quadro acorda a equipe",
                 text: "Dar uma tarefa a um Bot no quadro acorda ele; quando algo fica pronto, o líder fica sabendo."),
            Item(symbol: "display", title: "Cada um na sua tela",
                 text: "A aba Computador de um Bot nunca mostra a tela de outro, e a tela de quem está trabalhando não é tirada no meio."),
            Item(symbol: "bell.badge", title: "Avisos no iPhone pelo Bark",
                 text: "Se o app do iPhone não mostra avisos, instale o Bark e cole a chave em Ajustes. Sem o texto da conversa, a não ser que você ligue a criptografia.", only: .mac),
            Item(symbol: "wrench.and.screwdriver", title: "E mais",
                 text: "Arquivos voltam a abrir no iPhone, widgets altos rolam, função longa não é cortada, modelo novo aparece na hora, logo do cérebro na lista, clique direito nos Bots da equipe e “Exportar com diagnóstico”."),
        ]),
        Release(version: "0.7.0", items: [
            Item(symbol: "person.2.wave.2", title: "Um de cada vez no grupo",
                 text: "Os Bots falam em ordem e um lê o que o outro disse. O grupo mostra quem está trabalhando e quem espera a vez, e para sozinho se os Bots ficarem se chamando sem fim."),
            Item(symbol: "checkmark.shield", title: "Sempre permitir, liberar pasta",
                 text: "O cartão de aprovação deixa permitir sempre para aquele Bot ou liberar a pasta inteira. Você desfaz em Ajustes."),
            Item(symbol: "list.bullet.rectangle", title: "Passo a passo de cada resposta",
                 text: "Debaixo da resposta, uma linha com o que o Bot fez (leu, buscou, rodou) e quanto tempo levou. Toque para ver a lista."),
            Item(symbol: "text.badge.plus", title: "Mandar quando terminar",
                 text: "Com o Bot trabalhando, Enter interrompe e envia, ou a mensagem entra numa fila que você vê e pode cancelar."),
            Item(symbol: "brain", title: "O que os Bots sabem de você",
                 text: "As memórias de todos os Bots num lugar, em Ajustes. O que o Bot principal sabe de você passa a valer para todos."),
            Item(symbol: "arrow.triangle.branch", title: "Modelo reserva",
                 text: "No Motor, escolha uma reserva: quando a cota acaba, o Bot avisa e continua com ela. A lista mostra o modelo de cada Bot."),
            Item(symbol: "hand.raised", title: "Esperando você",
                 text: "A mãozinha no topo da lista junta o que está pendente e o que você resolveu nas últimas 24 horas.", only: .mac),
            Item(symbol: "magnifyingglass", title: "⌘F na conversa e versões salvas",
                 text: "⌘F procura dentro da conversa aberta. E cada Bot guarda as versões do nome, da função e das habilidades: clique direito › Versões salvas…", only: .mac),
            Item(symbol: "square.stack.3d.up", title: "E mais",
                 text: "Regras do grupo, equipe já com cargos, o Bot principal muda vários Bots de uma vez com a sua aprovação, ordem da lista, importar vários .bots, biblioteca de habilidades, logins do Safari e do Firefox e erros que dizem o motivo."),
        ]),
        Release(version: "0.6.9", items: [
            Item(symbol: "person.3", title: "Falar com a equipe toda",
                 text: "Numa equipe, “pessoal”, “galera”, “time” ou “todos” na mensagem chamam todo mundo. Sem isso, vai para quem acabou de falar com você."),
            Item(symbol: "arrow.clockwise", title: "Sem “Conectando…” ao voltar",
                 text: "Voltar para o app reconecta em silêncio; o aviso só aparece se a conexão cair de verdade.", only: .phone),
        ]),
        Release(version: "0.6.8", items: [
            Item(symbol: "key", title: "Seus logins no computador dos Bots",
                 text: "Em Ajustes › Computador dos Bots › Logins do seu navegador: escolha os sites (Frame.io, Monday, Notion…) e os Bots entram com a sua conta, sem você logar tudo de novo. Só os sites escolhidos saem do seu Mac.", only: .mac),
        ]),
        Release(version: "0.6.7", items: [
            Item(symbol: "paperplane", title: "Copiar e abrir no Discord",
                 text: "Um rascunho para um canal do Discord (ou Slack, WhatsApp) vem com o botão que copia o texto e abre o canal certo: é só colar e dar Enter. Passe o link do canal ao Bot uma vez (clique direito no canal › Copiar link)."),
        ]),
        Release(version: "0.6.6", items: [
            Item(symbol: "person.2.badge.gearshape", title: "Ajustar equipes conversando",
                 text: "Peça ao seu Bot principal (ou ao líder) para trocar o líder, mudar cargos ou incluir e tirar Bots de uma equipe. E o líder aparece dentro e fora da equipe na lista."),
            Item(symbol: "arrowshape.turn.up.left", title: "Responder a quem falou",
                 text: "Numa equipe, a mensagem sem @ vai para quem acabou de falar com você (a caixa de texto mostra quem). Sem ninguém falando, vai para o líder."),
        ]),
        Release(version: "0.6.5", items: [
            Item(symbol: "list.bullet.indent", title: "Cada Bot dentro da sua equipe",
                 text: "As conversas dos Bots de uma equipe ficam dentro dela, sem repetir na lista. Se um deles tem novidade ou espera você, a equipe avisa; abrir a conversa de um membro abre a equipe."),
        ]),
        Release(version: "0.6.4", items: [
            Item(symbol: "flag", title: "Equipes na lista",
                 text: "A equipe fica junto das conversas. Toque para abrir o grupo; a setinha ao lado mostra os Bots dela e as conversas de cada um, com o líder primeiro (com uma bandeirinha). A estrela continua sendo só do seu Bot principal."),
            Item(symbol: "person.badge.minus", title: "Tirar, demitir e deletar",
                 text: "Peça ao líder para tirar alguém da equipe. Ao seu Bot principal: demitir tira o Bot da lista (nada é apagado, volta pelo +); deletar apaga de verdade Bots ou equipes, depois de você confirmar num cartão."),
        ]),
        Release(version: "0.6.3", items: [
            Item(symbol: "film.stack", title: "Frame.io",
                 text: "Conecte em Conectar apps › Frame.io e peça: “baixa os vídeos do projeto X” ou mande um link. Os originais baixam em segundo plano, com pastas e subpastas, e chegam no chat.", only: .mac),
            Item(symbol: "person.3.sequence", title: "Equipes com líder",
                 text: "Num grupo, ligue “Equipe com líder”: você fala com o líder, ele divide o trabalho e chama os outros pelo cargo. Cada equipe tem quadro de tarefas e base de conhecimento."),
            Item(symbol: "person.crop.circle.badge.plus", title: "Uma conta por Bot",
                 text: "Em Ajustes › Contas dos cérebros, adicione outra conta do Claude, do ChatGPT (Codex), do Antigravity ou do Grok. Cada Bot escolhe a sua em Cérebro › Conta.", only: .mac),
            Item(symbol: "person.crop.circle", title: "Uma conta por Bot",
                 text: "No perfil do Bot, em Conta, escolha qual das suas contas do cérebro ele usa. As contas se adicionam no Mac.", only: .phone),
            Item(symbol: "square.grid.2x2", title: "Apps por Bot",
                 text: "Em “O que pode acessar”, desligue um app só para aquele Bot. Os Bots novos usam todos."),
            Item(symbol: "slash.circle", title: "Atalhos no /",
                 text: "Digite / no começo da mensagem: /ensinar, /rotina, /parar e /login aparecem sempre, antes das habilidades."),
            Item(symbol: "doc.richtext", title: "PDFs no chat e versões de arquivos",
                 text: "Um PDF aparece com a primeira página. Quando o Bot revisa um arquivo, chega um cartão novo (“Versão 2”) e o anterior continua abrindo a versão dele."),
            Item(symbol: "megaphone", title: "Bots postam nos grupos",
                 text: "Um Bot pode deixar recado num grupo dele, e só acorda quem ele chamar por @nome."),
            Item(symbol: "sparkles", title: "Habilidades do próprio Bot",
                 text: "Bots novos criam habilidades sobre o que eles fazem, apagam as que não servem, e importam habilidades de arquivos SKILL.md."),
            Item(symbol: "at", title: "@menção no iPhone",
                 text: "Nos grupos, digite @ e escolha o Bot.", only: .phone),
            Item(symbol: "person.badge.clock", title: "Pedido de acesso com o app fechado",
                 text: "Quando alguém pede para usar o Bots, o Mac avisa mesmo com o app fechado; o aviso abre a lista.", only: .admin),
        ]),
        Release(version: "0.6.2", items: [
            Item(symbol: "rectangle.split.2x2", title: "Uma tela para cada Bot",
                 text: "No computador dos Bots, cada Bot que está trabalhando usa a própria tela: dois Bots não disputam mais o mesmo navegador. Os logins valem para todos."),
            Item(symbol: "hand.point.up.left", title: "Assumir a tela de um Bot só",
                 text: "Na aba Computador do perfil de um Bot você vê e assume a tela dele, sem parar os outros."),
            Item(symbol: "photo.badge.plus", title: "Arraste imagens para o chat",
                 text: "Do navegador, do Fotos ou da miniatura de um print, não só arquivos do Finder.", only: .mac),
        ]),
        Release(version: "0.6.1", items: [
            Item(symbol: "cpu", title: "Modelo por Bot",
                 text: "No perfil do Bot, abaixo do Motor: Opus num, Sonnet ou Haiku noutro, Gemini Flash rápido no Antigravity. Economize no que é simples."),
            Item(symbol: "person.3", title: "Grupos sem limite de 6",
                 text: "Em grupos grandes, mensagem sem @menção vai para o coordenador (o Bot principal), que chama os outros. E ninguém fica perguntando “posso começar?”."),
            Item(symbol: "hand.raised.fill", title: "Quem está esperando você",
                 text: "A conversa de um Bot com pergunta, aprovação ou pedido para assumir o computador aparece marcada, e o ícone do app mostra quantos."),
            Item(symbol: "slash.circle", title: "Habilidades no meio da frase",
                 text: "Digite / em qualquer ponto para chamar uma habilidade. No Mac, Tab completa @nomes e /habilidades."),
            Item(symbol: "arrow.clockwise", title: "Reiniciar o computador dos Bots",
                 text: "Se a tela ou o teclado travarem, reinicie pelo painel Computador (Mac) ou pelo menu da tela (iPhone)."),
        ]),
        Release(version: "0.6.0", items: [
            Item(symbol: "photo.on.rectangle.angled", title: "Cole imagens no chat",
                 text: "⌘V com um print (ou arquivos copiados no Finder) anexa à mensagem.", only: .mac),
            Item(symbol: "doc.on.clipboard", title: "Cole imagens no chat",
                 text: "Copiou uma imagem? No + do chat aparece “Colar imagem”.", only: .phone),
            Item(symbol: "person.badge.plus", title: "O Bot principal cria Bots",
                 text: "Peça ao seu Bot principal um Bot novo para uma tarefa: ele cria, com nome e função, e o novo se apresenta na conversa dele."),
            Item(symbol: "bell.badge", title: "Notificações sem botão travado",
                 text: "Se o Mac já tinha recusado, “Permitir” abre os Ajustes do Sistema no lugar certo.", only: .mac),
        ]),
        Release(version: "0.5.9", items: [
            Item(symbol: "puzzlepiece.extension", title: "Conecte apps pelo iPhone",
                 text: "Em Ajustes › Apps conectados, ou no cartão “App para conectar” no chat: entre na sua conta do app ou cole o token. O acesso vai direto para o seu Mac, onde os Bots trabalham.", only: .phone),
        ]),
        Release(version: "0.5.8", items: [
            Item(symbol: "doc.badge.arrow.up", title: "PDFs e arquivos do iCloud",
                 text: "Anexar um arquivo que ainda está só no iCloud Drive funciona: o iPhone baixa antes de mandar. E se algo der errado, ele avisa.", only: .phone),
            Item(symbol: "doc.viewfinder", title: "Arquivos dos Bots abrem no iPhone",
                 text: "“Toque para abrir” voltou a abrir os arquivos que os Bots entregam.", only: .phone),
            Item(symbol: "lock.doc", title: "Arquivos sem nome no servidor",
                 text: "Com a criptografia ligada, nem o nome dos arquivos fica no servidor, e os que já estavam lá foram cifrados também."),
        ]),
        Release(version: "0.5.7", items: [
            Item(symbol: "lock.shield", title: "Criptografia de ponta a ponta",
                 text: "Em Ajustes › Privacidade no Mac. Suas conversas, arquivos e memórias saem dos seus aparelhos já cifrados: nem o servidor nem quem cuida dele consegue ler."),
            Item(symbol: "qrcode.viewfinder", title: "Chave no iPhone por QR",
                 text: "Com a criptografia ligada, o iPhone pede a chave uma vez: escaneie o QR que o Mac mostra, ou digite o código de recuperação.", only: .phone),
            Item(symbol: "person.2.crop.square.stack", title: "Avatares de grupo mais nítidos",
                 text: "O recorte em volta do Bot da frente segue a forma dele."),
        ]),
        Release(version: "0.5.6", items: [
            Item(symbol: "bell.badge", title: "A mensagem fica na tela",
                 text: "Abrindo uma conversa pela notificação, a mensagem nova às vezes sumia depois de um segundo. Agora ela fica."),
            Item(symbol: "text.cursor", title: "Campo de texto inteiro",
                 text: "Com o perfil do Bot aberto ao lado, textos longos não ficam mais cortados no topo do campo.", only: .mac),
            Item(symbol: "arrow.down.to.line", title: "Abre na última mensagem",
                 text: "Conversas longas abrem mostrando a mensagem mais nova, sem precisar rolar."),
        ]),
        Release(version: "0.5.5", items: [
            Item(symbol: "stop.circle", title: "Parar um Bot",
                 text: "Ao lado de \"Pensando\" e no lugar do botão de enviar: um toque e o Bot para o que está fazendo."),
            Item(symbol: "phone.bubble", title: "Na ligação, ele te escuta",
                 text: "Se o Bot estiver esperando você assumir o computador e você falar, ele para de esperar e responde. E diz onde tocar para assumir."),
            Item(symbol: "arrow.trianglehead.2.clockwise", title: "Fila que não trava",
                 text: "Corrigimos um caso em que um Bot ficava preso e as mensagens seguintes não andavam."),
            Item(symbol: "text.alignleft", title: "Lista de conversas mais limpa",
                 text: "Cada conversa mostra só a primeira linha da última mensagem."),
            Item(symbol: "arrow.down.circle", title: "Atualizações mais leves",
                 text: "\"Procurar atualizações\" sempre responde, mostra quanto já baixou, e o download tem metade do tamanho.", only: .mac),
            Item(symbol: "person.badge.shield.checkmark", title: "Acesso por aprovação",
                 text: "Contas novas esperam você aprovar. Os pedidos aparecem em Ajustes.", only: .admin),
        ]),
    ]

    static let seenKey = "whatsNewSeen"
    static var current: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }

    /// What to show on this launch (empty: nothing). Someone new is marked as up to date.
    static func pending() -> [Release] {
        let defaults = UserDefaults.standard
        #if DEBUG
        if defaults.bool(forKey: "previewWhatsNew") { return Array(releases.prefix(1)) }
        #endif
        let seen = defaults.string(forKey: seenKey)
        guard OnboardingTour.done else { markSeen(); return [] }
        if seen == current { return [] }
        // A version with nothing to tell (only fixes, or something left out on purpose) shows no window.
        let newer = releases.filter { r in
            !r.items.isEmpty && r.version.compare(current, options: .numeric) != .orderedDescending
                && (seen.map { r.version.compare($0, options: .numeric) == .orderedDescending } ?? (r.version == current))
        }
        if newer.isEmpty { markSeen() }
        return newer
    }

    static func markSeen() { UserDefaults.standard.set(current, forKey: seenKey) }
}

extension WhatsNew {
    /// Whether this device shows an item (the other device's ones, and the admin's, are left out).
    static func shows(_ item: Item, isAdmin: Bool) -> Bool {
        switch item.only {
        case nil: true
        case .admin: isAdmin
        #if os(macOS)
        case .mac: true
        case .phone: false
        #else
        case .mac: false
        case .phone: true
        #endif
        }
    }
}

/// Every version, newest first: what it brought and what it fixed, more than the Novidades sheet
/// (Pessoa1, 20/10). The newest one open; the others open with a click.
struct ReleaseHistory: View {
    var isAdmin = false
    @State private var open: Set<String> = [WhatsNew.releases.first?.version ?? ""]

    var body: some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            // A version with nothing for this device (only the other's news) is left out.
            ForEach(WhatsNew.releases.filter { r in !r.fixes.isEmpty || r.items.contains { WhatsNew.shows($0, isAdmin: isAdmin) } }, id: \.version) { r in card(r) }
        }
    }

    @ViewBuilder private func card(_ r: WhatsNew.Release) -> some View {
        let items = r.items.filter { WhatsNew.shows($0, isAdmin: isAdmin) }
        let isOpen = open.contains(r.version)
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.easeOut(duration: Motion.fast)) { if isOpen { open.remove(r.version) } else { open.insert(r.version) } }
            } label: {
                HStack(spacing: Space.sm) {
                    Text("Versão \(r.version)").textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                    if r.version == WhatsNew.current {
                        Text("Esta versão").textStyle(.caption).foregroundStyle(Color.accent)
                            .padding(.horizontal, 6).padding(.vertical, 2).background(Capsule().fill(Color.accent.opacity(0.15)))
                    }
                    Spacer(minLength: Space.sm)
                    Text(Self.count(items.count, r.fixes.count)).textStyle(.caption).foregroundStyle(Color.textSubtle)
                    Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.textSubtle)
                        .rotationEffect(.degrees(isOpen ? 90 : 0))
                }
                .padding(.horizontal, Space.md).padding(.vertical, Space.sm)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Versão \(r.version), \(Self.count(items.count, r.fixes.count))")
            .accessibilityHint(isOpen ? "Fecha" : "Mostra as novidades e correções")
            if isOpen {
                VStack(alignment: .leading, spacing: Space.md) {
                    if !items.isEmpty {
                        section("Novidades")
                        ForEach(items) { item in
                            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                                Image(systemName: item.symbol).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.textMuted).frame(width: 20)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.title).textStyle(.small).fontWeight(.medium).foregroundStyle(Color.text)
                                    Text(item.text).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                    }
                    if !r.fixes.isEmpty {
                        section("Correções")
                        ForEach(r.fixes, id: \.self) { fix in
                            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                                Image(systemName: "wrench.adjustable").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.textMuted).frame(width: 20)
                                Text(fix).textStyle(.caption).foregroundStyle(Color.textSubtle).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                }
                .textSelection(.enabled)
                .padding(.horizontal, Space.md).padding(.bottom, Space.md).padding(.top, Space.xxs)
                .transition(.opacity)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).fill(Color.surface))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous).stroke(Color.border.opacity(0.6), lineWidth: 1))
    }

    private func section(_ title: String) -> some View {
        Text(title).textStyle(.caption).fontWeight(.semibold).foregroundStyle(Color.textMuted)
    }

    static func count(_ news: Int, _ fixes: Int) -> String {
        [news > 0 ? "\(news) \(news == 1 ? "novidade" : "novidades")" : nil,
         fixes > 0 ? "\(fixes) \(fixes == 1 ? "correção" : "correções")" : nil].compactMap { $0 }.joined(separator: " · ")
    }
}

struct WhatsNewView: View {
    let releases: [WhatsNew.Release]
    var isAdmin = false
    /// Your Bots' faces and a line about them, for a milestone's party (CelebrationHeader).
    var cast: [String] = WhatsNewView.cast
    var tally: String? = nil
    let onClose: () -> Void

    /// A new major version (1.0…) among what's shown: the party instead of the plain header.
    private var milestone: String? { releases.map(\.version).first(where: WhatsNew.isMilestone) }

    private var items: [WhatsNew.Item] { releases.flatMap(\.items).filter { WhatsNew.shows($0, isAdmin: isAdmin) } }

    var body: some View {
        VStack(spacing: 0) {
            if let milestone {
                CelebrationHeader(version: milestone, cast: cast, tally: tally)
                    .padding(.horizontal, Space.xl)
                    .padding(.top, Space.xl).padding(.bottom, Space.lg)
                    .zIndex(1)
            } else {
            VStack(alignment: align, spacing: Space.xs) {
                // The cast from the welcome screen, gathered for the news.
                HStack(spacing: -10) {
                    ForEach(Array(Self.cast.enumerated()), id: \.offset) { i, seed in
                        Mascot(seed: seed, size: i == 2 ? 64 : 46, blinks: i == 2)
                            .zIndex(i == 2 ? 1 : 0)
                            .offset(y: i == 2 ? 0 : 8)
                    }
                }
                .padding(.bottom, Space.md)
                .accessibilityHidden(true)
                Text("Novidades").scaledFont(size: 30, weight: .bold).tracking(-0.4).foregroundStyle(Color.text)
                Text(releases.count > 1 ? "Desde a versão que você usava até a \(WhatsNew.current)" : "Versão \(releases.first?.version ?? WhatsNew.current)")
                    .textStyle(.small).foregroundStyle(Color.textMuted)
            }
            .frame(maxWidth: 480, alignment: Alignment(horizontal: align, vertical: .center))
            .padding(.horizontal, Space.xl)
            .padding(.top, Space.xxl).padding(.bottom, Space.lg)
            }

            // Only scrolls when it doesn't fit (a small window, several versions at once).
            ViewThatFits(in: .vertical) {
                list
                ScrollView { list }
            }

            Button(action: close) { Text(milestone == nil ? "Entendi" : "Vamos lá").frame(maxWidth: buttonWidth) }
                .buttonStyle(BotButtonStyle(.primary, size: .lg))
                .keyboardShortcut(.defaultAction)
                .padding(.horizontal, Space.xl).padding(.vertical, Space.lg)
                .frame(maxWidth: 520)
        }
        #if os(iOS)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        #else
        .frame(maxWidth: .infinity)
        #endif
        .background(Color.bg)
    }

    #if os(iOS)
    private let align = HorizontalAlignment.leading
    private let buttonWidth: CGFloat = .infinity
    #else
    private let align = HorizontalAlignment.center
    private let buttonWidth: CGFloat = 240
    #endif

    static let cast = ["m:5:5", "m:3:4", "m:0:3", "m:1:1", "m:9:2"]
    /// Each item's tile takes a colour of the cast, in turn.
    private static let hues = [3, 5, 4, 2, 1, 9, 6]

    private var list: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                if i > 0 { Rectangle().fill(Color.border).frame(height: 1).padding(.leading, 34 + Space.md + Space.md) }
                HStack(alignment: .top, spacing: Space.md) {
                    Image(systemName: item.symbol)
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 34, height: 34)
                        .background(RoundedRectangle(cornerRadius: Radius.md, style: .continuous).fill(BotHue.all[Self.hues[i % Self.hues.count]].gradient))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title).textStyle(.body).fontWeight(.semibold).foregroundStyle(Color.text)
                        Text(item.text).textStyle(.small).foregroundStyle(Color.textMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .padding(Space.md)
                .accessibilityElement(children: .combine)
            }
        }
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(Color.surface))
        .padding(.horizontal, Space.lg)
        .frame(maxWidth: 500)
        .frame(maxWidth: .infinity)
    }

    private func close() { WhatsNew.markSeen(); onClose() }
}
