// Recebe os links de afiliado gerados no Gerador oficial do Mercado Livre e enviados pela página
// (um aviso no GitHub com "segmento: <app>" e os códigos curtos dos meli.la, em qualquer ordem).
//
// Para cada código, o robô ABRE o meli.la e lê o PRIMEIRO cartão da página: é o produto do link
// (os cartões de baixo são outras recomendações do perfil e podem ser qualquer coisa). Com isso ele
// descobre sozinho qual produto é, confere que está na fila daquele app e só então aprova.
// Aprovado: sai da fila e entra em aprovados/<app>.json, de onde o robô de cada app publica.
//
// Uso: node scripts/receber-links.mjs <arquivo-com-o-texto-do-aviso>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const lerJson = (p, padrao) => { try { return JSON.parse(fs.readFileSync(path.join(RAIZ, p), 'utf8')); } catch { return padrao; } };
const gravarJson = (p, v) => fs.writeFileSync(path.join(RAIZ, p), JSON.stringify(v, null, 2) + '\n');
const relatorio = [];
const fim = (codigo) => { fs.writeFileSync(path.join(RAIZ, 'relatorio.md'), relatorio.join('\n') + '\n'); process.exit(codigo); };

const texto = fs.readFileSync(process.argv[2], 'utf8');
const apps = lerJson('apps.json', {});
const segmento = (/segmento:\s*([a-z0-9-]+)/i.exec(texto) || [])[1];
// aceita "https://meli.la/AbC12" e também só o código depois de "codigos:"
// produtos que o Gerador recusou ("não cumpre com os requisitos do Programa"): a página manda os MLB antes dos códigos
const recusados = [...new Set(((/recusados:\s*([^\n]*)/i.exec(texto) || [])[1] || '').split(/[\s,]+/).filter((m) => /^MLB\d{6,12}$/.test(m)))];
const codigos = [...new Set([
  ...[...texto.matchAll(/meli\.la\/([A-Za-z0-9]+)/g)].map((m) => m[1]),
  ...((/codigos:\s*([\s\S]*)/i.exec(texto) || [])[1] || '').split(/[\s,]+/).filter((c) => /^[A-Za-z0-9]{5,12}$/.test(c) && !/^MLB\d+$/.test(c)),
])];

if (!segmento || !apps[segmento]) { relatorio.push(`❌ Segmento desconhecido: \`${segmento || '(nenhum)'}\`. Envie pela página do robô.`); fim(1); }
if (!codigos.length && !recusados.length) { relatorio.push('❌ Não achei nenhum link meli.la no aviso.'); fim(1); }

const decod = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").trim();
function precoDe(bloco) {
  // só o primeiro bloco de preço: para antes do próximo (senão os centavos de um vão para o outro)
  const corte = bloco.slice(40).search(/andes-money-amount (?!__)|poly-price__disc|installments/);
  if (corte >= 0) bloco = bloco.slice(0, corte + 40);
  const fr = /money-amount-fraction="true">([\d.]+)</.exec(bloco);
  if (!fr) return null;
  const ce = /money-amount-cents="true">(\d{1,2})</.exec(bloco);
  return Number(fr[1].replace(/\./g, '')) + (ce ? Number(ce[1]) / 100 : 0);
}

// abre o meli.la e lê o primeiro cartão: códigos MLB, título, preço, preço riscado, foto e endereço do anúncio
export async function lerLink(codigo) {
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(`https://meli.la/${codigo}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' }, redirect: 'follow' });
      if (r.ok) {
        const html = await r.text();
        if (/perfil ainda est[aá] vazio/i.test(html)) return { erro: 'o link abre o perfil vazio' };
        const i = html.indexOf('poly-component__title');
        if (i >= 0) {
          const antes = html.slice(Math.max(0, i - 3000), i);
          const depois = html.slice(i, i + 2500);
          const fimCartao = depois.indexOf('Ir para produto');
          const cartao = antes + (fimCartao > 0 ? depois.slice(0, fimCartao) : depois);
          const atual = cartao.indexOf('poly-price__current');
          const riscado = cartao.indexOf('andes-money-amount--previous');
          const img = [...html.slice(Math.max(0, i - 5000), i).matchAll(/<img[^>]*class="[^"]*poly-component__picture[^"]*"[^>]*>/g)].pop();
          return {
            ids: [...new Set(cartao.match(/MLB\d{6,}/g) || [])],
            titulo: decod((/poly-component__title[^>]*>([^<]+)/.exec(html.slice(i - 200)) || [])[1] || ''),
            preco: atual >= 0 ? precoDe(cartao.slice(atual, atual + 1200)) : null,
            precoDe: riscado >= 0 ? precoDe(cartao.slice(riscado, riscado + 1500)) : null,
            imagem: img ? ((/src="(https:\/\/http2\.mlstatic\.com\/[^"]+)"/.exec(img[0]) || [])[1] || null) : null,
            url: ((/href="(https:\/\/www\.mercadolivre\.com\.br\/[^"?]+)/.exec(cartao) || [])[1]) || null,
          };
        }
      }
    } catch {}
    await espera(4000 + t * 4000);
  }
  return { erro: 'o Mercado Livre não respondeu (tente de novo mais tarde)' };
}

const fila = lerJson(`fila/${segmento}.json`, { gerado: null, itens: [] });
const aprovados = lerJson(`aprovados/${segmento}.json`, []);
const nome = apps[segmento].nome;

// recusados pelo Gerador: saem da fila e entram na lista que a pesquisa diária nunca mais traz
let tirados = 0;
if (recusados.length) {
  const lista = new Set(lerJson(`recusados/${segmento}.json`, []));
  for (const m of recusados) lista.add(m);
  fs.mkdirSync(path.join(RAIZ, 'recusados'), { recursive: true });
  gravarJson(`recusados/${segmento}.json`, [...lista].sort());
  const antes = fila.itens.length;
  fila.itens = fila.itens.filter((i) => !recusados.includes(i.mlb));
  tirados = antes - fila.itens.length;
}
const ok = []; const falhas = [];

for (const codigo of codigos) {
  const link = `https://meli.la/${codigo}`;
  if (aprovados.some((a) => a.link === link)) { falhas.push(`- ${link}: já estava aprovado`); continue; }
  const c = await lerLink(codigo);
  if (c.erro) { falhas.push(`- ${link}: ${c.erro}`); continue; }
  const item = fila.itens.find((i) => c.ids.includes(i.mlb) || (i.itemId && c.ids.includes(i.itemId)));
  if (!item) { falhas.push(`- ${link}: abre "${c.titulo.slice(0, 60)}", que não está na fila do ${nome}`); continue; }
  if (aprovados.some((a) => a.mlb === item.mlb)) { falhas.push(`- ${link}: "${item.titulo.slice(0, 60)}" já estava aprovado`); continue; }
  // a loja só mostra produto com preço conferido: sem preço no link, o produto continua na fila para tentar de novo
  if (!((c.preco ?? item.preco) > 0)) { falhas.push(`- ${link}: "${item.titulo.slice(0, 60)}" está sem preço no Mercado Livre agora (sem estoque?). Continua na fila.`); continue; }
  aprovados.push({
    ...item,
    titulo: item.titulo || c.titulo,
    preco: c.preco ?? item.preco ?? null,
    precoDe: c.precoDe && c.preco && c.precoDe > c.preco ? c.precoDe : undefined,
    imagem: item.imagem || c.imagem,
    link,
    aprovadoEm: new Date().toISOString().slice(0, 10),
  });
  fila.itens = fila.itens.filter((i) => i.mlb !== item.mlb);
  ok.push(item.titulo || c.titulo);
  await espera(600);
}

gravarJson(`aprovados/${segmento}.json`, aprovados);
gravarJson(`fila/${segmento}.json`, fila);
relatorio.push(codigos.length
  ? `## ${ok.length ? '✅' : '⚠️'} ${nome}: ${ok.length} de ${codigos.length} link(s) conferido(s) e aprovado(s)`
  : `## ✅ ${nome}: ${recusados.length} produto(s) recusado(s) pelo Mercado Livre saíram da fila`, '');
if (codigos.length) relatorio.push(ok.length
  ? `Cada aprovado abriu exatamente um produto da fila. Eles entram no ${nome} na próxima rodada do robô do app.`
  : 'Nenhum link foi aprovado.');
if (recusados.length && codigos.length) relatorio.push('', `${recusados.length} produto(s) que o Mercado Livre não aceita no programa de afiliados saíram da fila e não voltam mais.`);
if (falhas.length) relatorio.push('', `**Não aprovados (${falhas.length}):**`, ...falhas.slice(0, 60), falhas.length > 60 ? `- … e mais ${falhas.length - 60}` : '');
fim(ok.length || !falhas.length || !codigos.length ? 0 : 1);
