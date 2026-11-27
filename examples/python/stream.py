"""Tempo real pelo /stream (SSE), com reconexao que nao perde rodada.

    pip install requests
    LYNX_API_KEY=sua_chave python examples/python/stream.py bacbo-live

O SSE e so HTTP: `stream=True` no requests e ler linha por linha resolve, sem biblioteca de SSE.

O que este exemplo faz e que um cliente cru de SSE nao faz:
 - guarda o `last-event-id` e manda na reconexao, para receber no `ready` as rodadas que fecharam enquanto
   estava fora (`missed`, ate 50);
 - trata o `too_many_missed`, quando o buraco e grande demais e se fecha pelo /results;
 - pede `corrections=1`, porque uma rodada entregue pode mudar depois (a mesa sacode o copo de novo);
 - espera cada vez mais entre as tentativas, para nao martelar a API quando ela estiver fora.
"""

import json
import os
import sys
import time

import requests

# LYNX_API_BASE existe so para apontar o exemplo a um servidor de mentira num teste seu. Em producao, deixe em paz.
API = os.environ.get("LYNX_API_BASE", "https://api.lynxmetrics.com")

game = sys.argv[1] if len(sys.argv) > 1 else "bacbo-live"
key = os.environ.get("LYNX_API_KEY")

if not key:
    sys.exit("Falta LYNX_API_KEY. Pegue a chave no painel: https://lynxmetrics.com/painel")

last_event_id = None
espera = 1


def mostrar(r):
    print(f"{r['settledAt']}  {str(r['outcome']):<8} {json.dumps(r['data'])}")


def eventos(res):
    """Quebra o corpo do SSE em eventos. Cada evento termina numa linha vazia."""
    atual = {"event": "message", "data": "", "id": None}
    for linha in res.iter_lines(decode_unicode=True):
        if linha is None:
            continue
        if linha == "":
            if atual["data"] or atual["event"] != "message":
                yield atual
            atual = {"event": "message", "data": "", "id": None}
            continue
        if linha.startswith(":"):  # comentario: e o batimento de 20s
            continue
        campo, _, valor = linha.partition(":")
        valor = valor[1:] if valor.startswith(" ") else valor
        if campo == "event":
            atual["event"] = valor
        elif campo == "data":
            atual["data"] = f"{atual['data']}\n{valor}" if atual["data"] else valor
        elif campo == "id":
            atual["id"] = valor


def conectar():
    global last_event_id, espera

    headers = {"x-api-key": key, "accept": "text/event-stream"}
    if last_event_id:
        headers["last-event-id"] = last_event_id

    res = requests.get(
        f"{API}/v1/{game}/stream",
        params={"corrections": "1"},
        headers=headers,
        stream=True,
        timeout=(10, None),  # timeout para conectar, nenhum para ler: a conexao fica aberta de proposito
    )

    if not res.ok:
        # O corpo de erro e sempre {"error": {"code", "message"}}. O code e estavel; a message vem no idioma da conta.
        try:
            corpo = res.json().get("error") or {}
        except ValueError:
            corpo = {}
        erro = f"{res.status_code} {corpo.get('code', '')}: {corpo.get('message', res.reason)}"
        # Chave, assinatura e mesa errada nao melhoram tentando de novo.
        if res.status_code in (401, 402, 403, 404):
            sys.exit(erro)
        raise RuntimeError(erro)

    espera = 1
    for evento in eventos(res):
        if evento["id"]:
            last_event_id = evento["id"]
        payload = json.loads(evento["data"]) if evento["data"] else None

        if evento["event"] == "ready":
            perdidas = payload.get("missed") if payload else None
            if perdidas is None and payload and payload.get("resyncError"):
                # too_many_missed: mais de 50 rodadas passaram. O buraco se fecha pelo /results?after=.
                print(f"conectado, sem recuperar ({payload['resyncError']}): use /results?after=", file=sys.stderr)
            elif perdidas:
                print(f"conectado, {len(perdidas)} rodada(s) recuperada(s):")
                for r in perdidas:
                    mostrar(r)
            else:
                print("conectado")
        elif evento["event"] == "round":
            mostrar(payload)
        elif evento["event"] == "correction":
            print(f"CORRIGIDA {payload['data']['id']}: era {payload['previous']['outcome']}, agora {payload['data']['outcome']}")
        elif evento["event"] == "gap":
            print(f"buraco avisado pela API: {evento['data']}", file=sys.stderr)
        elif evento["event"] == "closed":
            # Toda conexao acaba em 6 horas. O `closed` e um aviso, nao um erro.
            print("a API fechou a conexao, reconectando")
            return


while True:
    try:
        conectar()
    except (requests.RequestException, RuntimeError) as erro:
        print(f"caiu: {erro} | reconectando em {espera}s", file=sys.stderr)
        time.sleep(espera)
        espera = min(espera * 2, 30)
