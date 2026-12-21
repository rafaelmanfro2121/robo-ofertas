// Teste do motor de pesquisa com respostas simuladas iguais às da API real do Mercado Livre
// (20/12/2026: catálogo e mais vendidos liberados; preço, anúncios e avaliações bloqueados com 403).
// node testes/pesquisar.test.mjs
import assert from 'node:assert/strict';
import { criarApi, coletarApp, aceitavel, nota, motivo, montarFila, combina, combinaTudo } from '../scripts/pesquisar.mjs';

const resp = (status, json) => ({ ok: status < 400, status, json: async () => json });
const chamadas = [];
const fakeFetch = async (url, opt = {}) => {
  const u = url.replace('https://api.mercadolibre.com', ''); chamadas.push(u);
  if (u === '/oauth/token') return resp(200, { access_token: 'TOKEN-TESTE' });
  assert.equal(opt.headers.Authorization, 'Bearer TOKEN-TESTE', 'toda chamada leva o token');
  if (u.startsWith('/highlights/MLB/category/MLB1714')) return resp(200, { content: [
    { id: 'MLB100', type: 'PRODUCT', position: 1 }, { id: 'MLBU999', type: 'USER_PRODUCT', position: 2 },
    { id: 'MLB5000', type: 'ITEM', position: 3 }, { id: 'MLB200', type: 'PRODUCT', position: 4 } ] });
  // árvore: Informática (MLB1648) > Periféricos (MLB454379) > Mouses (MLB1714) e a irmã Teclados (MLB418448)
  if (u === '/categories/MLB1714') return resp(200, { id: 'MLB1714', path_from_root: [{ id: 'MLB1648' }, { id: 'MLB454379' }, { id: 'MLB1714' }] });
  if (u === '/categories/MLB454379') return resp(200, { id: 'MLB454379', children_categories: [{ id: 'MLB1714' }, { id: 'MLB418448' }] });
  if (u.startsWith('/highlights/MLB/category/MLB418448')) return resp(200, { content: [
    { id: 'MLB300', type: 'PRODUCT', position: 1 }, { id: 'MLB600', type: 'PRODUCT', position: 2 }, { id: 'MLB700', type: 'PRODUCT', position: 3 } ] });
  if (u.startsWith('/highlights/MLB/category/MLB454379')) return resp(200, { content: [{ id: 'MLB500', type: 'PRODUCT', position: 1 }, { id: 'MLB100', type: 'PRODUCT', position: 2 }] });
  if (u.startsWith('/highlights/MLB/category/MLB1648')) return resp(200, { content: [{ id: 'MLBAPROV', type: 'PRODUCT', position: 1 }] });
  if (u.startsWith('/products/search') || u.startsWith('/sites/MLB/domain_discovery')) throw new Error('não usa mais a busca no catálogo');
  if (u === '/products/MLB600') return resp(200, { id: 'MLB600', status: 'active', name: 'Kit Teclado e Mouse Sem Fio', pictures: [{ url: 'x' }] });
  if (u === '/products/MLB700') return resp(200, { id: 'MLB700', status: 'active', name: 'Mouse Gamer RGB 7200 DPI', pictures: [{ url: 'https://http2.mlstatic.com/c.jpg' }] });
  if (u === '/products/MLBAPROV') throw new Error('produto já aprovado não é aberto de novo');
  if (u === '/products/MLB100') return resp(200, { id: 'MLB100', status: 'active', name: 'Mouse Gamer Bom', permalink: '', pictures: [{ url: 'https://http2.mlstatic.com/a.jpg' }], buy_box_winner: null });
  if (u === '/products/MLB200') return resp(200, { id: 'MLB200', status: 'active', name: 'Mouse Gamer Usado', permalink: '', pictures: [{ url: 'https://http2.mlstatic.com/b.jpg' }], buy_box_winner: null });
  if (u === '/products/MLB300') return resp(200, { id: 'MLB300', status: 'active', name: 'Mouse Gamer Sem Foto', pictures: [] });
  if (u === '/products/MLB500') return resp(200, { id: 'MLB500', status: 'inactive', name: 'Mouse fora do ar', pictures: [{ url: 'x' }] });
  return resp(403, { message: 'forbidden' }); // preço, anúncios, avaliações, user products
};

const api = criarApi({ fetchFn: fakeFetch, clientId: 'id', clientSecret: 'segredo', pausa: 0 });
await api.entrar();
const buscas = [{ termo: 'mouse gamer', categoriaML: 'MLB1714', categoria: 'Mouses' }];
const coletados = await coletarApp(api, buscas, { conhecidos: new Set(['MLBAPROV']) });
const lista = coletados.map((x) => x.produto);
const porId = Object.fromEntries(lista.map((p) => [p.mlb, p]));
assert.deepEqual(Object.keys(porId).sort(), ['MLB100', 'MLB200', 'MLB300', 'MLB700'], 'só mais vendidos ativos e do tema, da categoria e das vizinhas');
assert.ok(!porId.MLB600, 'na vizinha, kit de teclado com "mouse" mas sem "gamer" não entra (precisa de todas as palavras)');
assert.equal(porId.MLB700.fonte, 'vizinha'); assert.equal(porId.MLB100.fonte, 'propria');
assert.ok(coletados.every((x) => x.busca === buscas[0]), 'cada produto sabe de qual busca veio');
assert.equal(chamadas.filter((c) => c === '/products/MLB100').length, 1, 'produto que aparece em duas listas é aberto uma vez só');
assert.ok(!chamadas.some((c) => c.includes('MLBU999') || c.startsWith('/items') || c.includes('/reviews') || c.startsWith('/sites/MLB/search')), 'não gasta chamadas no que a API bloqueia');
assert.equal(porId.MLB100.origem, 'mais-vendidos'); assert.equal(porId.MLB100.posicao, 1);
assert.equal(porId.MLB100.url, 'https://www.mercadolivre.com.br/p/MLB100', 'sem permalink, usa a página do produto');
assert.equal(porId.MLB100.preco, null, 'preço fica para o link meli.la');

const proibidas = ['usado', 'seminovo'];
assert.equal(aceitavel({ ...porId.MLB100 }, proibidas), true, 'produto bom sem preço ainda passa');
assert.equal(aceitavel({ ...porId.MLB200 }, proibidas), false, 'palavra proibida barra');
assert.equal(aceitavel({ ...porId.MLB300 }, proibidas), false, 'sem foto não entra na loja');
assert.equal(aceitavel({ ...porId.MLB100, preco: 0 }, proibidas), false, 'preço informado e inválido barra');
const falso = { ...porId.MLB100, preco: 80, precoDe: 70 }; assert.equal(aceitavel(falso, proibidas), true);
assert.equal(falso.precoDe, null, 'preço riscado menor que o atual é desconto falso: zerado');

const n1 = nota(porId.MLB100, null);
const nCat = nota({ ...porId.MLB100, origem: 'catalogo', posicao: null }, null);
const n20 = nota({ ...porId.MLB100, posicao: 20 }, null);
assert.ok(n1 > n20 && n20 > nCat, `1º mais vendido (${n1}) > 20º (${n20}) > só catálogo (${nCat})`);
assert.ok(nCat >= 45, `produto do catálogo do tipo certo entra na fila (${nCat})`);
assert.ok(nota(porId.MLB100, 16) > nota(porId.MLB100, 4), 'comissão maior, nota maior');
assert.ok(nota({ ...porId.MLB100, preco: 60, precoDe: 120, avaliacao: 4.8, avaliacoes: 1500 }, null) > 0, 'com preço e avaliação continua funcionando');
assert.equal(motivo(porId.MLB100), '1º mais vendido');

// fila: produto bom fica, o que piorou sai, aprovado não volta
const fila = montarFila({
  filaAtual: [ { mlb: 'MLBCAT', nota: 80, origem: 'catalogo', titulo: 'só do catálogo' }, { mlb: 'MLBVELHO', nota: 70, titulo: 'já estava e é bom', desde: '2026-12-01' }, { mlb: 'MLBRUIM', nota: 30, titulo: 'piorou' }, { mlb: 'MLB100', nota: 50, desde: '2026-12-10' } ],
  novos: [ { ...porId.MLB100, nota: n1 }, { mlb: 'MLBAPROV', nota: 99 } ],
  aprovados: [ { mlb: 'MLBAPROV' } ], maxFila: 10,
});
const ids = fila.map((i) => i.mlb);
assert.ok(ids.includes('MLBVELHO'), 'produto bom que já estava fica');
assert.ok(!ids.includes('MLBRUIM'), 'produto que piorou sai');
assert.ok(!ids.includes('MLBCAT'), 'o que veio só do catálogo sai da fila (o Gerador recusa)');
assert.ok(!ids.includes('MLBAPROV'), 'aprovado não volta para a fila');
assert.equal(fila.find((i) => i.mlb === 'MLB100').desde, '2026-12-10', 'mantém a data em que entrou');
assert.deepEqual(ids, [...fila].sort((a, b) => b.nota - a.nota).map((i) => i.mlb), 'ordenada pela nota');
// mais vendido fora do tema não entra (casos reais da fila de 20/12/2026)
for (const [nome, busca, esperado] of [
  ['Elástico Chato de Embutir para Costura', 'mini band elastico', false], ['Kit Mini Band Elástico Treino 3 Faixas', 'mini band elastico', true],
  ['Apito Fox 40 Classic Profissional', 'apito de arbitro', true], ['Fone de Ouvido Bluetooth Dapon', 'headset gamer', false],
  ['Notebook Samsung Galaxy Book4 Intel', 'notebook gamer rtx', false], ['Notebook Gamer Acer Nitro RTX 4050', 'notebook gamer rtx', true],
  ['Fonte Real Thype 500w Preto Bivolt', 'fonte atx 650w 80 plus', false], ['Fonte Corsair CX650 650W 80 Plus Bronze', 'fonte atx 650w 80 plus', true],
  ['Rolo Facial De Jade E Gua Sha', 'bola liberacao miofascial', false], ['Cones Chapéu Chinês Half Cone', 'cone chines pratinho demarcatorio', true],
]) assert.equal(combina(nome, busca), esperado, `${busca} <- ${nome}`);
// vizinhas: casos reais das amostras de 21/12/2026
for (const [nome, busca, esperado] of [
  ['Luvas descartáveis Talge Vinil sem pó', 'luva academia', false], ['Luvas Academia MBFit Neoprene com Munhequeira', 'luva academia', true],
  ['Cabo De Rede Cat8 Ugreen Blindado', 'cabo displayport 1.4', false], ['Repetidor De Sinal Wifi Roteador Wifi 6 Antenas', 'roteador wifi 6', true],
  ['Chuteira de futsal infantil Matis Penalty', 'bola de futsal', false], ['Democrata Air Spot Mocassim', 'air fryer', false],
  ['Fritadeira Air Fryer Forno Oven Digital 25 Litros', 'air fryer', true], ['Pulseira Smartwatch de Silicone Azul', 'smartwatch fitness', false],
  ['Corda Naval Sisal 50mm 4mts', 'corda de pular', false], ['Corda de Pular Speed Rope 3M Profissional', 'corda de pular', true],
]) assert.equal(combinaTudo(nome, busca), esperado, `vizinha: ${busca} <- ${nome}`);
console.log(`OK: ${lista.length} candidatos, notas ${n1}/${n20}/${nCat}, fila ${ids.join(', ')}, ${api.stats.chamadas} chamadas`);
