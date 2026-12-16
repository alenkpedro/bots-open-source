# E-mails de entrada

O app entra com `signInWithOTP`, então o Supabase manda um de dois e-mails:

| Arquivo | Template no painel | Assunto |
|---|---|---|
| `confirmation.html` | Confirm signup (primeira vez) | `Boas-vindas ao Bots` |
| `magic_link.html` | Magic Link (quem já tem conta) | `Seu código para entrar no Bots` |

Os dois mostram o código (8 dígitos) (`{{ .Token }}`) e o botão para `updates.example.invalid/entrar` com o
`{{ .TokenHash }}`: a função do site (`site/functions/entrar.js`) repassa para o `/auth/v1/verify` do servidor.
Antes o botão era o `{{ .ConfirmationURL }}`, direto no servidor; com o endereço da InstaBox o e-mail caía no
spam (29/10). O app lê os dois formatos colados (`EmailLink`, `login-link.ts`).

No Supabase próprio, `scripts/supabase-proprio/configurar.mts` serve estes arquivos ao serviço de login e põe
os assuntos (`servidor/docker-compose.bots.yml`); não há painel para colar.
