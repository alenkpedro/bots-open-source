# Instalar o Bots 1.4.9 · prévia

[Baixar os arquivos da prévia](https://github.com/alenkpedro/bots-open-source/releases/tag/v1.4.9). Esta versão é para testes. Se você já usa o Bots, preserve seu aplicativo, seu banco e suas chaves. Teste em outro perfil do sistema. Não instale por cima da única cópia do seu histórico.

## Mac

Requer macOS 15 ou mais recente. Baixe **Bots-Mac-1.4.9.zip**, descompacte e coloque o Bots em Aplicativos. O pacote inclui Intel e Apple Silicon. A assinatura é local, sem notarização da Apple. O macOS pode bloquear a abertura. Se isso acontecer, confira a origem, o SHA-256 e a opção de compilar o código no [README](README.md). Não desative as proteções do sistema.

Para uma instalação nova, abra o Bots e escolha **Neste Mac**. Se já administra um servidor próprio, escolha **Em uma VPS** e informe o endereço HTTPS e o código de pareamento.

## Windows

Em **Configurações → Sistema → Sobre**, confira o tipo de sistema. Escolha **Bots-1.4.9-Setup-x64.exe** para Intel ou AMD de 64 bits e **Bots-1.4.9-Setup-arm64.exe** para ARM64. Execute o instalador e escolha **Começar neste PC** somente para uma instalação nova. Os instaladores são experimentais e não têm assinatura Authenticode. Se o Windows bloquear o arquivo, preserve as proteções do sistema. A instalação em PCs físicos ainda está em validação.

## iPhone

O iPhone precisa de um Mac, PC ou servidor em execução. Requer iOS 18 ou mais recente. O IPA de teste precisa ser assinado novamente com os identificadores e grupos de aplicativos compatíveis, inclusive as extensões. Não é uma instalação direta pela App Store. Outra opção é [compilar no Xcode](README.md#compilar-no-mac) com sua equipe de desenvolvimento.

Configure o [acesso por HTTPS e, se quiser, pelo Tailscale](deploy/independente/README.md). No Mac, abra **Ajustes → Conta → Parear o iPhone**. No iPhone, selecione o computador ou a VPS e informe o endereço HTTPS e o código de uso único. Não compartilhe esse código. O pareamento em aparelhos físicos ainda está em validação.

## Quem já usava o Bots

Se o histórico está acessível, priorize a cópia mais recente. Se você depende do servidor antigo, procure o responsável pela distribuição pelo canal privado que já usava. Não envie e-mail pessoal, chaves, códigos, prints de conversas ou arquivos em issues públicas.

A recuperação assistida cobre dados pessoais disponíveis até 28 de outubro de 2026. Conversas compartilhadas e arquivos existentes apenas no computador ficam de fora. O processo não mescla bancos e não recupera alterações posteriores exclusivas do servidor desativado.

1. Combine a recuperação por um canal privado. Use um perfil limpo. Coloque o app em Aplicativos no Mac ou instale no Windows e saia da tela inicial sem criar o banco. Feche o Bots.
2. Extraia **Recuperar.zip** em uma pasta privada. Abra **Recuperar.command** no Mac ou **Recuperar.cmd** no Windows. Se houver bloqueio, use o procedimento pelo código-fonte abaixo.
3. Envie somente **pedido-publico.pem** ao responsável pelo canal combinado. A chave privada permanece no computador. A entrega exige confirmação pelo endereço cadastrado.
4. Coloque o arquivo individual **conta.botsrec** na pasta do assistente. Abra o assistente novamente e informe o SHA-256 confirmado pelo responsável. O histórico criptografado ainda precisa da chave antiga no computador ou no iCloud. Se ela faltar, preserve o pacote e recorra ao aparelho que ainda abre as conversas.
5. Após o sucesso, abra o Bots e confira conversas, Bots e anexos. Revise as rotinas antes de reativá-las. Preserve as cópias anteriores.

Com Node.js 24.5 ou mais recente, também é possível executar `node Assistente.mjs` dentro da pasta extraída. Pelo código-fonte, rode `npm ci` dentro de `botd`, depois `node scripts/recuperar.ts pedido` e, após receber o arquivo, `node scripts/recuperar.ts importar conta.botsrec SHA256`, substituindo SHA256 pelo valor confirmado.

## Privacidade e custos

O modo local dispensa a central do projeto. As novas conversas pessoais ficam legíveis para quem tiver acesso aos arquivos do perfil. Proteja o computador e seus backups. Modelos online, serviços conectados e VPS podem cobrar pelo uso e receber os dados que você envia. Para processamento local, configure um modelo local.

## Conferência e relatos

Compare o SHA-256 do download com **SHA256SUMS** na prévia. Use `shasum -a 256 nome-do-arquivo` no Mac ou `Get-FileHash nome-do-arquivo -Algorithm SHA256` no PowerShell. Ao [relatar um problema](https://github.com/alenkpedro/bots-open-source/issues), inclua versão, plataforma e passos para reproduzir com dados fictícios.
