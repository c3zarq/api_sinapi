const API_BASE = window.location.port === '3000' ? '' : 'http://localhost:3000';
const $ = (id) => document.getElementById(id);

let catalogoSinapi = [];
let grupoAtivo = '';
let servicoSelecionado = null;
let itensOrcamento = [];
let auditoriaAtualId = null;
let xmlAtualTexto = '';

// INICIALIZAÇÃO, REQUISIÇÕES E UTILITÁRIOS
document.addEventListener('DOMContentLoaded', () => {
  carregarReferencias();
  carregarAuditorias();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    fecharSugestoes();
    fecharModal();
  }
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.autocomplete-wrap')) fecharSugestoes();
});

async function api(url, options = {}) {
  const res = await fetch(`${API_BASE}${url}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detalhe || data.erro || `Erro HTTP ${res.status}`);
  }
  return data;
}

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

function mostrarAviso(mensagem, tipo = 'error') {
  const box = $('aviso-inline');
  box.textContent = mensagem;
  box.className = `notice ${tipo}`;
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function limparAviso() {
  const box = $('aviso-inline');
  box.className = 'notice hidden';
  box.textContent = '';
}

function trocarAba(tabId, btnEl) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  $(tabId)?.classList.add('active');
  btnEl?.classList.add('active');
}

function getRefSelecionada() {
  const val = $('filtro-referencia')?.value || 'RS|2026-10|CSD';
  const [uf, mes_referencia, regime] = val.split('|');
  return { uf, mes_referencia, regime };
}

// CATÁLOGO SINAPI E AUTOCOMPLETAR
async function carregarReferencias() {
  const select = $('filtro-referencia');
  select.innerHTML = '<option value="RS|2026-10|CSD">RS • 2026-10 (CSD)</option>';

  try {
    const { referencias = [] } = await api('/api/sinapi/referencias');
    if (referencias.length) {
      select.innerHTML = referencias
        .map((r) => `<option value="${r.uf}|${r.mes_referencia}|${r.regime}">${r.uf} • ${r.mes_referencia} (${r.regime})</option>`)
        .join('');
    }
  } catch (err) {
    console.warn('Usando referência padrão:', err.message);
  }

  await carregarCatalogo();
}

async function carregarCatalogo() {
  const { uf, mes_referencia, regime } = getRefSelecionada();
  grupoAtivo = '';

  try {
    const params = new URLSearchParams({ uf, mes_referencia, regime });
    const { composicoes = [] } = await api(`/api/sinapi?${params}`);
    catalogoSinapi = composicoes.map((item) => ({
      ...item,
      codigo: String(item.codigo),
      custo_unitario: Number(item.custo_unitario)
    }));
  } catch (err) {
    catalogoSinapi = [];
    mostrarAviso(`Não foi possível carregar o catálogo SINAPI: ${err.message}`);
  }

  $('qtd-base').textContent = catalogoSinapi.length;
  renderizarPillsAmbiente();
}

function renderizarPillsAmbiente() {
  const grupos = [...new Set(catalogoSinapi.map((c) => c.grupo).filter(Boolean))];
  const opcoes = [
    { valor: '', label: `Todos (${catalogoSinapi.length})` },
    ...grupos.map((g) => ({ valor: g, label: g }))
  ];

  $('filtros-ambiente').innerHTML = opcoes
    .map((op) => `<button type="button" class="filter-pill ${grupoAtivo === op.valor ? 'active' : ''}" onclick="selecionarGrupo('${op.valor}')">${op.label}</button>`)
    .join('');
}

function selecionarGrupo(grupo) {
  grupoAtivo = grupo;
  renderizarPillsAmbiente();
  abrirSugestoes();
}

function normalizarTexto(txt) {
  return String(txt || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function buscarNoCatalogo(termoBruto) {
  const palavras = normalizarTexto(termoBruto.trim()).split(/\s+/).filter(Boolean);

  return catalogoSinapi.filter((item) => {
    if (grupoAtivo && item.grupo !== grupoAtivo) return false;
    if (!palavras.length) return true;
    const alvo = normalizarTexto(`${item.descricao} ${item.grupo} ${item.etapa} ${item.demaos} ${item.codigo}`);
    return palavras.every((p) => alvo.includes(p));
  });
}

function abrirSugestoes() {
  filtrarSugestoes();
  $('lista-sugestoes').classList.add('open');
}

function fecharSugestoes() {
  $('lista-sugestoes')?.classList.remove('open');
}

function filtrarSugestoes() {
  const box = $('lista-sugestoes');
  servicoSelecionado = null;
  const filtrados = buscarNoCatalogo($('busca-servico').value);

  if (!filtrados.length) {
    box.innerHTML = '<div class="suggestion-item"><div class="suggestion-meta">Nenhuma composição SINAPI encontrada para esse termo.</div></div>';
    return;
  }

  box.innerHTML = '';
  filtrados.slice(0, 40).forEach((item) => {
    const div = document.createElement('div');
    div.className = 'suggestion-item';
    const detalhes = [item.grupo, item.etapa, item.demaos].filter(Boolean).join(' • ');
    div.innerHTML = `
      <div class="suggestion-title">${item.descricao}</div>
      <div class="suggestion-meta">
        <span>${detalhes}</span>
        <span class="suggestion-price">${formatarMoeda(item.custo_unitario)} / ${item.unidade}</span>
      </div>
    `;
    div.onclick = () => selecionarServico(item);
    box.appendChild(div);
  });
}

function selecionarServico(item) {
  servicoSelecionado = item;
  $('busca-servico').value = item.descricao;
  $('item-unidade').textContent = item.unidade;
  fecharSugestoes();
  $('item-qtd').focus();
}

// COMPOSIÇÃO DO ORÇAMENTO E DIAGNÓSTICO EM TEMPO REAL
function adicionarItem() {
  limparAviso();
  const texto = $('busca-servico').value.trim();
  const qtd = parseFloat($('item-qtd').value);

  if (!servicoSelecionado && texto) {
    const candidatos = buscarNoCatalogo(texto);
    if (candidatos.length === 1) servicoSelecionado = candidatos[0];
  }

  if (!servicoSelecionado) {
    mostrarAviso('Selecione uma composição válida da lista antes de incluir.');
    abrirSugestoes();
    return;
  }

  if (!qtd || qtd <= 0) {
    mostrarAviso('Informe uma quantidade maior que zero.');
    $('item-qtd').focus();
    return;
  }

  itensOrcamento.push({
    codigo_sinapi: servicoSelecionado.codigo,
    grupo: servicoSelecionado.grupo,
    descricao: servicoSelecionado.descricao,
    unidade: servicoSelecionado.unidade,
    custo_unitario: servicoSelecionado.custo_unitario,
    quantidade: qtd
  });

  renderizarTabelaOrcamento();
  servicoSelecionado = null;
  $('busca-servico').value = '';
  $('item-qtd').value = '';
  $('item-unidade').textContent = 'm²';
  $('busca-servico').focus();
}

function removerItemOrcamento(index) {
  itensOrcamento.splice(index, 1);
  renderizarTabelaOrcamento();
}

function limparOrcamento() {
  itensOrcamento = [];
  limparAviso();
  renderizarTabelaOrcamento();
}

function renderizarTabelaOrcamento() {
  const tbody = document.querySelector('#tabela-orcamento tbody');
  $('qtd-itens-lista').textContent = itensOrcamento.length;

  if (!itensOrcamento.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state">Nenhum serviço adicionado ainda. Selecione acima os itens do orçamento.</td></tr>';
    atualizarTotaisTempoReal();
    return;
  }

  tbody.innerHTML = itensOrcamento
    .map((it, idx) => `
      <tr>
        <td>
          ${it.descricao}
          <span class="item-sub">${it.grupo} • Cód. SINAPI ${it.codigo_sinapi}</span>
        </td>
        <td><strong>${it.quantidade} ${it.unidade}</strong></td>
        <td>${formatarMoeda(it.custo_unitario)}</td>
        <td><strong>${formatarMoeda(it.quantidade * it.custo_unitario)}</strong></td>
        <td style="text-align: right;">
          <button type="button" class="btn btn-danger-ghost" onclick="removerItemOrcamento(${idx})">Remover</button>
        </td>
      </tr>
    `)
    .join('');

  atualizarTotaisTempoReal();
}

function atualizarTotaisTempoReal() {
  const custoDireto = itensOrcamento.reduce((acc, it) => acc + it.quantidade * it.custo_unitario, 0);
  const bdi = parseFloat($('obra-bdi').value) || 0;
  const tolerancia = 5;
  const totalComBdi = custoDireto * (1 + bdi / 100);

  $('resumo-custo-direto').textContent = formatarMoeda(custoDireto);
  $('resumo-com-bdi').textContent = formatarMoeda(totalComBdi);

  const valorCobrado = parseFloat($('valor-total-orcamento').value);
  const cardDiag = $('card-diagnostico');
  cardDiag.className = 'summary-card';

  if (!itensOrcamento.length || !valorCobrado || valorCobrado <= 0) {
    $('resumo-diferenca').textContent = '—';
    $('resumo-status').textContent = itensOrcamento.length
      ? 'Informe o valor cobrado para ver o diagnóstico'
      : 'Adicione itens e o valor cobrado';
    return;
  }

  const diff = valorCobrado - totalComBdi;
  const perc = totalComBdi > 0 ? (diff / totalComBdi) * 100 : 0;
  const sinal = diff >= 0 ? '+' : '';

  let status = 'CONFORME';
  let textoStatus = 'Dentro da faixa de referência';

  if (perc > tolerancia) {
    status = 'SOBREPRECO';
    textoStatus = `Acima do teto SINAPI + BDI (>${tolerancia}%)`;
  } else if (perc < -tolerancia) {
    status = 'SUBPRECO';
    textoStatus = `Abaixo da referência SINAPI (-${tolerancia}%)`;
  }

  cardDiag.classList.add(`card-${status}`);
  $('resumo-diferenca').textContent = `${sinal}${formatarMoeda(diff)} (${sinal}${perc.toFixed(1)}%)`;
  $('resumo-status').textContent = `${status} • ${textoStatus}`;
}

// AUDITORIAS (CRUD + EXPORTAÇÃO XML)
async function salvarAuditoria() {
  limparAviso();

  if (!itensOrcamento.length) {
    mostrarAviso('Inclua pelo menos um serviço antes de salvar a avaliação.');
    return;
  }

  const valorTotalCobrado = parseFloat($('valor-total-orcamento').value);
  if (!valorTotalCobrado || valorTotalCobrado <= 0) {
    mostrarAviso('Informe o valor total cobrado na proposta antes de salvar.');
    $('valor-total-orcamento').focus();
    return;
  }

  // Rateia o valor fechado da proposta proporcionalmente ao peso de cada serviço
  const somaBase = itensOrcamento.reduce((acc, it) => acc + it.quantidade * it.custo_unitario, 0);
  let acumulado = 0;

  const itensPayload = itensOrcamento.map((it, idx) => {
    const peso = (it.quantidade * it.custo_unitario) / somaBase;
    const valorItem = idx === itensOrcamento.length - 1
      ? Number((valorTotalCobrado - acumulado).toFixed(2))
      : Number((valorTotalCobrado * peso).toFixed(2));
    acumulado += valorItem;

    return {
      codigo_sinapi: it.codigo_sinapi,
      quantidade: it.quantidade,
      preco_unitario_cobrado: Number((valorItem / it.quantidade).toFixed(4))
    };
  });

  const bdiRaw = parseFloat($('obra-bdi').value);
  const { uf, mes_referencia, regime } = getRefSelecionada();

  try {
    const aud = await api('/api/auditorias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        titulo_obra: $('obra-titulo').value.trim() || 'Orçamento de Pintura',
        uf,
        mes_referencia,
        regime,
        bdi_percentual: Number.isFinite(bdiRaw) ? bdiRaw : 20,
        tolerancia_percentual: 5,
        itens: itensPayload
      })
    });

    mostrarAviso('Avaliação salva no histórico com sucesso.', 'success');
    await carregarAuditorias();
    if (aud.id) await verDetalheAuditoria(aud.id);
  } catch (err) {
    mostrarAviso(err.message);
  }
}

async function carregarAuditorias() {
  try {
    const { auditorias = [] } = await api('/api/auditorias');
    $('contador-auditorias').textContent = auditorias.length;
    const tbody = document.querySelector('#tabela-historico tbody');

    if (!auditorias.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">Nenhuma avaliação salva ainda.</td></tr>';
      return;
    }

    tbody.innerHTML = auditorias
      .map((a) => {
        const diff = Number(a.divergencia_total);
        const sinal = diff > 0 ? '+' : '';
        return `
          <tr>
            <td>#${a.id}</td>
            <td><strong>${a.titulo_obra}</strong></td>
            <td>${a.uf} • ${a.mes_referencia}</td>
            <td>${formatarMoeda(a.total_informado)}</td>
            <td>${formatarMoeda(a.total_referencia)}</td>
            <td>${sinal}${formatarMoeda(diff)}</td>
            <td style="text-align: right;">
              <button type="button" class="btn btn-secondary btn-sm" onclick="verDetalheAuditoria(${a.id})">Ver Parecer</button>
              <button type="button" class="btn btn-danger-ghost" onclick="excluirAuditoria(${a.id})">Excluir</button>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    console.error('Erro ao carregar avaliações:', err.message);
  }
}

async function verDetalheAuditoria(id) {
  auditoriaAtualId = id;
  const aud = await api(`/api/auditorias/${id}`);
  const itens = aud.itens || [];

  $('detalhe-id').textContent = aud.id;
  $('detalhe-subtitulo').textContent = `${aud.titulo_obra} • Base ${aud.uf} ${aud.mes_referencia} (${aud.regime})`;
  $('put-bdi').value = aud.bdi_aplicado;
  $('put-tolerancia').value = aud.tolerancia_percentual;
  $('box-xml').style.display = 'none';

  const cobrado = Number(aud.total_informado);
  const refComBdi = Number(aud.total_referencia);
  const bdi = Number(aud.bdi_aplicado);
  const custoDireto = refComBdi / (1 + bdi / 100);
  const diff = Number(aud.divergencia_total);
  const diffPerc = refComBdi > 0 ? (diff / refComBdi) * 100 : 0;

  $('cards-resumo').innerHTML = `
    <div class="kpi"><span>Valor Cobrado no Orçamento</span><strong>${formatarMoeda(cobrado)}</strong></div>
    <div class="kpi"><span>Custo Direto SINAPI (sem BDI)</span><strong>${formatarMoeda(custoDireto)}</strong></div>
    <div class="kpi"><span>Referência SINAPI + BDI (${bdi.toFixed(0)}%)</span><strong>${formatarMoeda(refComBdi)}</strong></div>
    <div class="kpi"><span>Variação Total</span><strong>${diff >= 0 ? '+' : ''}${formatarMoeda(diff)} (${diffPerc >= 0 ? '+' : ''}${diffPerc.toFixed(1)}%)</strong></div>
  `;

  document.querySelector('#tabela-resultado-itens tbody').innerHTML = itens
    .map((it) => {
      const totalCob = Number(it.quantidade) * Number(it.preco_unitario_informado);
      const totalRef = Number(it.quantidade) * Number(it.preco_unitario_referencia);
      const perc = Number(it.diferenca_percentual);
      return `
        <tr>
          <td><strong>${it.codigo_sinapi}</strong></td>
          <td>${it.descricao_informada || '-'}</td>
          <td>${it.quantidade}</td>
          <td>${formatarMoeda(totalCob)}</td>
          <td>${formatarMoeda(totalRef)}</td>
          <td>${perc >= 0 ? '+' : ''}${perc.toFixed(1)}%</td>
          <td class="status-${it.status}">${it.status}</td>
        </tr>
      `;
    })
    .join('');

  $('modal-parecer').classList.add('open');
}

function fecharModal() {
  $('modal-parecer')?.classList.remove('open');
}

function fecharModalPorFundo(event) {
  if (event.target.id === 'modal-parecer') fecharModal();
}

async function recalcularAuditoria() {
  if (!auditoriaAtualId) return;

  await api(`/api/auditorias/${auditoriaAtualId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      bdi_percentual: parseFloat($('put-bdi').value) || 0,
      tolerancia_percentual: parseFloat($('put-tolerancia').value) || 5
    })
  });

  await carregarAuditorias();
  await verDetalheAuditoria(auditoriaAtualId);
}

async function excluirAuditoria(id) {
  await api(`/api/auditorias/${id}`, { method: 'DELETE' });
  if (auditoriaAtualId === id) fecharModal();
  await carregarAuditorias();
}

async function exportarXml() {
  if (!auditoriaAtualId) return;
  const res = await fetch(`${API_BASE}/api/auditorias/${auditoriaAtualId}?formato=xml`);
  xmlAtualTexto = await res.text();
  $('xml-viewer').textContent = xmlAtualTexto;
  $('box-xml').style.display = 'block';
}

function baixarXmlAtual() {
  if (!xmlAtualTexto || !auditoriaAtualId) return;
  const blob = new Blob([xmlAtualTexto], { type: 'application/xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `auditoria_sinapi_${auditoriaAtualId}.xml`;
  a.click();
  URL.revokeObjectURL(url);
}

// ATUALIZAÇÃO DA BASE SINAPI (.XLSX)
async function importarPlanilhaSinapi() {
  limparAviso();
  const input = $('import-arquivo');

  if (!input.files.length) {
    mostrarAviso('Selecione uma planilha .xlsx oficial da Caixa.');
    return;
  }

  const formData = new FormData();
  formData.append('arquivo', input.files[0]);
  formData.append('uf', $('import-uf').value);
  formData.append('mes_referencia', $('import-mes').value);
  formData.append('regime', $('import-regime').value);

  try {
    mostrarAviso('Processando planilha SINAPI, aguarde...', 'success');
    const data = await api('/api/sinapi/importar', {
      method: 'POST',
      body: formData
    });

    mostrarAviso(`${data.mensagem} (${data.total_itens_importados} itens atualizados)`, 'success');
    input.value = '';
    await carregarReferencias();
  } catch (err) {
    mostrarAviso(err.message);
  }
}