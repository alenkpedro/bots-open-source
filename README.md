# Bots

**[Baixar a prévia 1.4.9](https://github.com/alenkpedro/bots-open-source/releases/tag/v1.4.9)** · [Instalação e recuperação de conta](INSTALAR.md)

Assistentes pessoais com conversas, arquivos e rotinas. O servidor pode rodar no Mac ou em uma VPS própria. Os provedores de IA e os aplicativos conectados recebem os dados necessários para executar as solicitações.

Consulte o [guia de instalação, acesso pelo iPhone e backup](deploy/independente/README.md).

## Compilar no Mac

Use Xcode, XcodeGen e Node.js 24 ou posterior. O script de empacotamento usa o Node oficial em `/usr/local/bin/node`. Para usar outro executável compatível, defina `BOTS_NODE`.

```sh
npm --prefix botd ci
bash scripts/ios-config.sh
xcodegen generate --spec BotMac/project.yml
open BotMac/BotMac.xcodeproj
```

Selecione o esquema BotMac ou BotiOS. Para instalar no iPhone, configure a assinatura e os grupos de aplicativos da sua equipe no Xcode.

A edição independente inclui o servidor, os clientes Apple e o cliente Windows experimental. Os endereços de serviços oficiais foram substituídos por exemplos. Se já tem conta, confira as [opções para preservar o histórico](INSTALAR.md#quem-já-usava-o-bots) antes de instalar.

## Licença

[AGPL-3.0-only](LICENSE). Consulte os [avisos de terceiros](AVISOS-DE-TERCEIROS.md).

## Windows experimental

Dentro de `BotWin`, use Node.js 24 ou posterior e rode `npm ci`, `npm test` e `npm run dist:win`. O instalador inclui o servidor. Para conectar o iPhone, siga o guia de acesso remoto com o Caddy e o Tailscale. Encaminhe o tráfego ao Caddy na porta 54323 e mantenha a porta 54322 acessível apenas no computador. No primeiro uso, escolha **Começar neste PC**. Os dados ficam em `%LOCALAPPDATA%\BotClone\independente`. Novas mensagens pessoais ficam legíveis no disco. Mantenha o acesso ao perfil do Windows restrito.

Se já usava o Bots, preserve o banco anterior e confira o guia de recuperação. Reinicie o PC para encerrar o agente antigo. O instalador atualizado abre uma cópia separada do banco local e mantém o original. Se faltar a chave do histórico ou algum anexo, preserve a pasta anterior e conclua a recuperação antes de tentar novamente. O acesso do iPhone exige um endereço HTTPS para o serviço local na porta 54322 e um código de uso único.
