<?php
/**
 * Tempo real pelo /stream (SSE), com reconexao que nao perde rodada.
 *
 *   LYNX_API_KEY=sua_chave php examples/php/stream.php bacbo-live
 *
 * PHP 8 com a extensao cURL. O SSE e so HTTP: o CURLOPT_WRITEFUNCTION entrega os pedacos do corpo conforme
 * chegam, e nenhum timeout de leitura, porque a conexao fica aberta de proposito.
 *
 * O que este exemplo faz e que um cliente cru de SSE nao faz:
 *  - guarda o `last-event-id` e manda na reconexao, para receber no `ready` as rodadas que fecharam enquanto
 *    estava fora (`missed`, ate 50);
 *  - trata o `too_many_missed`, quando o buraco e grande demais e se fecha pelo /results;
 *  - pede `corrections=1`, porque uma rodada entregue pode mudar depois (a mesa sacode o copo de novo);
 *  - espera cada vez mais entre as tentativas, para nao martelar a API quando ela estiver fora.
 */

const API = 'https://api.lynxmetrics.com';

$game = $argv[1] ?? 'bacbo-live';
$key = getenv('LYNX_API_KEY');

if (!$key) {
    fwrite(STDERR, "Falta LYNX_API_KEY. Pegue a chave no painel: https://lynxmetrics.com/painel\n");
    exit(1);
}

$lastEventId = null;
$espera = 1;
$fechouDeProposito = false;
$resto = '';

function mostrar(array $r): void
{
    printf("%s  %-8s %s\n", $r['settledAt'], $r['outcome'], json_encode($r['data']));
}

function tratar(array $evento): bool
{
    global $lastEventId;

    if ($evento['id'] !== null) {
        $lastEventId = $evento['id'];
    }
    $payload = $evento['data'] !== '' ? json_decode($evento['data'], true) : null;

    switch ($evento['event']) {
        case 'ready':
            $perdidas = $payload['missed'] ?? null;
            if ($perdidas === null && !empty($payload['resyncError'])) {
                // too_many_missed: mais de 50 rodadas passaram. O buraco se fecha pelo /results?after=.
                fwrite(STDERR, "conectado, sem recuperar ({$payload['resyncError']}): use /results?after=\n");
            } elseif (!empty($perdidas)) {
                echo 'conectado, ' . count($perdidas) . " rodada(s) recuperada(s):\n";
                foreach ($perdidas as $r) {
                    mostrar($r);
                }
            } else {
                echo "conectado\n";
            }
            break;
        case 'round':
            mostrar($payload);
            break;
        case 'correction':
            printf("CORRIGIDA %s: era %s, agora %s\n", $payload['data']['id'], $payload['previous']['outcome'], $payload['data']['outcome']);
            break;
        case 'gap':
            fwrite(STDERR, "buraco avisado pela API: {$evento['data']}\n");
            break;
        case 'closed':
            // Toda conexao acaba em 6 horas. O `closed` e um aviso, nao um erro.
            echo "a API fechou a conexao, reconectando\n";
            $GLOBALS['fechouDeProposito'] = true;
            return false;
    }

    return true;
}

/** Quebra o corpo do SSE em eventos. Cada evento termina numa linha vazia. */
function consumir(string $pedaco): bool
{
    global $resto;

    $resto .= $pedaco;
    while (($corte = strpos($resto, "\n\n")) !== false) {
        $bruto = substr($resto, 0, $corte);
        $resto = substr($resto, $corte + 2);

        $evento = ['event' => 'message', 'data' => '', 'id' => null];
        foreach (explode("\n", $bruto) as $linha) {
            if (str_starts_with($linha, ':')) {
                continue; // comentario: e o batimento de 20s
            }
            [$campo, $valor] = array_pad(explode(':', $linha, 2), 2, '');
            $valor = ltrim($valor, ' ');
            if ($campo === 'event') {
                $evento['event'] = $valor;
            } elseif ($campo === 'data') {
                $evento['data'] = $evento['data'] !== '' ? "{$evento['data']}\n$valor" : $valor;
            } elseif ($campo === 'id') {
                $evento['id'] = $valor;
            }
        }

        if (($evento['data'] !== '' || $evento['event'] !== 'message') && !tratar($evento)) {
            return false;
        }
    }

    return true;
}

while (true) {
    $fechouDeProposito = false;
    $resto = ''; // o buffer nao atravessa reconexao: um evento pela metade nao vale mais nada

    $headers = ["x-api-key: $key", 'accept: text/event-stream'];
    if ($lastEventId !== null) {
        $headers[] = "last-event-id: $lastEventId";
    }

    $ch = curl_init(API . "/v1/$game/stream?corrections=1");
    curl_setopt_array($ch, [
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 0, // sem timeout de leitura: a conexao fica aberta
        CURLOPT_WRITEFUNCTION => function ($ch, $pedaco) {
            $tamanho = strlen($pedaco);
            // Devolver menos do que chegou faz o cURL encerrar a transferencia, que e como se pede para sair.
            return consumir($pedaco) ? $tamanho : 0;
        },
    ]);

    curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $erroRede = curl_error($ch);
    curl_close($ch);

    // Chave, assinatura e mesa errada nao melhoram tentando de novo.
    if (in_array($status, [401, 402, 403, 404], true)) {
        fwrite(STDERR, "$status: veja https://lynxmetrics.com/docs\n");
        exit(1);
    }

    // Sair pelo WRITEFUNCTION faz o cURL reclamar de escrita (erro 23), e nao e falha: foi o `closed`.
    if ($fechouDeProposito || ($status === 200 && $erroRede === '')) {
        $espera = 1; // a conexao durou: a proxima tentativa recomeca do zero
        continue;
    }

    fwrite(STDERR, "caiu ($status $erroRede) | reconectando em {$espera}s\n");
    sleep($espera);
    $espera = min($espera * 2, 30);
}
