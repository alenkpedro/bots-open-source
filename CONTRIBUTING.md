# Contribuir com os Bots

Obrigado pelo interesse. Algumas regras para a contribuição chegar sem atrito.

## Licença das contribuições

Os Bots são distribuídos sob a [GNU Affero General Public License, versão 3](LICENSE) (só a versão 3). Ao abrir
um pull request, você concorda que a sua contribuição é distribuída sob essa mesma licença e declara que tem o
direito de fazer isso (o código é seu ou veio de uma fonte compatível com a AGPL, com o aviso dela).

Para deixar isso registrado, assine cada commit com `git commit -s`, que acrescenta a linha
`Signed-off-by: Seu Nome <seu@email>`. Essa linha quer dizer que você concorda com o
[Developer Certificate of Origin 1.1](https://developercertificate.org/).

Código copiado ou adaptado de outro projeto precisa de licença compatível com a AGPL-3.0 (MIT, BSD, Apache-2.0,
LGPL, GPL-3.0 e outras) e de uma linha em [AVISOS-DE-TERCEIROS.md](AVISOS-DE-TERCEIROS.md) com o projeto, a
licença e o aviso de copyright. Arquivo novo leva no topo o mesmo aviso curto dos outros:

```
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
```

## Antes de abrir o pull request

- Rode `cd botd && npm run check && npm test` e conte o resultado real, inclusive falhas.
- Se mexeu em Swift, rode os testes do BotKitUI (`cd BotKitUI && swift test`) e compile Mac e iPhone.
- Se mexeu no Windows, rode `cd BotWin && npm run check && npm test`.
- Os testes do botd não podem depender de rede, de chaves de verdade nem do computador dos Bots.
- Mudança que mexe no banco vem com uma migração nova em `supabase/migrations/` (nunca edite uma que já existe)
  e, quando der, um teste.
- O que muda no Mac vai também para o Windows, quando a tela existe nos dois.

## Estilo

- Siga o estilo do código ao redor: comentários curtos explicando o porquê.
- Os textos do app são em português do Brasil; o inglês do Windows fica em `BotWin/src/renderer/lib/i18n-en.json`
  e o do Mac e iPhone em `BotMac/Resources/Localizable.xcstrings`.
- Os textos precisam ser honestos sobre para onde vão os dados. Nunca escreva que nada sai do computador
  quando o que o Bot lê vai para um modelo ou para o servidor.

## Segredos e dados pessoais

Nunca ponha no git chaves, tokens, senhas, `.env.local` ou `BotiOS/Resources/supabase.json`. Nem dados de
pessoas: em comentários, testes e dados de exemplo use nomes, e-mails e telefones inventados
(`voce@exemplo.com`), nunca os de quem testou ou pediu a mudança. Segredos não passam
pelo iPhone nem pelo banco em texto aberto: as trocas de token com client secret acontecem no botd.

## Falhas de segurança

Não abra issue pública para falha de segurança. Use o
[aviso privado de vulnerabilidade](../../security/advisories/new) do GitHub neste repositório.
