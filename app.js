// Robô de Ofertas — mostra a fila de produtos de cada app, copia a lista para o Gerador oficial do
// Mercado Livre e devolve os links de afiliado ao robô por um aviso no GitHub (a pessoa só confirma:
// nenhuma senha ou token fica guardado nesta página).
const REPO = 'rafaelmanfro2121/robo-ofertas';
const GERADOR = 'https://www.mercadolivre.com.br/afiliados/linkbuilder';
// O aviso do GitHub abre por um endereço com limite de tamanho: cada envio leva só os códigos curtos
// dos meli.la (~8 letras). Acima disso, divide em mais de um aviso automaticamente.
const CODIGOS_POR_AVISO = 600;
// O Gerador do Mercado Livre aceita no máximo 30 produtos por vez: a página entrega em lotes de 30.
const POR_LOTE = 30;
// Produto já enviado some dos próximos lotes; depois de 3 dias volta (se o link não deu certo, ele continua na fila).
const ENVIADO_VALE = 3 * 24 * 3600 * 1000;
function enviados() {
  const e = JSON.parse(localStorage.getItem('enviados-' + estado.atual) || '{}'); const agora = Date.now();
  for (const k of Object.keys(e)) if (agora - e[k] > ENVIADO_VALE) delete e[k];
  return e;
}
// pendente = nem enviado nem já copiado esperando envio (cada Copiar traz os próximos 30)
function pendentes() { const e = enviados(); const c = new Set(lote()); return estado.dados[estado.atual].itens.filter((i) => !e[i.mlb] && !c.has(i.mlb)); }

const ICONES = {
  lumia: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 5.65-7 10-7 10z"/><path d="M8 12h2l1.2-2.5L13 15l1.2-3H16"/></svg>',
  trupace: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M8 9a4 4 0 0 1 8 0"/><path d="M12 9l1.5-2"/></svg>',
  baseforte: '<svg viewBox="0 0 24 24"><path d="M12 3l6 16H6z"/><path d="M8.2 13h7.6M9.7 9h4.6"/><path d="M3 21h18"/></svg>',
  pulsar: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/></svg>',
};
const SEM_PRODUTO = '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="27" cy="27" r="15"/><path d="M38 38l14 14"/><path d="M21 27h12M27 21v12" opacity=".5"/></svg>';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const brl = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const json = (p) => fetch(p + '?t=' + Date.now(), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
// Animações: seguem o "reduzir movimento" do sistema até a pessoa escolher na chave do topo
// (otimizadores costumam desligar as animações do Windows, e o navegador passa isso adiante).
let calmo = localStorage.getItem('animacoes') ? localStorage.getItem('animacoes') === 'nao' : matchMedia('(prefers-reduced-motion: reduce)').matches;
function aplicarAnimacoes() {
  document.documentElement.classList.toggle('calmo', calmo);
  const b = document.querySelector('[data-animacoes]'); if (b) b.setAttribute('aria-checked', String(!calmo));
}
aplicarAnimacoes();

const estado = { apps: {}, dados: {}, atual: null };

// ── início ───────────────────────────────────────────────────────────────
async function iniciar() {
  $('[data-produtos]').innerHTML = '<div class="esqueleto"></div>'.repeat(4);
  estado.apps = (await json('apps.json')) || {};
  const ids = Object.keys(estado.apps);
  await Promise.all(ids.map(async (id) => {
    const [fila, aprovados] = await Promise.all([json(`fila/${id}.json`), json(`aprovados/${id}.json`)]);
    estado.dados[id] = { itens: (fila && fila.itens) || [], gerado: fila && fila.gerado, aprovados: aprovados || [] };
  }));
  desenharSegmentos(ids);
  const salvo = localStorage.getItem('segmento');
  escolher(ids.includes(salvo) ? salvo : ids.find((id) => estado.dados[id].itens.length) || ids[0], true);
  contar('fila', ids.reduce((a, id) => a + estado.dados[id].itens.length, 0));
  contar('aprovados', ids.reduce((a, id) => a + estado.dados[id].aprovados.length, 0));
  ligarBotoes();
  mostrarConexao();
}

function desenharSegmentos(ids) {
  $('.segmentos').innerHTML = ids.map((id) => {
    const a = estado.apps[id]; const n = estado.dados[id].itens.length;
    return `<button class="seg" role="tab" id="aba-${id}" aria-controls="painel" aria-selected="false" data-seg="${id}" style="--c:${esc(a.cor)}">
      <span class="ico" aria-hidden="true">${ICONES[id] || ICONES.pulsar}</span>
      <span><span class="nome">${esc(a.nome)}</span><span class="nicho">${esc(a.descricao)}</span></span>
      <span class="qtd" aria-label="${n} na fila">${n}</span></button>`;
  }).join('');
  $$('.seg').forEach((b) => (b.onclick = () => escolher(b.dataset.seg)));
  // setas do teclado entre as abas
  $('.segmentos').onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const i = ids.indexOf(estado.atual); const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    const prox = ids[(i + d + ids.length) % ids.length]; escolher(prox); $(`#aba-${prox}`).focus(); e.preventDefault();
  };
}

function escolher(id, primeiro) {
  estado.atual = id; localStorage.setItem('segmento', id);
  const a = estado.apps[id];
  document.documentElement.style.setProperty('--cor', a.cor);
  document.documentElement.style.setProperty('--cor-txt', claro(a.cor) ? '#0b0d10' : '#ffffff');
  $$('.seg').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.seg === id)));
  $('#painel').setAttribute('aria-labelledby', `aba-${id}`);
  if (!primeiro) { const p = $('#painel'); p.classList.remove('troca'); void p.offsetWidth; p.classList.add('troca'); }
  $('[data-campo]').value = localStorage.getItem('colado-' + id) || '';
  desenharFila();
  atualizarPassos();
}

// cor de texto legível sobre a cor do app (contraste)
function claro(hex) {
  const n = parseInt(hex.slice(1), 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150;
}

function desenharFila() {
  const d = estado.dados[estado.atual];
  $('[data-gerado]').textContent = d.gerado ? `· pesquisa de ${d.gerado.split('-').reverse().join('/')}` : '';
  rotuloCopiar();
  $('[data-produtos]').innerHTML = d.itens.length
    ? d.itens.map((p, i) => cartao(p, i)).join('')
    : `<div class="vazio">${SEM_PRODUTO}<b>Nada na fila agora</b>O robô pesquisa todos os dias e coloca aqui os produtos que valem a pena.<br>${d.aprovados.length} produto(s) já publicados neste app.</div>`;
}

function cartao(p, i) {
  const desc = p.precoDe && p.preco ? Math.round((1 - p.preco / p.precoDe) * 100) : 0;
  return `<a class="produto" href="${esc(p.url)}" target="_blank" rel="noopener" style="--i:${Math.min(i, 20)}">
    <div class="foto">${p.imagem ? `<img src="${esc(p.imagem)}" alt="" loading="lazy">` : '<span class="sem">sem foto</span>'}</div>
    ${desc >= 5 ? `<span class="selo">-${desc}%</span>` : ''}
    ${p.nota != null ? `<span class="nota" style="--n:${Number(p.nota) || 0}" title="Nota do robô"><span>${esc(p.nota)}</span></span>` : ''}
    <div class="tit">${esc(p.titulo)}</div>
    ${p.preco ? `<div class="preco">${brl(p.preco)}${desc > 0 ? `<s>${brl(p.precoDe)}</s>` : ''}</div>` : ''}
    ${p.motivo ? `<div class="motivo">${esc(p.motivo)}</div>` : ''}
  </a>`;
}

// ── os 3 passos ──────────────────────────────────────────────────────────
function lote() { return JSON.parse(localStorage.getItem('lote-' + estado.atual) || '[]'); }
// códigos curtos dos links colados, sem repetidos (a ordem não importa: o robô descobre o produto de cada um)
function linksColados() { return [...new Set(($('[data-campo]').value.match(/meli\.la\/([A-Za-z0-9]+)/g) || []).map((l) => l.split('/')[1]))]; }

// O Gerador responde uma linha por produto, na mesma ordem do lote: o link, ou o aviso de que o
// produto não entra no programa. Com o lote deste navegador dá para saber quais foram recusados.
const RECUSA = /n[ãa]o cumpre com os requisitos/i;
function recusadosColados() {
  const l = lote(); if (!l.length) return [];
  const linhas = $('[data-campo]').value.split(/\r?\n/).map((x) => x.trim()).filter((x) => /meli\.la\//.test(x) || RECUSA.test(x));
  if (linhas.length !== l.length) return [];
  return l.filter((_, i) => RECUSA.test(linhas[i]));
}

function atualizarPassos() {
  const copiou = lote().length > 0;
  // os links valem mesmo sem o passo 1 neste navegador (outro aparelho, página recarregada): o robô descobre o produto de cada um
  const links = linksColados(); const total = lote().length; const recusados = recusadosColados(); const certo = links.length > 0 || recusados.length > 0;
  const texto = $('[data-campo]').value.trim();
  const cont = $('[data-contador]');
  const avisosColados = texto.split(/\r?\n/).filter((x) => RECUSA.test(x)).length;
  const foraDeOrdem = avisosColados && !recusados.length && total ? ' · não deu para saber quais foram recusados: cole as respostas do Gerador na mesma ordem em que copiou' : '';
  const fora = recusados.length ? ` · ${recusados.length} o Mercado Livre não aceita no programa: saem da fila` : '';
  if (!links.length && recusados.length) { cont.textContent = `Nenhum link: os ${recusados.length} produtos deste lote o Mercado Livre não aceita no programa. Envie para tirá-los da fila.`; cont.className = 'contador ok'; }
  else if (!links.length && texto) { cont.textContent = 'Não achei nenhum link meli.la no que foi colado. No Gerador, clique em "Copiar todos" e cole aqui.'; cont.className = 'contador erro'; }
  else if (!links.length) { cont.textContent = ''; cont.className = 'contador'; }
  else if (!copiou || links.length >= total) { cont.textContent = `${links.length} link${links.length > 1 ? 's' : ''} pronto${links.length > 1 ? 's' : ''} ✓${fora}${foraDeOrdem}`; cont.className = 'contador ok'; }
  else if (recusados.length) { cont.textContent = `${links.length} link${links.length > 1 ? 's' : ''} pronto${links.length > 1 ? 's' : ''} ✓${fora}${foraDeOrdem}`; cont.className = 'contador ok'; }
  else { cont.textContent = `${links.length} de ${total} links prontos ✓ (${total - links.length === 1 ? 'o outro continua' : `os outros ${total - links.length} continuam`} na fila)${foraDeOrdem}`; cont.className = 'contador ok'; }
  const etapa = certo ? 3 : copiou ? 2 : 1;
  $$('.passo').forEach((p) => {
    const n = Number(p.dataset.passo);
    p.classList.toggle('atual', n === etapa); p.classList.toggle('feito', n < etapa);
  });
  $('.trilho .enche').style.transform = `scaleX(${(etapa - 1) / 2})`;
  const enviar = $('[data-acao="enviar"]'); enviar.disabled = !certo; enviar.classList.toggle('brilha', certo);
  $('[data-acao="copiar"]').classList.toggle('brilha', etapa === 1 && !$('[data-acao="copiar"]').disabled);
}

// ── conexão com o Mercado Livre (lida do status.json que a pesquisa diária grava) ──
async function mostrarConexao() {
  const s = await json('status.json');
  const ml = (s && s.ml) || { conectado: false, mensagem: 'Faltam as chaves do Mercado Livre no cofre do GitHub.' };
  const quando = ml.quando ? new Date(ml.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  $('[data-conexao]').classList.toggle('ok', !!ml.conectado);
  $('[data-conexao-txt]').textContent = ml.conectado ? 'Mercado Livre conectado' : 'Mercado Livre: conectar';
  const est = $('[data-estado-ml]');
  est.className = 'estado-ml' + (ml.conectado ? ' ok' : '');
  est.textContent = ml.conectado ? `✓ Conectado. Última pesquisa: ${quando}.` : `Ainda não conectado. ${ml.mensagem || ''}${quando ? ` (${quando})` : ''}`;
}

function ligarBotoes() {
  const modal = $('[data-modal]');
  $('[data-conexao]').onclick = () => modal.showModal();
  $('[data-fechar]').onclick = () => modal.close();
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  $$('[data-copiar-nome]').forEach((b) => (b.onclick = async () => {
    const ok = await copiar(b.dataset.copiarNome);
    aviso(ok ? `Copiado: ${b.dataset.copiarNome}. Cole no campo "Name" do GitHub.` : 'Não consegui copiar: selecione e copie o nome manualmente.', ok ? 'ok' : 'erro', 4000);
  }));
  $('[data-animacoes]').onclick = () => {
    calmo = !calmo; localStorage.setItem('animacoes', calmo ? 'nao' : 'sim'); aplicarAnimacoes();
    aviso(calmo ? 'Animações desligadas.' : 'Animações ligadas!', 'ok', 2500);
    if (!calmo) { desenharFila(); festa(); }
  };
  $$('.btn').forEach((b) => b.addEventListener('pointerdown', onda));
  $('[data-campo]').addEventListener('input', () => { localStorage.setItem('colado-' + estado.atual, $('[data-campo]').value); atualizarPassos(); });

  $('[data-acao="copiar"]').onclick = async () => {
    const itens = pendentes().slice(0, POR_LOTE);
    if (!itens.length) return;
    // os lotes copiados se somam, na ordem: dá para juntar vários no bloco de notas e enviar tudo de uma vez
    const antes = lote();
    if (!antes.length) { $('[data-campo]').value = ''; localStorage.removeItem('colado-' + estado.atual); }
    localStorage.setItem('lote-' + estado.atual, JSON.stringify([...antes, ...itens.map((i) => i.mlb)]));
    const texto = itens.map((i) => i.url).join('\n');
    const copiou = await copiar(texto);
    window.open(GERADOR, '_blank', 'noopener');
    const juntos = antes.length + itens.length;
    if (copiou) aviso(antes.length
      ? `Mais ${itens.length} copiados (${juntos} esperando envio). No Gerador: cole, Gerar e Copiar todos. Pode juntar tudo e enviar de uma vez, na mesma ordem.`
      : `${itens.length} produto(s) copiados. No Gerador: cole (Ctrl+V), clique em Gerar e em Copiar todos.`, 'ok');
    else aviso('O navegador bloqueou a cópia automática. Clique de novo em "Copiar e abrir o Gerador".', 'erro');
    rotuloCopiar(); atualizarPassos();
  };

  $('[data-acao="colar"]').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText();
      $('[data-campo]').value = t; localStorage.setItem('colado-' + estado.atual, t);
      if (!(t.match(/meli\.la\//g) || []).length) aviso('Não achei links meli.la no que foi copiado. No Gerador, clique em "Copiar todos".', 'erro');
    } catch { $('[data-campo]').focus(); aviso('Cole os links no campo abaixo (Ctrl+V).', ''); }
    atualizarPassos();
    if ($('[data-contador]').classList.contains('erro')) { const p = $('.passo[data-passo="2"]'); p.classList.remove('treme'); void p.offsetWidth; p.classList.add('treme'); }
  };

  $('[data-acao="enviar"]').onclick = async () => {
    const links = linksColados(); const recusados = recusadosColados();
    if (!links.length && !recusados.length) return atualizarPassos();
    const botao = $('[data-acao="enviar"]');
    const app = estado.apps[estado.atual];
    const partes = [];
    for (let i = 0; i < links.length; i += CODIGOS_POR_AVISO) partes.push(links.slice(i, i + CODIGOS_POR_AVISO));
    if (!partes.length) partes.push([]);
    const avisos = partes.map((p, n) => ({
      title: 'links: ' + app.nome + (partes.length > 1 ? ` (${n + 1}/${partes.length})` : ''),
      body: ['<!-- robo-ofertas -->', `segmento: ${estado.atual}`, ...(n === 0 && recusados.length ? ['recusados: ' + recusados.join(' ')] : []), 'codigos:', ...chunk(p, 12).map((l) => l.join(' '))].join('\n'),
    }));
    const proximo = pendentes().length > lote().length ? ' Pode clicar em Copiar para o próximo lote.' : '';
    let direto = false; let falhou = false;
    if (chaveEnvio()) {
      botao.disabled = true;
      try {
        const criados = [];
        for (const a of avisos) criados.push(await criarAviso(a));
        direto = true;
        festa();
        aviso(`Enviado! ${links.length ? `O robô está conferindo ${links.length === 1 ? 'o link' : `os ${links.length} links`} do ${app.nome}.` : `Os ${recusados.length} recusados saem da fila do ${app.nome}.`}${proximo}`, 'ok', 9000);
        criados.forEach(acompanhar);
      } catch (e) {
        falhou = true;
        if (e.status === 401) { localStorage.removeItem('chave-envio'); mostrarEnvio(); }
        aviso(e.status === 401 ? 'A chave de envio venceu ou foi apagada. Abri o GitHub para você clicar em "Create"; depois crie uma chave nova em "Ligar envio automático".' : 'Não consegui enviar direto. Abri o GitHub para você clicar em "Create".', 'erro', 9000);
      }
    }
    if (!direto) {
      avisos.forEach((a) => window.open(`https://github.com/${REPO}/issues/new?title=${encodeURIComponent(a.title)}&body=${encodeURIComponent(a.body)}`, '_blank', 'noopener'));
      festa();
      if (!falhou) aviso(avisos.length > 1
        ? `Pronto! Abri ${avisos.length} confirmações no GitHub: clique em "Create" em cada uma. O robô confere ${links.length === 1 ? 'o link' : `os ${links.length} links`} e publica no ${app.nome}.`
        : `Pronto! Na aba do GitHub, clique em "Create". O robô confere ${links.length === 1 ? 'o link' : `os ${links.length} links`} e publica no ${app.nome}.${proximo}`, 'ok', 9000);
    }
    const e = enviados(); for (const m of lote()) e[m] = Date.now(); localStorage.setItem('enviados-' + estado.atual, JSON.stringify(e));
    localStorage.removeItem('lote-' + estado.atual); localStorage.removeItem('colado-' + estado.atual);
    $('[data-campo]').value = '';
    rotuloCopiar();
    setTimeout(atualizarPassos, 400);
  };

  // ── envio automático: chave do próprio Rafael, guardada só neste navegador ──
  const modalAuto = $('[data-modal-auto]');
  $('[data-abrir-auto]').onclick = () => { $('[data-campo-chave]').value = ''; mostrarEnvio(); modalAuto.showModal(); };
  $('[data-fechar-auto]').onclick = () => modalAuto.close();
  modalAuto.addEventListener('click', (e) => { if (e.target === modalAuto) modalAuto.close(); });
  $('[data-tirar-chave]').onclick = () => { localStorage.removeItem('chave-envio'); mostrarEnvio(); aviso('Envio automático desligado neste navegador.', 'ok', 3000); };
  $('[data-salvar-chave]').onclick = async () => {
    const chave = $('[data-campo-chave]').value.trim();
    const est = $('[data-estado-auto]');
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(chave)) { est.className = 'estado-ml'; est.textContent = 'Isso não parece uma chave do GitHub. Ela começa com github_pat_.'; return; }
    est.className = 'estado-ml'; est.textContent = 'Testando…';
    const r = await fetch('https://api.github.com/user', { headers: cabecalhos(chave) }).catch(() => null);
    const u = r && r.ok ? await r.json() : null;
    if (!u) { est.textContent = 'O GitHub não aceitou essa chave. Confira se copiou inteira.'; return; }
    if (u.login.toLowerCase() !== REPO.split('/')[0].toLowerCase()) { est.textContent = 'Essa chave é de outra conta do GitHub. Crie com a conta dona do robô.'; return; }
    localStorage.setItem('chave-envio', chave); $('[data-campo-chave]').value = '';
    mostrarEnvio(); aviso('Envio automático ligado! Agora "Enviar ao robô" manda direto.', 'ok', 5000); festa();
  };
  mostrarEnvio();
}

function chaveEnvio() { return localStorage.getItem('chave-envio') || ''; }
function cabecalhos(chave) { return { Authorization: 'Bearer ' + chave, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }; }
function mostrarEnvio() {
  const ligado = !!chaveEnvio();
  $('[data-texto-envio]').innerHTML = ligado
    ? 'Envio automático ligado: o robô recebe na hora, confere cada link e publica.'
    : 'Abre a confirmação no GitHub. Clique em <b>Create</b> e pronto: o robô confere e publica.';
  $('[data-abrir-auto]').textContent = ligado ? 'Envio automático: ligado ✓' : 'Ligar envio automático (sem clicar no Create)';
  const est = $('[data-estado-auto]');
  est.className = 'estado-ml' + (ligado ? ' ok' : '');
  est.textContent = ligado ? '✓ Ligado neste navegador.' : 'Ainda não ligado neste navegador.';
}
async function criarAviso(a) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, { method: 'POST', headers: { ...cabecalhos(chaveEnvio()), 'Content-Type': 'application/json' }, body: JSON.stringify(a) });
  if (!r.ok) { const e = new Error('github ' + r.status); e.status = r.status; throw e; }
  return r.json();
}
// espera a resposta do robô no aviso (até 10 minutos) e mostra o resultado
async function acompanhar(issue) {
  for (let i = 0; i < 40; i++) {
    await new Promise((ok) => setTimeout(ok, 15000));
    const r = await fetch(`https://api.github.com/repos/${REPO}/issues/${issue.number}/comments`, { headers: cabecalhos(chaveEnvio()) }).catch(() => null);
    if (!r || !r.ok) continue;
    const c = (await r.json())[0];
    if (!c) continue;
    const linha = c.body.split('\n').find((l) => l.trim()) || '';
    const texto = linha.replace(/^#+\s*/, '').replace(/\*\*/g, '');
    aviso(texto, /✅/.test(linha) ? 'ok' : 'erro', 12000);
    if (/✅/.test(linha)) festa();
    return;
  }
}

// botão do passo 1: os próximos 30 e em que lote está
function rotuloCopiar() {
  const total = estado.dados[estado.atual].itens.length; const p = pendentes().length;
  const b = $('[data-acao="copiar"]');
  b.disabled = !p;
  if (!total) b.querySelector('span').textContent = 'Fila vazia';
  else if (!p) b.querySelector('span').textContent = 'Tudo enviado. Amanhã tem fila nova';
  else {
    const feitos = Math.ceil((total - p) / POR_LOTE); const lotes = feitos + Math.ceil(p / POR_LOTE);
    const esperando = lote().length;
    b.querySelector('span').textContent = `Copiar ${Math.min(POR_LOTE, p)} e abrir o Gerador · lote ${feitos + 1} de ${lotes}${esperando ? ` · ${esperando} copiados` : ''}`;
  }
}

function chunk(a, n) { const r = []; for (let i = 0; i < a.length; i += n) r.push(a.slice(i, i + n)); return r; }

// copia para a área de transferência; se o navegador não deixar, usa o jeito antigo
async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch {}
  const t = document.createElement('textarea'); t.value = texto; t.setAttribute('readonly', '');
  t.style.cssText = 'position:fixed;opacity:0;pointer-events:none'; document.body.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  t.remove(); return ok;
}

// ── animações e avisos ───────────────────────────────────────────────────
function onda(e) {
  if (calmo || e.currentTarget.disabled) return;
  const b = e.currentTarget; const r = b.getBoundingClientRect(); const s = Math.max(r.width, r.height);
  const o = document.createElement('i'); o.className = 'onda';
  o.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
  b.appendChild(o); setTimeout(() => o.remove(), 600);
}

function contar(qual, alvo) {
  const el = $(`[data-conta="${qual}"]`);
  if (calmo) { el.textContent = alvo; return; }
  const t0 = performance.now(); const dur = 900;
  const passo = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(alvo * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(passo); };
  requestAnimationFrame(passo);
}

function aviso(texto, tipo = '', ms = 5500) {
  const el = document.createElement('div'); el.className = 'aviso ' + tipo; el.setAttribute('role', 'status');
  el.innerHTML = `<i aria-hidden="true"></i><span>${esc(texto)}</span>`;
  $('.avisos').appendChild(el);
  setTimeout(() => { el.classList.add('sai'); setTimeout(() => el.remove(), 220); }, ms);
}

function festa() {
  if (calmo) return;
  const c = $('.festa'); const ctx = c.getContext('2d'); const dpr = devicePixelRatio || 1;
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.scale(dpr, dpr);
  const cor = getComputedStyle(document.documentElement).getPropertyValue('--cor').trim() || '#d4ff3a';
  const cores = [cor, '#ffffff', '#34d399', '#7c5cff', '#fbbf24'];
  const pec = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2, y: innerHeight * 0.55, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 15 - 5,
    r: Math.random() * 6 + 3, cor: cores[(Math.random() * cores.length) | 0], g: Math.random() * 6.28, vg: (Math.random() - 0.5) * 0.3,
  }));
  const t0 = performance.now();
  const quadro = (t) => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of pec) {
      p.vy += 0.42; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.g += p.vg;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.g); ctx.fillStyle = p.cor; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
    }
    if (t - t0 < 2400) requestAnimationFrame(quadro); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(quadro);
}

iniciar();
