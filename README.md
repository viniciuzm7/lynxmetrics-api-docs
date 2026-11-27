# API de resultados de Bac Bo, Football Studio, Baccarat e roletas ao vivo

Documentação, especificação OpenAPI e exemplos que rodam da **LynxMetrics**: resultado de cada rodada das mesas
ao vivo, em tempo real por SSE, com histórico e estatísticas, em JSON.

Site e cadastro: **<https://lynxmetrics.com>** · Documentação: <https://lynxmetrics.com/docs> ·
Status e disponibilidade medida: <https://lynxmetrics.com/status>

[English version](README.en.md)

## Mesas

| Mesa | `slug` da API | Provedor |
|---|---|---|
| Bac Bo | `bacbo-live` | Evolution |
| Football Studio | `football-studio` | Evolution |
| Baccarat 1 | `baccarat-1` | Pragmatic |
| Roleta Brasileira | `roleta-brasileira` | Evolution |
| Roleta ao Vivo | `roleta-ao-vivo` | Evolution |

O catálogo no ar, com os planos e os limites de cada um, sai em `GET /v1/apis`.

## Por que existe

Quem precisa do resultado de uma mesa ao vivo normalmente escreve um raspador de página: Playwright ou Selenium
abrindo um site de histórico, que quebra quando o site muda o HTML, quando o WAF aparece ou quando a página fica
lenta. A LynxMetrics entrega a mesma informação por HTTP, com contrato, e com a rodada chegando no momento em que
fecha, sem você ficar pedindo de novo.

Cada mesa é lida por **leitores independentes, em servidores diferentes**: vale o que chegar primeiro, e o outro
confere. É isso que faz a rodada não se perder quando uma máquina cai. A disponibilidade é **medida e publicada**,
não prometida: <https://lynxmetrics.com/status>.

## As quatro rotas

Todas pedem o cabeçalho `x-api-key`, e cada chave abre uma mesa.

| Rota | O que faz |
|---|---|
| `GET /v1/{mesa}/latest` | a última rodada. Com `?wait=20` a resposta espera a próxima e chega no instante em que ela fecha |
| `GET /v1/{mesa}/stream` | SSE: a conexão fica aberta e cada rodada chega sozinha, sem pedido nenhum |
| `GET /v1/{mesa}/results` | histórico paginado, até 1000 por página, com `after` para sincronizar sem repetir nem pular |
| `GET /v1/{mesa}/stats` | contagem, porcentagem, sequência atual e maior sequência sobre as últimas rodadas |

Referência completa de cada campo: <https://lynxmetrics.com/docs>.

## Começando

```bash
curl -H "x-api-key: SUA_CHAVE" https://api.lynxmetrics.com/v1/bacbo-live/latest
```

```json
{
  "data": {
    "id": "v1794669483249",
    "game": "bacbo-live",
    "tableId": "BacBo00000000001",
    "startedAt": "2026-11-14T15:17:48.079Z",
    "settledAt": "2026-11-14T15:18:12.409Z",
    "outcome": "tie",
    "data": {
      "player": { "dice": [4, 1], "score": 5 },
      "banker": { "dice": [1, 4], "score": 5 },
      "multiplier": 6
    }
  }
}
```

## Tempo real: SSE, não polling

O `/stream` é o caminho mais rápido, porque tira o intervalo entre os seus pedidos. É HTTP comum, então passa por
proxy e CDN e funciona em qualquer cliente que mande um cabeçalho e leia continuamente.

```js
const res = await fetch("https://api.lynxmetrics.com/v1/bacbo-live/stream", {
  headers: { "x-api-key": process.env.LYNX_API_KEY },
});
```

Eventos: `ready`, `round`, `phase`, `correction`, `gap`, `closed`, e uma linha de comentário a cada 20 segundos
para a conexão não ser cortada por inatividade.

Dois detalhes que poupam dor de cabeça:

- **Reconexão não perde rodada.** Mande o `last-event-id` da última que você recebeu e o `ready` volta com
  `missed`, as rodadas que fecharam enquanto você esteve fora, da mais velha para a mais nova. Cobre até 50; acima
  disso você fecha o buraco com `/results?after=`.
- **Correção existe e é avisada.** Em Bac Bo, a mesa às vezes sacode de novo um dos copos depois de os dados já
  terem parado. Com `?corrections=1` você recebe o evento `correction` com a rodada como ela ficou e com o que
  havia sido entregue antes. Sem pedir, `/latest`, `/results` e `/stats` já passam a devolver a versão corrigida.

Exemplo inteiro, com reconexão: [`examples/node/stream.mjs`](examples/node/stream.mjs).

## Exemplos que rodam

| Linguagem | Última rodada | Tempo real |
|---|---|---|
| Node (sem dependência) | [`examples/node/latest.mjs`](examples/node/latest.mjs) | [`examples/node/stream.mjs`](examples/node/stream.mjs) |
| Python (só `requests`) | [`examples/python/latest.py`](examples/python/latest.py) | [`examples/python/stream.py`](examples/python/stream.py) |
| PHP (só cURL) | [`examples/php/latest.php`](examples/php/latest.php) | [`examples/php/stream.php`](examples/php/stream.php) |

Todos leem a chave da variável de ambiente `LYNX_API_KEY`:

```bash
export LYNX_API_KEY=sua_chave
node examples/node/stream.mjs bacbo-live
```

## OpenAPI e Postman

- Especificação **OpenAPI 3.1**: [`openapi.json`](openapi.json) neste repositório, atualizado todo dia a partir
  do site por [uma ação do GitHub](.github/workflows/sync-openapi.yml). Para gerar cliente ou importar numa
  ferramenta, use o endereço deste repositório, que é estável e serve qualquer cliente:

  ```
  https://raw.githubusercontent.com/viniciuzm7/lynxmetrics-api-docs/main/openapi.json
  ```
- Catálogo de API conforme a RFC 9727: <https://lynxmetrics.com/.well-known/api-catalog>
- Coleção do **Postman**: [`postman/lynxmetrics.postman_collection.json`](postman/lynxmetrics.postman_collection.json).
  Importe e preencha a variável `apiKey`.
- Para assistente de IA e agente: há um **servidor MCP** em `https://lynxmetrics.com/mcp`, sem sessão, com as
  ferramentas `list_apis`, `latest`, `results` e `stats`, usando a chave da própria pessoa. E um
  <https://lynxmetrics.com/llms.txt> com o mapa do site em Markdown.

## Erros

O corpo de erro é sempre assim, em qualquer rota:

```json
{ "error": { "code": "unauthorized", "message": "Chave de API inválida ou ausente." } }
```

Programe contra o `code`, que é estável; a `message` vem no idioma da conta e serve para você ler, não para
comparar.

| HTTP | `code` | O que significa |
|---|---|---|
| `401` | `unauthorized` | chave ausente, inválida ou revogada |
| `402` | `trial_expired`, `subscription_required`, `payment_pending` | teste encerrado, sem assinatura, ou pagamento pendente |
| `403` | `key_wrong_api` | a chave é de outra mesa |
| `400` | `bad_request`, `plan_limit` | parâmetro inválido, ou acima do que o plano permite |
| `404` | `not_found`, `route_not_found` | mesa ou rota que não existe |
| `429` | `rate_limited`, `too_many_streams` | passou das requisições por minuto, ou das conexões de `/stream` do plano |
| `500` / `502` | `internal_error`, `upstream_error` | erro nosso: vale tentar de novo |
| `504` | `timeout` | o `wait` do `/latest` estourou sem rodada nova |

`401`, `402`, `403` e `404` não melhoram tentando de novo: o que tem de mudar é a chave, a assinatura ou o
endereço. Os outros, sim.

## Planos, teste e pagamento

Preço, limites de cada plano, regras do teste grátis e as formas de pagamento (**cartão e Pix**) ficam em
<https://lynxmetrics.com/precos>. Os números de verdade, que valem agora, saem de `GET /v1/apis`: este README não
repete preço para não envelhecer.

## Licença

Os exemplos e a coleção deste repositório são MIT ([LICENSE](LICENSE)): copie para o seu projeto. O acesso à API
em si segue os termos em <https://lynxmetrics.com/termos>.

## Problema ou dúvida

Abra uma issue aqui se for sobre a documentação, a especificação ou um exemplo. Sobre conta, chave ou cobrança,
fale pelo site: <https://lynxmetrics.com/contato>.
