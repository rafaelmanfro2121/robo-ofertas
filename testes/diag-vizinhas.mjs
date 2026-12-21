// Diagnóstico temporário: quantos mais vendidos NOVOS e do tema as categorias vizinhas e acima rendem.
import fs from 'node:fs';
import { criarApi, combina } from '../scripts/pesquisar.mjs';
const api = criarApi({ clientId: process.env.ML_CLIENT_ID, clientSecret: process.env.ML_CLIENT_SECRET, pausa: 60 });
await api.entrar();
const nichos = JSON.parse(fs.readFileSync('nichos.json', 'utf8'));
const pub = async (u) => { const r = await fetch('https://api.mercadolibre.com' + u); return r.ok ? r.json() : null; };
for (const app of ['lumia', 'trupace', 'pulsar', 'baseforte']) {
  const n = nichos[app]; const termos = n.buscas.map((b) => b.termo);
  const conhecidos = new Set([...JSON.parse(fs.readFileSync(`aprovados/${app}.json`, 'utf8')).map((a) => a.mlb), ...JSON.parse(fs.readFileSync(`fila/${app}.json`, 'utf8')).itens.filter((i) => i.origem === 'mais-vendidos').map((i) => i.mlb)]);
  const folhas = [...new Set(n.buscas.map((b) => b.categoriaML))];
  const fontes = new Map(); // categoria -> tipo
  for (const f of folhas) {
    fontes.set(f, 'propria');
    const c = await pub(`/categories/${f}`); const cam = (c && c.path_from_root) || [];
    const pai = cam[cam.length - 2]; const avo = cam[cam.length - 3];
    if (pai) { if (!fontes.has(pai.id)) fontes.set(pai.id, 'pai'); const cp = await pub(`/categories/${pai.id}`); for (const k of (cp && cp.children_categories) || []) if (!fontes.has(k.id)) fontes.set(k.id, 'irma'); }
    if (avo && !fontes.has(avo.id)) fontes.set(avo.id, 'avo');
  }
  const porTipo = {}; const novos = new Set(); let tamMax = 0;
  for (const [cat, tipo] of fontes) {
    const h = await api.get(`/highlights/MLB/category/${cat}`);
    const ids = ((h && h.content) || []).filter((x) => x.type === 'PRODUCT').map((x) => x.id);
    tamMax = Math.max(tamMax, ((h && h.content) || []).length);
    for (const id of ids) {
      if (conhecidos.has(id) || novos.has(id)) continue;
      const p = await api.get(`/products/${id}`);
      if (!p || !p.name) continue;
      if (!termos.some((t) => combina(p.name, t))) continue;
      if ((n.proibidas || []).some((x) => p.name.toLowerCase().includes(x.toLowerCase()))) continue;
      novos.add(id); porTipo[tipo] = (porTipo[tipo] || 0) + 1;
      if (tipo !== "propria" && novos.size % 4 === 0) console.log(`  [${app}/${tipo}] ${p.name.slice(0, 70)}  <= "${termos.find((t) => combina(p.name, t))}"`);
    }
  }
  console.log(`${app}: ${fontes.size} categorias (${folhas.length} próprias), maior lista ${tamMax}, NOVOS do tema: ${novos.size}`, JSON.stringify(porTipo));
}
console.log('chamadas', api.stats.chamadas);
