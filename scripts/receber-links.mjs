// Recebe os links de afiliado enviados pela página (um aviso no GitHub com "MLB... https://meli.la/...")
// e, para cada um, CONFERE se o meli.la abre exatamente aquele produto antes de aprovar.
// Aprovado: sai da fila do segmento e entra em aprovados/<segmento>.json (de onde o robô de cada app publica).
// Uso: node scripts/receber-links.mjs <arquivo-com-o-texto-do-aviso>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const lerJson = (p, padrao) => { try { return JSON.parse(fs.readFileSync(path.join(RAIZ, p), 'utf8')); } catch { return padrao; } };
const gravarJson = (p, v) => fs.writeFileSync(path.join(RAIZ, p), JSON.stringify(v, null, 2) + '\n');

const texto = fs.readFileSync(process.argv[2], 'utf8');
const apps = lerJson('apps.json', {});
const segmento = (/segmento:\s*([a-z0-9-]+)/i.exec(texto) || [])[1];
const pares = [...texto.matchAll(/(MLB\d+)\s+(https:\/\/meli\.la\/[A-Za-z0-9]+)/g)].map((m) => ({ mlb: m[1], link: m[2] }));

const relatorio = [];
const sair = (msg, codigo = 0) => { relatorio.push(msg); fs.writeFileSync(path.join(RAIZ, 'relatorio.md'), relatorio.join('\n') + '\n'); process.exit(codigo); };

if (!segmento || !apps[segmento]) sair(`❌ Segmento desconhecido: \`${segmento || '(nenhum)'}\`. Use a página do robô para enviar.`, 1);
if (!pares.length) sair('❌ Não achei nenhum par "MLB… https://meli.la/…" no aviso.', 1);

// abre o meli.la e confere se o código do produto aparece na página (o cartão do produto recomendado)
async function confere(link, mlb) {
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(link, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' }, redirect: 'follow' });
      if (r.ok) {
        const html = await r.text();
        if (/perfil ainda est[aá] vazio/i.test(html)) return { ok: false, porque: 'o link abre o perfil vazio' };
        // Só vale o PRIMEIRO cartão: é o produto do link. Os cartões de baixo são outras recomendações
        // do perfil e podem conter qualquer produto (comparar a página inteira aprovava link trocado).
        const i = html.indexOf('poly-component__title');
        if (i >= 0) {
          const cartao = html.slice(Math.max(0, i - 3000), i + 400);
          return cartao.includes(mlb) ? { ok: true } : { ok: false, porque: 'o link abre outro produto' };
        }
      }
    } catch {}
    await espera(4000 + t * 4000);
  }
  return { ok: false, porque: 'o Mercado Livre não respondeu (tente de novo mais tarde)' };
}

const fila = lerJson(`fila/${segmento}.json`, { gerado: null, itens: [] });
const aprovados = lerJson(`aprovados/${segmento}.json`, []);
const jaTem = new Set(aprovados.map((a) => a.mlb));
const nome = apps[segmento].nome;
let ok = 0; const falhas = [];

for (const { mlb, link } of pares) {
  const item = fila.itens.find((i) => i.mlb === mlb);
  if (jaTem.has(mlb)) { falhas.push(`- ${mlb}: já estava aprovado`); continue; }
  const c = await confere(link, mlb);
  if (!c.ok) { falhas.push(`- ${mlb} (${link}): ${c.porque}`); continue; }
  aprovados.push({ ...(item || { mlb }), link, aprovadoEm: new Date().toISOString().slice(0, 10) });
  jaTem.add(mlb);
  fila.itens = fila.itens.filter((i) => i.mlb !== mlb);
  ok++;
  await espera(800);
}

gravarJson(`aprovados/${segmento}.json`, aprovados);
gravarJson(`fila/${segmento}.json`, fila);
relatorio.push(`## ${ok ? '✅' : '⚠️'} ${nome}: ${ok} de ${pares.length} link(s) conferido(s) e aprovado(s)`);
relatorio.push('');
relatorio.push(ok ? `Os aprovados abriram exatamente o produto certo e entram no ${nome} na próxima rodada do robô de preços.` : 'Nenhum link foi aprovado.');
if (falhas.length) relatorio.push('', '**Não aprovados:**', ...falhas);
sair(relatorio.join('\n').length ? '' : '', falhas.length && !ok ? 1 : 0);
