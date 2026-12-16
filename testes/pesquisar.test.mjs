// Teste do motor de pesquisa com respostas simuladas da API do Mercado Livre.
// node testes/pesquisar.test.mjs
import assert from 'node:assert/strict';
import { criarApi, coletar, aceitavel, nota, motivo, montarFila } from '../scripts/pesquisar.mjs';

const resp = (status, json) => ({ ok: status < 400, status, json: async () => json });
const chamadas = [];
const fakeFetch = async (url, opt = {}) => {
  const u = url.replace('https://api.mercadolibre.com', ''); chamadas.push(u);
  if (u === '/oauth/token') return resp(200, { access_token: 'TOKEN-TESTE' });
  assert.equal(opt.headers.Authorization, 'Bearer TOKEN-TESTE', 'toda chamada leva o token');
  if (u.startsWith('/highlights/MLB/category/MLB11617')) return resp(200, { content: [
    { id: 'MLB100', type: 'PRODUCT', position: 1 }, { id: 'MLB200', type: 'PRODUCT', position: 2 }, { id: 'MLB5000', type: 'ITEM', position: 3 } ] });
  if (u.startsWith('/products/search')) return resp(200, { results: [{ id: 'MLB100' }, { id: 'MLB300' }] });
  if (u.startsWith('/sites/MLB/search')) return resp(403, { message: 'forbidden' });
  if (u === '/products/MLB100') return resp(200, { id: 'MLB100', name: 'Balança Bioimpedância Boa', permalink: 'https://www.mercadolivre.com.br/balanca/p/MLB100', pictures: [{ url: 'https://http2.mlstatic.com/a.jpg' }],
    buy_box_winner: { item_id: 'MLB9100', price: 60, original_price: 120, shipping: { free_shipping: true }, official_store_id: 77 } });
  if (u === '/products/MLB200') return resp(200, { id: 'MLB200', name: 'Balança Ruim', pictures: [], buy_box_winner: null });
  if (u.startsWith('/products/MLB200/items')) return resp(200, { results: [{ item_id: 'MLB9200', price: 50, condition: 'new', shipping: {} }] });
  if (u === '/products/MLB300') return resp(200, { id: 'MLB300', name: 'Balança Usado Seminova', pictures: [], buy_box_winner: { item_id: 'MLB9300', price: 40 } });
  if (u.startsWith('/items?ids=')) return resp(200, [{ code: 200, body: { id: 'MLB5000', title: 'Balança Riscado Falso', price: 80, original_price: 70, permalink: 'https://produto.mercadolivre.com.br/MLB-5000', condition: 'new', status: 'active', shipping: { free_shipping: false } } }]);
  if (u === '/reviews/item/MLB9100') return resp(200, { rating_average: 4.8, paging: { total: 1500 } });
  if (u === '/reviews/item/MLB9200') return resp(200, { rating_average: 3.9, paging: { total: 50 } });
  if (u === '/reviews/item/MLB5000') return resp(200, { rating_average: 4.6, paging: { total: 30 } });
  if (u === '/reviews/item/MLB9300') return resp(200, { rating_average: 4.9, paging: { total: 5 } });
  return resp(404, {});
};

const api = criarApi({ fetchFn: fakeFetch, clientId: 'id', clientSecret: 'segredo', pausa: 0 });
await api.entrar();
const lista = await coletar(api, { termo: 'balanca bioimpedancia', categoriaML: 'MLB11617', categoria: 'Balanças' });
const porId = Object.fromEntries(lista.map((p) => [p.mlb, p]));
assert.equal(lista.length, 4, 'coletou os 4 candidatos (sem repetir o MLB100 que veio de duas fontes)');
assert.equal(porId.MLB100.origem, 'mais-vendidos');
assert.equal(porId.MLB100.posicao, 1);
assert.equal(porId.MLB100.preco, 60); assert.equal(porId.MLB100.precoDe, 120);
assert.equal(porId.MLB200.preco, 50, 'sem vencedor da compra, usa o anúncio mais barato');
assert.equal(api.stats.erros['403 /sites/MLB/search'], 1, 'busca comum bloqueada é anotada, não derruba a pesquisa');

const proibidas = ['usado', 'seminovo'];
assert.equal(aceitavel({ ...porId.MLB100 }, proibidas), true, 'produto bom passa');
assert.equal(aceitavel({ ...porId.MLB200 }, proibidas), false, '3,9★ com 50 avaliações é barrado');
assert.equal(aceitavel({ ...porId.MLB300 }, proibidas), false, 'palavra proibida barra');
const falso = { ...porId.MLB5000 }; assert.equal(aceitavel(falso, proibidas), true);
assert.equal(falso.precoDe, null, 'preço riscado menor que o atual é desconto falso: zerado');

const n100 = nota(porId.MLB100, null);
const nFalso = nota(falso, null);
assert.ok(n100 > nFalso, `o bom (${n100}) tem nota maior que o sem desconto (${nFalso})`);
assert.ok(nota(porId.MLB100, 16) > nota(porId.MLB100, 4), 'comissão maior, nota maior');
assert.equal(motivo(porId.MLB100), '4,8★ (1.500) · -50% · 1º mais vendido · frete grátis · loja oficial');

// fila: produto bom fica, o que piorou sai, aprovado não volta
const fila = montarFila({
  filaAtual: [ { mlb: 'MLBVELHO', nota: 70, titulo: 'já estava e é bom', desde: '2026-12-01' }, { mlb: 'MLBRUIM', nota: 30, titulo: 'piorou' }, { mlb: 'MLB100', nota: 50, desde: '2026-12-10' } ],
  novos: [ { ...porId.MLB100, nota: n100 }, { ...falso, nota: nFalso }, { mlb: 'MLBAPROV', nota: 99 } ],
  aprovados: [ { mlb: 'MLBAPROV' } ], maxFila: 10,
});
const ids = fila.map((i) => i.mlb);
assert.ok(ids.includes('MLBVELHO'), 'produto bom que já estava fica');
assert.ok(!ids.includes('MLBRUIM'), 'produto que piorou sai');
assert.ok(!ids.includes('MLBAPROV'), 'aprovado não volta para a fila');
assert.equal(fila.find((i) => i.mlb === 'MLB100').desde, '2026-12-10', 'mantém a data em que entrou');
assert.equal(fila.find((i) => i.mlb === 'MLB100').nota, n100, 'atualiza a nota com os dados de hoje');
assert.deepEqual(ids, [...fila].sort((a, b) => b.nota - a.nota).map((i) => i.mlb), 'ordenada pela nota');
console.log(`OK: ${lista.length} candidatos, notas ${n100} e ${nFalso}, fila ${ids.join(', ')}, ${api.stats.chamadas} chamadas`);
