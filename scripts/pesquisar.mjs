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
  const fP = Math.min(1, desc / 0.5);
  // chance de venda: avaliação (4,0 → 0; 5,0 → 1), quantidade de avaliações, frete grátis, loja oficial, ranking
  const fNota = p.avaliacao ? Math.max(0, Math.min(1, (p.avaliacao - 4) / 1)) : 0.4;
  const fQtd = Math.min(1, Math.log10((p.avaliacoes || 0) + 1) / 3); // 1000 avaliações = nota cheia
  const fRank = p.posicao ? Math.max(0, 1 - (p.posicao - 1) / 20) : 0;
  const fV = 0.45 * fNota + 0.25 * fQtd + 0.1 * (p.freteGratis ? 1 : 0) + 0.1 * (p.lojaOficial ? 1 : 0) + 0.1 * fRank;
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

// ── coleta de uma busca ─────────────────────────────────────────────────
export async function coletar(api, busca, porBusca = 15) {
  const ids = new Map(); // id -> { tipo, origem, posicao }
  const destaque = await api.get(`/highlights/MLB/category/${busca.categoriaML}`);
  for (const c of (destaque && destaque.content) || []) {
    if (ids.size >= porBusca) break;
    ids.set(c.id, { tipo: c.type === 'ITEM' ? 'item' : 'produto', origem: 'mais-vendidos', posicao: c.position || null });
  }
  const cat = await api.get(`/products/search?status=active&site_id=MLB&q=${encodeURIComponent(busca.termo)}&limit=${porBusca}`);
  for (const c of (cat && cat.results) || []) if (!ids.has(c.id)) ids.set(c.id, { tipo: 'produto', origem: 'catalogo' });
  const comum = await api.get(`/sites/MLB/search?q=${encodeURIComponent(busca.termo)}&category=${busca.categoriaML}&limit=${porBusca}`);
  for (const c of (comum && comum.results) || []) {
    const id = c.catalog_product_id || c.id;
    if (!ids.has(id)) ids.set(id, { tipo: c.catalog_product_id ? 'produto' : 'item', origem: 'busca' });
  }

  const saida = [];
  // itens soltos: em lotes de 20 (multiget)
  const itens = [...ids].filter(([, v]) => v.tipo === 'item').map(([k]) => k);
  for (let i = 0; i < itens.length; i += 20) {
    const lote = await api.get(`/items?ids=${itens.slice(i, i + 20).join(',')}`);
    for (const e of lote || []) {
      const b = e && e.code === 200 && e.body; if (!b) continue;
      const meta = ids.get(b.id);
      saida.push({
        mlb: b.catalog_product_id || b.id, itemId: b.id, url: b.permalink, titulo: b.title,
        preco: b.price, precoDe: b.original_price || null, imagem: (b.pictures && b.pictures[0] && (b.pictures[0].secure_url || b.pictures[0].url)) || b.thumbnail || null,
        freteGratis: !!(b.shipping && b.shipping.free_shipping), lojaOficial: !!b.official_store_id,
        novo: b.condition ? b.condition === 'new' : true, ativo: b.status ? b.status === 'active' : true,
        origem: meta.origem, posicao: meta.posicao || null,
      });
    }
  }
  // produtos de catálogo: o vencedor da compra (buy box) dá preço, frete e o anúncio
  for (const [id, meta] of ids) {
    if (meta.tipo !== 'produto') continue;
    const p = await api.get(`/products/${id}`);
    if (!p || p.status === 'inactive') continue;
    let bb = p.buy_box_winner;
    if (!bb) {
      const r = await api.get(`/products/${id}/items?limit=5`);
      bb = ((r && r.results) || []).filter((x) => !x.condition || x.condition === 'new').sort((a, b) => a.price - b.price)[0];
    }
    if (!bb) continue;
    saida.push({
      mlb: p.id, itemId: bb.item_id || null, url: p.permalink || `https://www.mercadolivre.com.br/p/${p.id}`, titulo: p.name,
      preco: bb.price, precoDe: bb.original_price || null,
      imagem: (p.pictures && p.pictures[0] && p.pictures[0].url) || null,
      freteGratis: !!(bb.shipping && bb.shipping.free_shipping), lojaOficial: !!bb.official_store_id,
      novo: !bb.condition || bb.condition === 'new', ativo: true,
      origem: meta.origem, posicao: meta.posicao || null,
      resumoCatalogo: (p.short_description && p.short_description.content) || null,
    });
  }
  // avaliações do anúncio
  for (const s of saida) {
    if (!s.itemId) continue;
    const rv = await api.get(`/reviews/item/${s.itemId}`);
    if (rv) { s.avaliacao = rv.rating_average || null; s.avaliacoes = (rv.paging && rv.paging.total) || 0; }
  }
  return saida;
}

// ── filtro + fila ───────────────────────────────────────────────────────
export function aceitavel(p, proibidas) {
  if (!p.ativo || !p.novo || !p.preco || p.preco <= 0 || !p.url || !p.titulo) return false;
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
    const itens = montarFila({ filaAtual, novos, aprovados: lerJson(`aprovados/${id}.json`, []), maxFila: n.maxFila || 400 });
    gravarJson(`fila/${id}.json`, { gerado: hoje(), itens });
    status.porApp[id] = { candidatos: novos.length, fila: itens.length, quando: new Date().toISOString() };
    console.log(`${apps[id].nome}: ${novos.length} candidatos bons, fila com ${itens.length}`);
  }
  status.ml = { conectado: true, mensagem: 'Conectado', quando: new Date().toISOString(), chamadas: api.stats.chamadas, errosApi: api.stats.erros };
  gravarJson('status.json', status);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
