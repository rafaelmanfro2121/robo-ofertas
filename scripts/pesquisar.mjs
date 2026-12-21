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
// Para mais vendido de categoria VIZINHA (não a da própria busca) o critério é mais duro: todas as palavras.
// Medido em 21/12/2026: com metade das palavras entrava luva descartável por "luva academia" e cabo de rede
// por "cabo displayport"; com todas, só fica o que é da busca.
export function combinaTudo(titulo, termo) {
  const busca = [...new Set(palavras(termo))];
  if (!busca.length) return false;
  const nome = new Set(palavras(titulo));
  return busca.every((w) => nome.has(w));
}

// ── coleta de uma busca ─────────────────────────────────────────────────
// O que a API libera para uma aplicação como a nossa (testado em 20/12/2026):
//   ✔ /highlights (mais vendidos da categoria), /products/search (catálogo), /products/{id} (nome, fotos, ficha),
//     /sites/MLB/domain_discovery (de que tipo é a busca)
//   ✘ preço e anúncios (/items, /products/{id}/items, /sites/MLB/search, /reviews): 403 para qualquer aplicação.
// Por isso a pesquisa escolhe O PRODUTO (mais vendido, do tipo certo, ativo, com foto); o PREÇO vem do link meli.la
// na aprovação (receber-links.mjs) e, depois, todo dia pelo robô de preços de cada app.
// Medido em 21/12/2026 com os links aprovados: dos MAIS VENDIDOS, quase todos o Gerador aceita no programa de
// afiliados (671 aprovados); dos que vinham só da busca no catálogo, quase nenhum (51, e a maior parte recusada).
// Por isso a fila é feita só de mais vendidos: os da categoria de cada busca e, para render mais, os das
// categorias vizinhas (irmãs e as de cima), que só entram se o nome tiver todas as palavras de alguma busca.
function produtoDaApi(p, meta) {
  const bb = p.buy_box_winner; // quase sempre vazio para aplicações; se vier, aproveita
  return {
    mlb: p.id, itemId: (bb && bb.item_id) || null, url: p.permalink || `https://www.mercadolivre.com.br/p/${p.id}`, titulo: p.name,
    preco: (bb && bb.price) || null, precoDe: (bb && bb.original_price) || null,
    imagem: (p.pictures && p.pictures[0] && (p.pictures[0].secure_url || p.pictures[0].url)) || null,
    freteGratis: !!(bb && bb.shipping && bb.shipping.free_shipping), lojaOficial: !!(bb && bb.official_store_id),
    novo: true, ativo: true, origem: 'mais-vendidos', fonte: meta.fonte, posicao: meta.posicao,
    resumoCatalogo: (p.short_description && p.short_description.content) || null,
  };
}

export async function coletarApp(api, buscas, { conhecidos = new Set(), aoLer = () => {} } = {}) {
  // categorias: as das buscas (próprias) e, de cada uma, a de cima, as irmãs e a de dois níveis acima
  const fontes = new Map();
  for (const b of buscas) fontes.set(b.categoriaML, 'propria');
  const vistas = new Set();
  for (const b of buscas) {
    if (vistas.has(b.categoriaML)) continue; vistas.add(b.categoriaML);
    const c = await api.get(`/categories/${b.categoriaML}`); const cam = (c && c.path_from_root) || [];
    const pai = cam[cam.length - 2]; const avo = cam[cam.length - 3];
    if (pai) {
      if (!fontes.has(pai.id)) fontes.set(pai.id, 'vizinha');
      const cp = await api.get(`/categories/${pai.id}`);
      for (const k of (cp && cp.children_categories) || []) if (!fontes.has(k.id)) fontes.set(k.id, 'vizinha');
    }
    if (avo && !fontes.has(avo.id)) fontes.set(avo.id, 'vizinha');
  }
  const saida = []; const abertos = new Set();
  for (const [cat, fonte] of fontes) {
    const h = await api.get(`/highlights/MLB/category/${cat}`);
    let lidos = 0;
    for (const c of (h && h.content) || []) {
      if (c.type !== 'PRODUCT') continue; // ITEM e USER_PRODUCT só abrem com acesso de vendedor
      if (abertos.has(c.id) || conhecidos.has(c.id)) continue;
      abertos.add(c.id);
      const p = await api.get(`/products/${c.id}`);
      if (!p || !p.name || (p.status && p.status !== 'active')) continue;
      // de qual busca é: na categoria própria, metade das palavras (como sempre foi); na vizinha, todas
      const b = fonte === 'propria'
        ? buscas.find((x) => x.categoriaML === cat && combina(p.name, x.termo))
        : buscas.find((x) => combinaTudo(p.name, x.termo));
      if (!b) continue;
      saida.push({ produto: produtoDaApi(p, { fonte, posicao: c.position || null }), busca: b });
      lidos++;
    }
    aoLer(cat, fonte, lidos);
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
  // quem veio só da busca no catálogo sai: o Gerador recusa quase todos no programa (medido em 21/12/2026)
  for (const i of filaAtual) if (!jaAprovado.has(i.mlb) && i.origem !== 'catalogo') porMlb.set(i.mlb, i);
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
    const aprovadosApp = lerJson(`aprovados/${id}.json`, []); const recusadosApp = lerJson(`recusados/${id}.json`, []);
    const conhecidos = new Set([...aprovadosApp.map((a) => a.mlb), ...recusadosApp]);
    let lista = [];
    try { lista = await coletarApp(api, n.buscas.slice(0, limite), { conhecidos, aoLer: (cat, fonte, k) => k && console.log(`  ${id} / ${cat} (${fonte}): ${k}`) }); }
    catch (e) { console.log(`  ${id}: ${e.message}`); }
    for (const { produto: p, busca: b } of lista) {
      if (!aceitavel(p, n.proibidas || [])) continue;
      p.categoria = b.categoria; p.busca = b.termo; p.categoriaML = b.categoriaML; p.nomeCategoriaML = b.nomeCategoriaML || null;
      p.nota = nota(p, comissoes[b.categoriaML]);
      p.motivo = motivo(p);
      novos.push(p);
    }
    const filaAtual = (lerJson(`fila/${id}.json`, { itens: [] }).itens) || [];
    // palavra proibida nova também limpa o que já estava na fila
    const proib = (n.proibidas || []).map((x) => x.toLowerCase());
    filaAtual.splice(0, filaAtual.length, ...filaAtual.filter((i) => !proib.some((x) => String(i.titulo || "").toLowerCase().includes(x))));
    const itens = montarFila({ filaAtual, novos, aprovados: [...aprovadosApp, ...recusadosApp.map((mlb) => ({ mlb }))], maxFila: n.maxFila || 400 });
    gravarJson(`fila/${id}.json`, { gerado: hoje(), itens });
    status.porApp[id] = { candidatos: novos.length, fila: itens.length, quando: new Date().toISOString() };
    console.log(`${apps[id].nome}: ${novos.length} candidatos bons, fila com ${itens.length}`);
  }
  status.ml = { conectado: true, mensagem: 'Conectado', quando: new Date().toISOString(), chamadas: api.stats.chamadas, errosApi: api.stats.erros };
  gravarJson('status.json', status);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
