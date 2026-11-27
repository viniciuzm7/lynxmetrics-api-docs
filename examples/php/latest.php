<?php
/**
 * A ultima rodada, e depois cada rodada nova sem polling de verdade.
 *
 * O `wait` faz a resposta ficar pendurada ate a proxima rodada fechar: vale 1 requisicao, nao 20, e a rodada
 * chega no instante em que fecha. O ETag e o que diz a API "eu ja tenho essa"; sem ele o `wait` nao espera nada.
 *
 *   LYNX_API_KEY=sua_chave php examples/php/latest.php bacbo-live
 *
 * PHP 8 com a extensao cURL. Sem dependencia.
 */

const API = 'https://api.lynxmetrics.com';
const WAIT = 20; // o `wait` segura a resposta ate 20s, entao o timeout tem de ser maior que isso

$game = $argv[1] ?? 'bacbo-live';
$key = getenv('LYNX_API_KEY');

if (!$key) {
    fwrite(STDERR, "Falta LYNX_API_KEY. Pegue a chave no painel: https://lynxmetrics.com/painel\n");
    exit(1);
}

$etag = null;

while (true) {
    $url = API . "/v1/$game/latest";
    $headers = ["x-api-key: $key"];
    if ($etag !== null) {
        $url .= '?wait=' . WAIT;
        $headers[] = "if-none-match: $etag";
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_HEADER => true,
        CURLOPT_TIMEOUT => WAIT + 10,
    ]);

    $resposta = curl_exec($ch);
    if ($resposta === false) {
        fwrite(STDERR, 'rede: ' . curl_error($ch) . " | tentando de novo em 2s\n");
        curl_close($ch);
        sleep(2);
        continue;
    }

    $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $tamanhoCabecalho = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    curl_close($ch);

    $cabecalho = substr($resposta, 0, $tamanhoCabecalho);
    $corpo = substr($resposta, $tamanhoCabecalho);

    // 304: o tempo do `wait` acabou sem rodada nova. Nao e erro, e so pedir de novo.
    if ($status === 304) {
        continue;
    }

    if ($status >= 400) {
        // O corpo de erro e sempre {"error": {"code", "message"}}. O code e estavel; a message vem no idioma da conta.
        $erro = (json_decode($corpo, true) ?: [])['error'] ?? [];
        fwrite(STDERR, sprintf("%d %s: %s\n", $status, $erro['code'] ?? '', $erro['message'] ?? ''));
        // 401, 402 e 403 nao melhoram com nova tentativa: a chave ou a assinatura e que tem de mudar.
        if (in_array($status, [401, 402, 403], true)) {
            exit(1);
        }
        sleep(5);
        continue;
    }

    if (preg_match('/^etag:\s*(.+)$/mi', $cabecalho, $m)) {
        $etag = trim($m[1]);
    }

    $data = (json_decode($corpo, true) ?: [])['data'] ?? null;
    if (!$data) {
        echo "ainda sem rodada nessa mesa\n";
        sleep(5);
        continue;
    }

    printf("%s  %-8s %s\n", $data['settledAt'], $data['outcome'], json_encode($data['data']));
}
