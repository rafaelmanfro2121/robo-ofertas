// Pesquisa diária de produtos por nicho, pela API OFICIAL do Mercado Livre (aplicação "Robo Ofertas").
//
// Para cada app (apps.json) e cada busca do nicho (nichos.json):
//   1. junta candidatos: mais vendidos da categoria (/highlights) + busca no catálogo (/products/search)
//      + busca comum (/sites/MLB/search, quando a aplicação tiver acesso);
//   2. lê preço, preço riscado, foto, frete, loja oficial e avaliações de cada um;
//   3. dá uma nota de 0 a 100 (comissão, preço/desconto real, chance de venda, encaixe no nicho);
//   4. atualiza a fila do app: PRODUTO BOM FICA (quem já está e continua bom não sai), entra o que
//      for melhor, sai o que piorou ou saiu do ar. Nada que já foi aprovado volta para a fila.
//
// Sem as chaves (secrets ML_CLIENT_ID e ML_CLIENT_SECRET) não faz nada: só registra em status.json.
// Uso: node scripts/pesquisar.mjs [--app lumia] [--limite 5]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.mercadolibre.com';
const lerJson = (p, padrao) => { try { return JSON.parse(fs.readFileSync(path.join(RAIZ, p), 'utf8')); } catch { return padrao; } };
const gravarJson = (p, v) => fs.writeFileSync(path.join(RAIZ, p), JSON.stringify(v, null, 2) + '\n');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const hoje = () => new Date().toISOString().slice(0, 10);
const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };

// ── nota ────────────────────────────────────────────────────────────────
// Pesos: comissão 35, preço 25, chance de venda 25, encaixe no nicho 15.
export function nota(p, comissaoPct) {
  // comissão: 0% → 0, 16% ou mais → 1. Sem tabela da categoria, fica neutra (0,5) para não decidir no chute.
  const fC = comissaoPct == null ? 0.5 : Math.min(1, comissaoPct / 16);
  // preço: desconto real (preço riscado de verdade maior que o atual), até 50% vale nota cheia
  const desc = p.precoDe && p.preco && p.precoDe > p.preco ? (p.precoDe - p.preco) / p.precoDe : 0;
  const fP = p.preco == null ? 0.5 : Math.min(1, desc / 0.5); // sem preço ainda: neutro (conferido no link)
  // chance de venda: avaliação (4,0 → 0; 5,0 → 1), quantidade de avaliações, frete grátis, loja oficial, ranking
  const fNota = p.avaliacao ? Math.max(0, Math.min(1, (p.avaliacao - 4) / 1)) : 0.4;
  const fQtd = Math.min(1, Math.log10((p.avaliacoes || 0) + 1) / 3); // 1000 avaliações = nota cheia
  const fRank = p.posicao ? Math.max(0, 1 - (p.posicao - 1) / 20) : 0;
  const semAnuncio = p.preco == null && p.avaliacao == null; // a API não mostrou anúncio: vale o ranking
  const fV = semAnuncio ? 0.3 + 0.7 * fRank
    : 0.45 * fNota + 0.25 * fQtd + 0.1 * (p.freteGratis ? 1 : 0) + 0.1 * (p.lojaOficial ? 1 : 0) + 0.1 * fRank;
  const fN = p.origem === 'mais-vendidos' ? 1 : 0.8;
  return Math.round(100 * (0.35 * fC + 0.25 * fP + 0.25 * fV + 0.15 * fN));
}

export function motivo(p) {
  const partes = [];
  if (p.avaliacao) partes.push(`${p.avaliacao.toFixed(1).replace('.', ',')}★${p.avaliacoes ? ` (${p.avaliacoes.toLocaleString('pt-BR')})` : ''}`);
  if (p.precoDe && p.preco && p.precoDe > p.preco) partes.push(`-${Math.round((1 - p.preco / p.precoDe) * 100)}%`);
  if (p.posicao) partes.push(`${p.posicao}º mais vendido`);
  if (p.freteGratis) partes.push('frete grátis');
  if (p.lojaOficial) partes.push('loja oficial');
  return partes.join(' · ');
}

// ── API ─────────────────────────────────────────────────────────────────
export function criarApi({ fetchFn = fetch, clientId, clientSecret, pausa = 120 }) {
  let token = null;
  const stats = { chamadas: 0, erros: {} };
  async function entrar() {
    const corpo = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret });
    const r = await fetchFn(`${API}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: corpo });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error(`login na API recusado (${r.status}${j.message ? ': ' + j.message : ''})`);
    token = j.access_token;
  }
  async function get(caminho) {
    for (let t = 0; t < 4; t++) {
      stats.chamadas++;
      const r = await fetchFn(API + caminho, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
      if (r.status === 401 && t === 0) { await entrar(); continue; }
      if (r.status === 429 || r.status >= 500) { await espera(2000 * (t + 1)); continue; }
      await espera(pausa);
      const j = await r.json().catch(() => null);
      if (!r.ok) { const k = caminho.split('?')[0].replace(/MLB\d+/g, '{id}'); stats.erros[`${r.status} ${k}`] = (stats.erros[`${r.status} ${k}`] || 0) + 1; return null; }
      return j;
    }
    return null;
  }
  return { entrar, get, stats };
}

// ── o nome combina com a busca? ─────────────────────────────────────────
// A lista de mais vendidos é da categoria inteira do Mercado Livre e às vezes traz coisa fora do tema
// (elástico de costura na categoria de elásticos, fone comum na de headsets). Do mais vendido só entra
// o que tiver no nome pelo menos metade das palavras da busca.
const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'para', 'com', 'e', 'em', 'kit']);
const palavras = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !VAZIAS.has(w)).map((w) => w.replace(/s$/, ''));
export function combina(titulo, termo) {
  const busca = [...new Set(palavras(termo))];
  if (!busca.length) return true;
  const nome = new Set(palavras(titulo));
  const achou = busca.filter((w) => nome.has(w)).length;
  return achou >= Math.ceil(busca.length / 2);
}

// ── coleta de uma busca ─────────────────────────────────────────────────
// O que a API libera para uma aplicação como a nossa (testado em 20/12/2026):
//   ✔ /highlights (mais vendidos da categoria), /products/search (catálogo), /products/{id} (nome, fotos, ficha),
//     /sites/MLB/domain_discovery (de que tipo é a busca)
//   ✘ preço e anúncios (/items, /products/{id}/items, /sites/MLB/search, /reviews): 403 para qualquer aplicação.
// Por isso a pesquisa escolhe O PRODUTO (mais vendido, do tipo certo, ativo, com foto); o PREÇO vem do link meli.la
// na aprovação (receber-links.mjs) e, depois, todo dia pelo robô de preços de cada app.
export async function coletar(api, busca, { maisVendidos = 20, catalogo = 30 } = {}) {
  const ids = new Map(); // id -> { origem, posicao }
  const destaque = await api.get(`/highlights/MLB/category/${busca.categoriaML}`);
  for (const c of (destaque && destaque.content) || []) {
    if (c.type !== 'PRODUCT') continue; // ITEM e USER_PRODUCT só abrem com acesso de vendedor
    if ([...ids.values()].filter((v) => v.origem === 'mais-vendidos').length >= maisVendidos) break;
    ids.set(c.id, { origem: 'mais-vendidos', posicao: c.position || null });
  }
  // tipo da busca (ex.: "mouse gamer" → MLB-COMPUTER_MICE): o que vier de outro tipo no catálogo é descartado
  const dominios = new Set((((await api.get(`/sites/MLB/domain_discovery/search?q=${encodeURIComponent(busca.termo)}`)) || []).slice(0, 2)).map((d) => d.domain_id));
  const cat = await api.get(`/products/search?status=active&site_id=MLB&q=${encodeURIComponent(busca.termo)}&limit=${catalogo}`);
  for (const c of (cat && cat.results) || []) {
    if (ids.has(c.id)) continue;
    if (dominios.size && c.domain_id && !dominios.has(c.domain_id)) continue;
    ids.set(c.id, { origem: 'catalogo', posicao: null });
  }

  const saida = [];
  for (const [id, meta] of ids) {
    const p = await api.get(`/products/${id}`);
    if (!p || (p.status && p.status !== 'active')) continue;
    if (meta.origem === 'mais-vendidos' && !combina(p.name, busca.termo)) continue;
    const bb = p.buy_box_winner; // quase sempre vazio para aplicações; se vier, aproveita
    saida.push({
      mlb: p.id, itemId: (bb && bb.item_id) || null, url: p.permalink || `https://www.mercadolivre.com.br/p/${p.id}`, titulo: p.name,
      preco: (bb && bb.price) || null, precoDe: (bb && bb.original_price) || null,
      imagem: (p.pictures && p.pictures[0] && (p.pictures[0].secure_url || p.pictures[0].url)) || null,
      freteGratis: !!(bb && bb.shipping && bb.shipping.free_shipping), lojaOficial: !!(bb && bb.official_store_id),
      novo: true, ativo: true, origem: meta.origem, posicao: meta.posicao,
      resumoCatalogo: (p.short_description && p.short_description.content) || null,
    });
  }
  return saida;
}

// ── filtro + fila ───────────────────────────────────────────────────────
export function aceitavel(p, proibidas) {
  if (!p.ativo || !p.novo || !p.url || !p.titulo || !p.imagem) return false;
  if (p.preco != null && !(p.preco > 0)) return false;
  const t = p.titulo.toLowerCase();
  if (proibidas.some((x) => t.includes(x.toLowerCase()))) return false;
  if (p.avaliacoes >= 10 && p.avaliacao && p.avaliacao < 4.3) return false; // muita gente avaliou e não gostou
  if (p.precoDe && p.precoDe <= p.preco) p.precoDe = null; // riscado falso não vale como desconto
  return true;
}

const NOTA_MINIMA = 45; // abaixo disso sai da fila (produto bom fica; produto que piorou sai)

export function montarFila({ filaAtual, novos, aprovados, maxFila }) {
  const jaAprovado = new Set(aprovados.flatMap((a) => [a.mlb, a.itemId].filter(Boolean)));
  const porMlb = new Map();
  // quem já estava na fila continua (com os dados de hoje, se apareceu de novo)
  for (const i of filaAtual) if (!jaAprovado.has(i.mlb)) porMlb.set(i.mlb, i);
  for (const n of novos) {
    if (jaAprovado.has(n.mlb) || (n.itemId && jaAprovado.has(n.itemId))) continue;
    const antes = porMlb.get(n.mlb);
    porMlb.set(n.mlb, antes ? { ...antes, ...n, desde: antes.desde || hoje() } : { ...n, desde: hoje() });
  }
  return [...porMlb.values()]
    .filter((i) => i.nota >= NOTA_MINIMA)
    .sort((a, b) => b.nota - a.nota)
    .slice(0, maxFila);
}

// ── principal ───────────────────────────────────────────────────────────
async function principal() {
  const status = lerJson('status.json', {});
  const clientId = process.env.ML_CLIENT_ID; const clientSecret = process.env.ML_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    status.ml = { conectado: false, mensagem: 'Faltam as chaves do Mercado Livre no cofre do GitHub.', quando: new Date().toISOString() };
    gravarJson('status.json', status); console.log(status.ml.mensagem); return;
  }
  const api = criarApi({ clientId, clientSecret });
  try { await api.entrar(); }
  catch (e) {
    status.ml = { conectado: false, mensagem: `O Mercado Livre recusou as chaves: ${e.message}. Confira se a aplicação já foi aprovada e se as chaves foram coladas certas.`, quando: new Date().toISOString() };
    gravarJson('status.json', status); console.log(status.ml.mensagem); process.exitCode = 1; return;
  }
  const apps = lerJson('apps.json', {}); const nichos = lerJson('nichos.json', {});
  const comissoes = (lerJson('comissoes.json', {}).porCategoriaML) || {};
  const soApp = arg('--app'); const limite = Number(arg('--limite')) || Infinity;
  status.porApp = status.porApp || {};
  for (const id of Object.keys(apps)) {
    if (soApp && id !== soApp) continue;
    const n = nichos[id]; if (!n) continue;
    const novos = [];
    for (const b of n.buscas.slice(0, limite)) {
      let lista = [];
      try { lista = await coletar(api, b); } catch (e) { console.log(`  ${id} / ${b.termo}: ${e.message}`); }
      for (const p of lista) {
        if (!aceitavel(p, n.proibidas || [])) continue;
        p.categoria = b.categoria; p.busca = b.termo; p.categoriaML = b.categoriaML; p.nomeCategoriaML = b.nomeCategoriaML || null;
        p.nota = nota(p, comissoes[b.categoriaML]);
        p.motivo = motivo(p);
        novos.push(p);
      }
      console.log(`  ${id} / ${b.termo}: ${lista.length} lidos`);
    }
    const filaAtual = (lerJson(`fila/${id}.json`, { itens: [] }).itens) || [];
    const itens = montarFila({ filaAtual, novos, aprovados: [...lerJson(`aprovados/${id}.json`, []), ...lerJson(`recusados/${id}.json`, []).map((mlb) => ({ mlb }))], maxFila: n.maxFila || 400 });
    gravarJson(`fila/${id}.json`, { gerado: hoje(), itens });
    status.porApp[id] = { candidatos: novos.length, fila: itens.length, quando: new Date().toISOString() };
    console.log(`${apps[id].nome}: ${novos.length} candidatos bons, fila com ${itens.length}`);
  }
  status.ml = { conectado: true, mensagem: 'Conectado', quando: new Date().toISOString(), chamadas: api.stats.chamadas, errosApi: api.stats.erros };
  gravarJson('status.json', status);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
