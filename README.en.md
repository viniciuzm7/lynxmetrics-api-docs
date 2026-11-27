# Live casino results API: Bac Bo, Football Studio, Baccarat and roulette

Documentation, OpenAPI specification and runnable examples for **LynxMetrics**: the outcome of every round of
live tables, in real time over SSE, with history and statistics, in JSON.

Site and sign-up: **<https://lynxmetrics.com/en>** · Docs: <https://lynxmetrics.com/en/docs> ·
Measured availability: <https://lynxmetrics.com/en/status>

[Versão em português](README.md)

## Tables

| Table | API `slug` | Provider |
|---|---|---|
| Bac Bo | `bacbo-live` | Evolution |
| Football Studio | `football-studio` | Evolution |
| Baccarat 1 | `baccarat-1` | Pragmatic |
| Roleta Brasileira | `roleta-brasileira` | Evolution |
| Roleta ao Vivo | `roleta-ao-vivo` | Evolution |

The live catalogue, with each plan and its limits, comes from `GET /v1/apis`.

## Why this exists

Getting the result of a live table usually means writing a scraper: Playwright or Selenium against a history
site, which breaks when the markup changes, when a WAF shows up or when the page gets slow. LynxMetrics serves
the same information over HTTP, with a contract, and the round arrives the moment it settles, with no polling on
your side.

Every table is read by **independent readers on separate servers**: the first one through wins and the other
checks it. That is what keeps a round from being lost when one machine goes down. Availability is **measured and
published**, not promised: <https://lynxmetrics.com/en/status>.

## The four endpoints

All of them take the `x-api-key` header, and each key opens a single table.

| Endpoint | What it does |
|---|---|
| `GET /v1/{table}/latest` | the latest round. With `?wait=20` the response waits for the next one and returns the instant it settles |
| `GET /v1/{table}/stream` | SSE: the connection stays open and each round arrives on its own, no requests |
| `GET /v1/{table}/results` | paginated history, up to 1000 per page, with `after` to sync without repeats or gaps |
| `GET /v1/{table}/stats` | counts, percentages, current streak and longest streak over the latest rounds |

Full field reference: <https://lynxmetrics.com/en/docs>.

## Quickstart

```bash
curl -H "x-api-key: YOUR_KEY" https://api.lynxmetrics.com/v1/bacbo-live/latest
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

## Real time: SSE, not polling

`/stream` is the fastest path, because it removes the gap between your requests. It is plain HTTP, so it goes
through proxies and CDNs and works with any client that can send a header and read continuously.

```js
const res = await fetch("https://api.lynxmetrics.com/v1/bacbo-live/stream", {
  headers: { "x-api-key": process.env.LYNX_API_KEY },
});
```

Events: `ready`, `round`, `phase`, `correction`, `gap`, `closed`, plus a comment line every 20 seconds so the
connection is not cut for being idle.

Two details that save you trouble:

- **Reconnecting does not lose a round.** Send the `last-event-id` of the last one you got and `ready` comes back
  with `missed`, the rounds that settled while you were away, oldest first. It covers up to 50; past that you
  close the gap with `/results?after=`.
- **Corrections exist and are announced.** In Bac Bo the table sometimes re-shakes one cup after the dice have
  already settled. With `?corrections=1` you get a `correction` event carrying the round as it now stands and what
  had been delivered before. Even without asking, `/latest`, `/results` and `/stats` start returning the corrected
  round.

Full example with reconnection: [`examples/node/stream.mjs`](examples/node/stream.mjs).

## Runnable examples

| Language | Latest round | Real time |
|---|---|---|
| Node (no dependencies) | [`examples/node/latest.mjs`](examples/node/latest.mjs) | [`examples/node/stream.mjs`](examples/node/stream.mjs) |
| Python (`requests` only) | [`examples/python/latest.py`](examples/python/latest.py) | [`examples/python/stream.py`](examples/python/stream.py) |
| PHP (cURL only) | [`examples/php/latest.php`](examples/php/latest.php) | [`examples/php/stream.php`](examples/php/stream.php) |

They all read the key from the `LYNX_API_KEY` environment variable:

```bash
export LYNX_API_KEY=your_key
node examples/node/stream.mjs bacbo-live
```

## OpenAPI and Postman

- **OpenAPI 3.1** specification: [`openapi.json`](openapi.json) here, refreshed daily from the site by
  [a GitHub action](.github/workflows/sync-openapi.yml). To generate a client or import it into a tool, use this
  repository's address, which is stable and serves any client:

  ```
  https://raw.githubusercontent.com/viniciuzm7/lynxmetrics-api-docs/main/openapi.json
  ```
- API catalogue per RFC 9727: <https://lynxmetrics.com/.well-known/api-catalog>
- **Postman** collection: [`postman/lynxmetrics.postman_collection.json`](postman/lynxmetrics.postman_collection.json).
  Import it and fill in the `apiKey` variable.
- For AI assistants and agents there is an **MCP server** at `https://lynxmetrics.com/mcp`, sessionless, with the
  `list_apis`, `latest`, `results` and `stats` tools, using the person's own key. Plus
  <https://lynxmetrics.com/llms.txt> with the site map in Markdown.

## Errors

The error body is always shaped like this, on every endpoint:

```json
{ "error": { "code": "unauthorized", "message": "Chave de API inválida ou ausente." } }
```

Code against `code`, which is stable; `message` comes in the language of the account and is there for you to
read, not to compare against.

| HTTP | `code` | Meaning |
|---|---|---|
| `401` | `unauthorized` | key missing, invalid or revoked |
| `402` | `trial_expired`, `subscription_required`, `payment_pending` | trial over, no subscription, or payment pending |
| `403` | `key_wrong_api` | the key belongs to another table |
| `400` | `bad_request`, `plan_limit` | invalid parameter, or above what the plan allows |
| `404` | `not_found`, `route_not_found` | no such table or route |
| `429` | `rate_limited`, `too_many_streams` | over the requests per minute, or over the plan's `/stream` connections |
| `500` / `502` | `internal_error`, `upstream_error` | our fault: worth retrying |
| `504` | `timeout` | the `/latest` `wait` ran out with no new round |

`401`, `402`, `403` and `404` do not improve on a retry: the key, the subscription or the address is what has to
change. The others do.

## Plans, trial and payment

Prices, per-plan limits, the free trial rules and the payment methods (**card and Pix**) live at
<https://lynxmetrics.com/en/pricing>. The numbers that are actually in force come from `GET /v1/apis`: this
README does not repeat prices, so it cannot go stale.

## Licence

The examples and the collection in this repository are MIT ([LICENSE](LICENSE)): copy them into your project.
Access to the API itself follows the terms at <https://lynxmetrics.com/en/terms>.

## Problems or questions

Open an issue here for anything about the documentation, the specification or an example. For account, key or
billing matters, use the site: <https://lynxmetrics.com/en/contact>.
