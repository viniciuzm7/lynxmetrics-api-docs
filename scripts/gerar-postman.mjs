import { readFileSync, writeFileSync } from "node:fs";

const spec = JSON.parse(readFileSync(process.argv[2], "utf8"));
const base = "{{baseUrl}}";

/** Agrupa as rotas pela tag, que no spec e o nome da mesa. */
const pastas = new Map();

for (const [caminho, metodos] of Object.entries(spec.paths)) {
  for (const [metodo, op] of Object.entries(metodos)) {
    const tag = op.tags?.[0] ?? "Outros";
    if (!pastas.has(tag)) pastas.set(tag, []);

    const query = (op.parameters ?? [])
      .filter((p) => p.in === "query")
      .map((p) => ({
        key: p.name,
        value: p.schema?.enum?.[0] ?? "",
        description: p.description,
        disabled: true,
      }));

    const headers = (op.parameters ?? [])
      .filter((p) => p.in === "header")
      .map((p) => ({ key: p.name, value: "", description: p.description, disabled: true }));

    const partes = caminho.replace(/^\//, "").split("/");
    const raw = `${base}/${partes.join("/")}${query.length ? `?${query.map((q) => `${q.key}=${q.value}`).join("&")}` : ""}`;

    pastas.get(tag).push({
      name: op.summary ?? caminho,
      request: {
        method: metodo.toUpperCase(),
        header: headers,
        url: { raw, host: [base], path: partes, query },
        description: op.description,
      },
      response: [],
    });
  }
}

const collection = {
  info: {
    name: "LynxMetrics API",
    description:
      `${spec.info.description ?? ""}\n\nPreencha a variavel \`apiKey\` com a chave do painel ` +
      "(https://lynxmetrics.com/painel). Cada chave abre uma mesa, entao use a chave daquela mesa.\n\n" +
      "Documentacao: https://lynxmetrics.com/docs",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  auth: { type: "apikey", apikey: [{ key: "key", value: "x-api-key" }, { key: "value", value: "{{apiKey}}" }, { key: "in", value: "header" }] },
  variable: [
    { key: "baseUrl", value: spec.servers[0].url, type: "string" },
    { key: "apiKey", value: "", type: "string" },
  ],
  item: [...pastas].map(([name, item]) => ({ name, item })),
};

writeFileSync(process.argv[3], `${JSON.stringify(collection, null, 2)}\n`);
console.log(`${collection.item.length} pastas, ${collection.item.reduce((n, p) => n + p.item.length, 0)} requisicoes`);
