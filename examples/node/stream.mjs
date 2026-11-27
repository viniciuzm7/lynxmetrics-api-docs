/**
 * Tempo real pelo /stream (SSE), com reconexao que nao perde rodada.
 *
 *   LYNX_API_KEY=sua_chave node examples/node/stream.mjs bacbo-live
 *
 * Node 18 ou mais novo. Sem dependencia: o SSE e so HTTP, e o corpo da resposta e um fluxo de texto.
 *
 * O que este exemplo faz e que um `EventSource` cru nao faz:
 *  - guarda o `last-event-id` e manda na reconexao, para receber no `ready` as rodadas que fecharam enquanto
 *    estava fora (`missed`, ate 50);
 *  - trata o `too_many_missed`, quando o buraco e grande demais e se fecha pelo /results;
 *  - pede `corrections=1`, porque uma rodada entregue pode mudar depois (a mesa sacode o copo de novo);
 *  - espera cada vez mais entre as tentativas, para nao martelar a API quando ela estiver fora.
 */
// LYNX_API_BASE existe so para apontar o exemplo a um servidor de mentira num teste seu. Em producao, deixe em paz.
const API = process.env.LYNX_API_BASE ?? "https://api.lynxmetrics.com";
const game = process.argv[2] ?? "bacbo-live";
const key = process.env.LYNX_API_KEY;

if (!key) {
  console.error("Falta LYNX_API_KEY. Pegue a chave no painel: https://lynxmetrics.com/painel");
  process.exit(1);
}

let lastEventId = null;
let espera = 1000;

/** Quebra o corpo do SSE em eventos. Cada evento termina numa linha vazia. */
async function* eventos(body) {
  const decoder = new TextDecoder();
  let resto = "";
  for await (const pedaco of body) {
    resto += decoder.decode(pedaco, { stream: true });
    let corte;
    while ((corte = resto.indexOf("\n\n")) !== -1) {
      const bruto = resto.slice(0, corte);
      resto = resto.slice(corte + 2);
      const evento = { event: "message", data: "", id: null };
      for (const linha of bruto.split("\n")) {
        if (linha.startsWith(":")) continue; // comentario: e o batimento de 20s
        const i = linha.indexOf(":");
        const campo = i === -1 ? linha : linha.slice(0, i);
        const valor = i === -1 ? "" : linha.slice(i + 1).replace(/^ /, "");
        if (campo === "event") evento.event = valor;
        else if (campo === "data") evento.data += evento.data ? `\n${valor}` : valor;
        else if (campo === "id") evento.id = valor;
      }
      if (evento.data || evento.event !== "message") yield evento;
    }
  }
}

function mostrar(r) {
  console.log(`${r.settledAt}  ${String(r.outcome).padEnd(8)} ${JSON.stringify(r.data)}`);
}

async function conectar() {
  const url = new URL(`/v1/${game}/stream`, API);
  url.searchParams.set("corrections", "1");

  const headers = { "x-api-key": key, accept: "text/event-stream" };
  if (lastEventId) headers["last-event-id"] = lastEventId;

  const res = await fetch(url, { headers });

  if (!res.ok) {
    // O corpo de erro e sempre { error: { code, message } }. O `code` e estavel; a `message` vem no idioma da conta.
    const { error } = await res.json().catch(() => ({ error: {} }));
    const erro = `${res.status} ${error?.code ?? ""}: ${error?.message ?? res.statusText}`;
    // Chave, assinatura e mesa errada nao melhoram tentando de novo.
    if ([401, 402, 403, 404].includes(res.status)) {
      console.error(erro);
      process.exit(1);
    }
    throw new Error(erro);
  }

  espera = 1000;
  for await (const evento of eventos(res.body)) {
    if (evento.id) lastEventId = evento.id;
    const payload = evento.data ? JSON.parse(evento.data) : null;

    switch (evento.event) {
      case "ready": {
        const perdidas = payload?.missed;
        if (perdidas === null && payload?.resyncError) {
          // too_many_missed: mais de 50 rodadas passaram. O buraco se fecha pelo /results?after=.
          console.warn(`conectado, sem recuperar (${payload.resyncError}): use /results?after=`);
        } else if (perdidas?.length) {
          console.log(`conectado, ${perdidas.length} rodada(s) recuperada(s):`);
          perdidas.forEach(mostrar);
        } else {
          console.log("conectado");
        }
        break;
      }
      case "round":
        mostrar(payload);
        break;
      case "correction":
        console.log(`CORRIGIDA ${payload.data.id}: era ${payload.previous.outcome}, agora ${payload.data.outcome}`);
        break;
      case "gap":
        console.warn("buraco avisado pela API:", evento.data);
        break;
      case "closed":
        // Toda conexao acaba em 6 horas. O `closed` e um aviso, nao um erro.
        console.log("a API fechou a conexao, reconectando");
        return;
    }
  }
}

while (true) {
  try {
    await conectar();
  } catch (erro) {
    console.error("caiu:", erro.message, `| reconectando em ${espera / 1000}s`);
    await new Promise((r) => setTimeout(r, espera));
    espera = Math.min(espera * 2, 30000);
  }
}
