# Apps conectados: ler os Bots de outro app

Um app no mesmo Mac do Bots lê os Bots, as memórias e os trabalhos **ao vivo**, sem precisar de nenhuma janela do Bots aberta. É só leitura: nada aqui manda mensagem, inicia, para ou muda alguma coisa.

## 1. Pegar uma chave

No Bots do Mac: **Conectar apps › Apps conectados › Nova chave**. Dê um nome ao app e copie a chave (`bk_…`). Ela aparece uma vez só. Se perder, revogue e crie outra.

## 2. Achar o endereço

O botd escuta em `http://127.0.0.1:4518/v1`. Se essa porta estiver ocupada, ele usa outra e escreve onde está em:

```
~/Library/Application Support/BotClone/app-api.json   →  {"url": "http://127.0.0.1:4518/v1", "port": 4518, …}
```

Só este computador alcança o endereço. Com o Bots na nuvem ligado, o botd do Mac fica em espera e o endereço não responde.

## 3. Ler

Todo pedido leva `Authorization: Bearer bk_…`.

| Pedido | O que volta |
| --- | --- |
| `GET /v1/bots` | `{ bots: [{ id, name, label, paused, working, current_run_id }] }` |
| `GET /v1/bots/:id/memories` | `{ memories: [{ id, bot_id, kind, text, created_at, updated_at }] }` (`kind`: preference, fact, summary) |
| `GET /v1/runs?bot=:id&limit=20` | `{ runs: [{ id, bot_id, status, from_routine, engine, created_at, started_at, finished_at, cost_usd, error, steps: [{ text, status }] }] }`, mais novos primeiro, até 50 |
| `GET /v1/events` | Fluxo ao vivo (Server-Sent Events) |

`status` de um trabalho: `queued`, `running`, `waiting_user`, `done`, `error`, `cancelled`.

### Ao vivo

`/v1/events` manda um evento a cada mudança:

- `hello`: conectou.
- `bot`: um Bot mudou (com os mesmos campos de `/v1/bots`). `bot_removed` traz só `{ id }`.
- `memory`: memória nova ou editada. `memory_removed` traz só `{ id }`.
- `run`: trabalho novo, mudou de estado ou de etapa (com os mesmos campos de `/v1/runs`).
- `revoked`: a chave foi revogada; o fluxo termina.

Uma linha `: beat` chega a cada 25 s para manter a conexão. Se cair, conecte de novo e leia `/v1/runs` para pegar o que passou.

```js
const res = await fetch("http://127.0.0.1:4518/v1/events", { headers: { authorization: `Bearer ${KEY}` } });
for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) console.log(chunk);
```

## O que fica de fora

- Grupos com colegas: o trabalho e as memórias que vieram deles.
- O texto das conversas.
- Chaves e tokens salvos: se aparecerem num erro ou numa etapa, vêm trocados por `«nome»`.
- Bots escondidos.

## Respostas de erro

- `401`: sem chave, chave errada ou revogada.
- `403`: o pedido não veio por `127.0.0.1` ou `localhost`.
- `405`: qualquer método que não seja `GET`.
- `404`: rota ou Bot que não existe.

Navegadores não leem as respostas, porque o endereço não manda cabeçalhos CORS. Use o app (Node, Swift, Python, Electron no processo principal), não uma página web.
