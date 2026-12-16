# Onde seus Bots vão rodar?

A escolha de hospedagem vem antes da escolha da IA. Cada instalação independente tem um proprietário. Mac e iPhone podem acessar a mesma instalação. Quem tem acesso ao servidor ou recebe um código de pareamento válido pode acessar as conversas e executar tarefas. Compartilhe o código apenas com seus próprios aparelhos.

## Neste Mac

1. No app novo, selecione **Neste Mac** e clique em **Continuar**. O Mac inicia um serviço separado chamado `com.pedroalencar.botclone.botd.independente`. Mantenha o aplicativo na mesma pasta depois de instalar.
2. Escolha a IA na configuração do Mac. Claude Code, Codex e provedores por API continuam disponíveis. Os provedores online recebem as solicitações que você envia a eles e precisam de internet. Para processar as conversas na própria máquina, escolha um modelo de um servidor local, como o Ollama.
3. O banco, os anexos e as chaves ficam em `~/Library/Application Support/BotClone/independente`. A porta 54322 atende apenas no próprio Mac. Para usar o Mac sozinho, você já terminou. O serviço roda enquanto a sessão do macOS estiver ativa e a máquina estiver acordada.

Para desenvolver com o código-fonte, use Node.js 24 ou mais recente. Dentro de `botd`, rode `npm ci` e `npm run standalone`. O app reconhece o serviço na porta padrão. O comando independente ignora o arquivo de produção `.env.local`.

## Em uma VPS

A VPS roda o agente, as rotinas e o banco enquanto seu Mac está desligado. Os Bots trabalham com os arquivos e programas disponíveis na VPS. O instalador não provisiona a máquina nem solicita credenciais de administrador pelo app.

1. Prepare um usuário Linux dedicado, sem privilégios administrativos, com Node.js 24 ou posterior, npm e systemd de usuário. Faça login como esse usuário. Para o serviço sobreviver à saída do SSH e iniciar no boot, o administrador pode habilitar `loginctl enable-linger NOME_DO_USUARIO`.
2. Extraia o pacote em uma pasta nova dentro da sua pasta pessoal. Na raiz extraída, execute os comandos abaixo. O instalador recusa um serviço já configurado.

```sh
bash deploy/independente/install.sh
systemctl --user status bots-independente
journalctl --user -u bots-independente -n 40
```

3. Configure o provedor de IA no mesmo usuário do serviço. Para uma API, use um arquivo privado de ambiente, fora da pasta de instalação, com permissão 600. Em `systemctl --user edit bots-independente`, adicione o trecho abaixo e reinicie com `systemctl --user restart bots-independente`. Para Claude Code, faça login como o usuário do serviço. Para Codex, use `CODEX_HOME="$HOME/.local/share/BotClone/independente/codex" codex login`. O executável da IA precisa estar no PATH do serviço.

```ini
[Service]
EnvironmentFile=%h/.config/bots/provedores.env
```

4. Configure HTTPS conforme a seção seguinte. Em `botd`, execute `BOTD_DATA_DIR="$HOME/.local/share/BotClone" npm run pair`. Abra o app, escolha **Em uma VPS** e informe o endereço HTTPS e o código. Gere outro código para cada aparelho. Cada código vale uma vez por dez minutos.

## HTTPS para acesso por outro aparelho

Use o [exemplo do Caddy](Caddyfile) no mesmo host do servidor. Substitua `bots.exemplo.com` pelo domínio que aponta para a máquina e incorpore esse bloco à configuração existente. Valide com `caddy validate --config /caminho/Caddyfile` antes de recarregar o Caddy. Use um certificado confiável no aparelho. O proxy deve aceitar WebSockets, limitar o tamanho dos pedidos, sobrescrever o cabeçalho X-Bots-Bridge e bloquear todas as rotas fora da lista. Mantenha a porta 54322 fechada para a rede. Prefira restringir o acesso à sua VPN ou rede privada.

Para conectar o iPhone ao Mac sem VPS, use o mesmo proxy no Mac, em uma rede privada, com um nome que o iPhone consiga resolver e um certificado confiável. No Mac, abra **Ajustes → Conta → Parear o iPhone**. No iPhone, escolha **No meu Mac** e digite o endereço HTTPS e o código. O Mac precisa estar acessível. Não há ponte de terceiros nem descoberta automática pela rede.

## Acesso opcional pelo Tailscale

Instale o Tailscale no Mac e no iPhone e conecte os dois à rede Tailscale do usuário. No Mac, use o bloco do Caddyfile acima trocando o domínio da primeira linha por `http://127.0.0.1:54323`. Inicie o Caddy com essa configuração. Ele encaminha apenas as rotas do app ao servidor local.

Com a porta HTTPS 8443 livre na configuração do Tailscale Serve, rode `tailscale serve --bg --https=8443 http://127.0.0.1:54323`. Siga a orientação do Tailscale se ele solicitar a ativação de HTTPS na rede. No iPhone, escolha **No meu Mac**, informe a URL HTTPS exibida pelo Serve (incluindo a porta) e use o código gerado no Mac. O Mac deve estar ligado e conectado. Esse caminho usa a rede do usuário e dispensa a ponte do projeto.

## Dados existentes e backup

Abra a atualização no Mac original com a sessão anterior. Se a sessão expirou e o banco já está neste Mac, escolha **Neste Mac**. Se o histórico estiver apenas no servidor antigo, faça a transferência no aplicativo de transição antes de usar esta edição. Aguarde o download e a migração. No iPhone, abra **Ajustes → Conta → Seu Mac → Conectar ao Mac com código** e use um código novo.

O app migra o agente instalado pelo Bots para uma pasta independente vazia. O banco anterior e os anexos ficam em `~/Library/Application Support/BotClone/bolso`. O arquivo do serviço antigo fica em `agente-anterior.plist` na pasta BotClone. O espaço de trabalho continua em `~/BotComputer`. Confira as conversas, os anexos e as rotinas no Mac original. Uma VPS nova começa vazia.

As novas conversas pessoais do app local ficam legíveis no disco para quem tiver acesso aos arquivos do usuário. O Bots usa a chave salva no Mac, nas cópias locais ou no iCloud para ler o histórico protegido. Mantenha a chave junto com o banco e os anexos. Se faltar a chave, abra a conta anterior e recupere o acesso com um aparelho que ainda abre as conversas. Grupos protegidos e backups continuam cifrados.

Na VPS, os dados ficam em `~/.local/share/BotClone/independente`. Antes de atualizar, pare o serviço com `systemctl --user stop bots-independente`, copie a pasta de dados inteira para um backup protegido, atualize o código e as dependências na pasta de instalação e use `systemctl --user start bots-independente`. Preserve o banco, os anexos, a identidade, as sessões e a chave `e2e.key` juntos. O servidor precisa da chave para trabalhar nas conversas. Quem administra o servidor também pode ler esses dados. Guarde o backup criptografado.

O modo independente usa PGlite e as bibliotecas de cliente compatíveis com Supabase. Dispensa conta, projeto, chave de serviço e instalação de um servidor Supabase. Recursos da central antiga, como entrega de push pela central, ponte remota, backups automáticos no iCloud e webhooks hospedados, ficam fora desse modo.
