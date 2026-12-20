// diagnóstico: mostra o código e a mensagem que a API devolve em cada tipo de consulta (nunca imprime a chave)
const API = 'https://api.mercadolibre.com';
const corpo = new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.ML_CLIENT_ID, client_secret: process.env.ML_CLIENT_SECRET });
const t = await (await fetch(API + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: corpo })).json();
console.log('token:', t.access_token ? 'ok' : 'falhou', '| escopo:', t.scope, '| user_id:', t.user_id);
const H = { Authorization: 'Bearer ' + t.access_token, Accept: 'application/json' };
const testes = [
  '/users/me',
  '/sites/MLB/search?q=mouse%20gamer&limit=2',
  '/products/search?status=active&site_id=MLB&q=mouse%20gamer&limit=2',
  '/highlights/MLB/category/MLB1714',
  '/items/MLB4207011395',
  '/items?ids=MLB4207011395',
  '/sites/MLB/domain_discovery/search?q=mouse%20gamer',
];
let prod = null;
for (const c of testes) {
  const r = await fetch(API + c, { headers: H });
  const txt = await r.text();
  console.log('\n' + r.status, c, '\n  ', txt.slice(0, 400).replace(/\s+/g, ' '));
  if (c.startsWith('/products/search') && r.ok) { try { prod = JSON.parse(txt).results?.[0]?.id; } catch {} }
  if (c.startsWith('/highlights') && r.ok) { try { const j = JSON.parse(txt); const p = (j.content || []).find((x) => x.type === 'PRODUCT'); if (p) prod = prod || p.id; console.log('   tipos:', [...new Set((j.content || []).map((x) => x.type))]); } catch {} }
}
if (prod) for (const c of ['/products/' + prod, '/products/' + prod + '/items']) {
  const r = await fetch(API + c, { headers: H }); console.log('\n' + r.status, c, '\n  ', (await r.text()).slice(0, 400).replace(/\s+/g, ' '));
}
