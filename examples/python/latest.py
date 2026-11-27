"""A ultima rodada, e depois cada rodada nova sem polling de verdade.

O `wait` faz a resposta ficar pendurada ate a proxima rodada fechar: vale 1 requisicao, nao 20, e a rodada chega
no instante em que fecha. O ETag e o que diz a API "eu ja tenho essa"; sem ele o `wait` nao espera nada.

    pip install requests
    LYNX_API_KEY=sua_chave python examples/python/latest.py bacbo-live
"""

import json
import os
import sys
import time

import requests

API = "https://api.lynxmetrics.com"
WAIT = 20  # o `wait` segura a resposta ate 20s, entao o timeout tem de ser maior que isso

game = sys.argv[1] if len(sys.argv) > 1 else "bacbo-live"
key = os.environ.get("LYNX_API_KEY")

if not key:
    sys.exit("Falta LYNX_API_KEY. Pegue a chave no painel: https://lynxmetrics.com/painel")

sessao = requests.Session()
sessao.headers["x-api-key"] = key
etag = None

while True:
    headers = {}
    params = {}
    if etag:
        headers["if-none-match"] = etag
        params["wait"] = WAIT

    try:
        res = sessao.get(f"{API}/v1/{game}/latest", params=params, headers=headers, timeout=WAIT + 10)
    except requests.RequestException as erro:
        print(f"rede: {erro} | tentando de novo em 2s", file=sys.stderr)
        time.sleep(2)
        continue

    # 304: o tempo do `wait` acabou sem rodada nova. Nao e erro, e so pedir de novo.
    if res.status_code == 304:
        continue

    if not res.ok:
        # O corpo de erro e sempre {"error": {"code", "message"}}. O code e estavel; a message vem no idioma da conta.
        try:
            erro = res.json().get("error") or {}
        except ValueError:
            erro = {}
        print(f"{res.status_code} {erro.get('code', '')}: {erro.get('message', res.reason)}", file=sys.stderr)
        # 401, 402 e 403 nao melhoram com nova tentativa: a chave ou a assinatura e que tem de mudar.
        if res.status_code in (401, 402, 403):
            sys.exit(1)
        time.sleep(5)
        continue

    etag = res.headers.get("etag") or etag
    data = res.json().get("data")
    if not data:
        print("ainda sem rodada nessa mesa")
        time.sleep(5)
        continue

    print(f"{data['settledAt']}  {data['outcome']:<8} {json.dumps(data['data'])}")
