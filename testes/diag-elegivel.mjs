// Diagnóstico temporário: compara campos públicos de produtos dos mais vendidos e do catálogo.
import fs from 'node:fs';
const r = await fetch('https://api.mercadolibre.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.ML_CLIENT_ID, client_secret: process.env.ML_CLIENT_SECRET }) });
const { access_token } = await r.json();
const get = async (u) => { const x = await fetch('https://api.mercadolibre.com' + u, { headers: { Authorization: 'Bearer ' + access_token } }); return [x.status, x.ok ? await x.json() : await x.text()]; };
const fila = JSON.parse(fs.readFileSync('fila/lumia.json', 'utf8')); const it = fila.itens || fila;
const amostra = [...it.filter((p) => p.origem === 'mais-vendidos').slice(0, 6), ...it.filter((p) => p.origem === 'catalogo').slice(0, 6), ...it.filter((p) => p.origem === 'catalogo').slice(-6)];
let mostrouChaves = false;
for (const p of amostra) {
  const [s, d] = await get('/products/' + p.mlb);
  if (s !== 200) { console.log(p.origem, p.mlb, s, String(d).slice(0, 120)); continue; }
  if (!mostrouChaves) { console.log('CHAVES:', Object.keys(d).join(',')); mostrouChaves = true; }
  const resumo = { status: d.status, bbw: d.buy_box_winner ? 'sim' : 'nao', bbwPrice: d.buy_box_winner?.price, bba: d.buy_box_activation_date, pickers: (d.pickers || []).length, parent: d.parent_id, children: (d.children_ids || []).length, sold: d.sold_quantity, settings: d.settings, date: d.date_created, quality: d.quality_type, type: d.type };
  console.log(p.origem, p.posicao ?? '', p.mlb, JSON.stringify(resumo));
}
