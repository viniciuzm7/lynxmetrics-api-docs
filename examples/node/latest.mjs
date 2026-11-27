/**
 * A ultima rodada, e depois cada rodada nova sem polling de verdade.
 *
 * O `wait` faz a resposta ficar pendurada ate a proxima rodada fechar: vale 1 requisicao, nao 20, e a rodada chega
 * no instante em que fecha. O ETag e o que diz a API "eu ja tenho essa"; sem ele o `wait` nao espera nada.
 *
 *   LYNX_API_KEY=sua_chave node examples/node/latest.mjs bacbo-live
 *
 * Node 18 ou mais novo. Sem dependencia.
 */
const API = "https://api.lynxmetrics.com";
const game = process.argv[2] ?? "bacbo-live";
const key = process.env.LYNX_API_KEY;

if (!key) {
  console.error("Falta LYNX_API_KEY. Pegue a chave no painel: https://lynxmetrics.com/painel");
  process.exit(1);
}

/** O `wait` segura a resposta ate 20s, entao o timeout do cliente tem de ser maior que isso. */
const WAIT = 20;
let etag = null;

while (true) {
  const url = new URL(`/v1/${game}/latest`, API);
  if (etag) url.searchParams.set("wait", String(WAIT));

  const headers = { "x-api-key": key };
  if (etag) headers["if-none-match"] = etag;

  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout((WAIT + 10) * 1000) });
  } catch (erro) {
    console.error("rede:", erro.message, "| tentando de novo em 2s");
    await new Promise((r) => setTimeout(r, 2000));
    continue;
  }

  // 304: o tempo do `wait` acabou sem rodada nova. Nao e erro, e so pedir de novo.
  if (res.status === 304) continue;

  if (!res.ok) {
    // O corpo de erro e sempre { error: { code, message } }. O `code` e estavel; a `message` vem no idioma da conta.
    const { error } = await res.json().catch(() => ({ error: {} }));
    console.error(`${res.status} ${error?.code ?? ""}: ${error?.message ?? res.statusText}`);
    // 401, 402 e 403 nao melhoram com nova tentativa: a chave ou a assinatura e que tem de mudar.
    if ([401, 402, 403].includes(res.status)) process.exit(1);
    await new Promise((r) => setTimeout(r, 5000));
    continue;
  }

  etag = res.headers.get("etag") ?? etag;
  const { data } = await res.json();
  if (!data) {
    console.log("ainda sem rodada nessa mesa");
    await new Promise((r) => setTimeout(r, 5000));
    continue;
  }

  console.log(`${data.settledAt}  ${data.outcome.padEnd(8)} ${JSON.stringify(data.data)}`);
}
