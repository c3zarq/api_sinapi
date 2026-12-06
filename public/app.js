const API_BASE = window.location.port === '3000' ? '' : 'http://localhost:3000';

let catalogoSinapi = [];
let grupoAtivo = '';
let servicoSelecionado = null;
let itensOrcamento = [];
let auditoriaAtualId = null;
let xmlAtualTexto = '';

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
  if (!e.target.closest('.autocomplete-wrap')) {
    fecharSugestoes();
  }
});

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

function mostrarAviso(mensagem, tipo = 'error') {
  const box = document.getElementById('aviso-inline');
  if (!box) return;
  box.textContent = mensagem;
  box.className = `notice ${tipo}`;
}

function limparAviso() {
  const box = document.getElementById('aviso-inline');
  if (!box) return;
  box.className = 'notice hidden';
  box.textContent = '';
}

function trocarAba(tabId, btnEl) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));

  const painel = document.getElementById(tabId);
  if (painel) painel.classList.add('active');
  if (btnEl) btnEl.classList.add('active');
}

function extrairLista(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];

  const chaves = ['composicoes', 'dados', 'itens', 'resultados', 'referencias', 'auditorias'];
  for (const chave of chaves) {
    if (Array.isArray(payload[chave])) return payload[chave];
  }

  const arrays = Object.values(payload).filter(Array.isArray);
  const naoVazio = arrays.find((arr) => arr.length > 0);
  if (naoVazio) return naoVazio;
  if (arrays.length) return arrays[0];

  return [];
}

function getRefSelecionada() {
  const select = document.getElementById('filtro-referencia');
  const val = select ? select.value : '';
  if (!val) return { uf: 'RS', mes_referencia: '2026-10', regime: 'CSD' };
  const [uf, mes_referencia, regime] = val.split('|');
  return { uf, mes_referencia, regime };
}

async function carregarReferencias() {
  const select = document.getElementById('filtro-referencia');
  if (!select) return;

  select.innerHTML = '<option value="RS|2026-10|CSD">RS • 2026-10 (CSD)</option>';

  try {
    const res = await fetch(`${API_BASE}/api/sinapi/referencias`);
    if (res.ok) {
      const refs = extrairLista(await res.json());
      const validas = refs.filter((r) => r && r.uf && r.mes_referencia && r.regime);
      if (validas.length) {
        select.innerHTML = '';
        validas.forEach((r) => {
          const mes = String(r.mes_referencia).slice(0, 7);
          const opt = document.createElement('option');
          opt.value = `${r.uf}|${mes}|${r.regime}`;
          opt.textContent = `${r.uf} • ${mes} (${r.regime})`;
          select.appendChild(opt);
        });
      }
    }
  } catch (err) {
    console.warn('Usando referência padrão RS|2026-10|CSD:', err);
  }

  await carregarCatalogo();
}

async function carregarCatalogo() {
  const { uf, mes_referencia, regime } = getRefSelecionada();
  grupoAtivo = '';

  try {
    const params = new URLSearchParams({ uf, mes_referencia, regime });
    const res = await fetch(`${API_BASE}/api/sinapi?${params}`);
    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      throw new Error(body.detalhe || body.erro || `Erro HTTP ${res.status}`);
    }

    const itens = extrairLista(body);
    catalogoSinapi = itens.map((item) => ({
      codigo: String(item.codigo ?? item.codigo_sinapi ?? ''),
      grupo: item.grupo || 'Pintura',
      etapa: item.etapa || '',
      demaos: item.demaos || '',
      descricao: item.descricao || '',
      unidade: item.unidade || 'M2',
      custo_unitario: Number(item.custo_unitario ?? item.preco_sinapi ?? item.preco_unitario ?? 0)
    }));

    document.getElementById('qtd-base').textContent = catalogoSinapi.length;
  } catch (err) {
    mostrarAviso(`Não foi possível carregar o catálogo SINAPI: ${err.message}`, 'error');
    catalogoSinapi = [];
    document.getElementById('qtd-base').textContent = '0';
  }

  renderizarPillsAmbiente();
}

function renderizarPillsAmbiente() {
  const container = document.getElementById('filtros-ambiente');
  if (!container) return;

  const grupos = [...new Set(catalogoSinapi.map((c) => c.grupo).filter(Boolean))];
  container.innerHTML = '';

  const btnTodos = document.createElement('button');
  btnTodos.type = 'button';
  btnTodos.className = `filter-pill ${grupoAtivo === '' ? 'active' : ''}`;
  btnTodos.textContent = `Todos (${catalogoSinapi.length})`;
  btnTodos.onclick = () => {
    grupoAtivo = '';
    renderizarPillsAmbiente();
    filtrarSugestoes();
    abrirSugestoes();
  };
  container.appendChild(btnTodos);

  grupos.forEach((grupo) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-pill ${grupoAtivo === grupo ? 'active' : ''}`;
    btn.textContent = grupo;
    btn.onclick = () => {
      grupoAtivo = grupo;
      renderizarPillsAmbiente();
      filtrarSugestoes();
      abrirSugestoes();
    };
    container.appendChild(btn);
  });
}

function normalizarTexto(txt) {
  return String(txt || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function buscarNoCatalogo(termoBruto) {
  const termo = normalizarTexto(termoBruto.trim());
  const palavras = termo ? termo.split(/\s+/) : [];

  return catalogoSinapi.filter((item) => {
    if (grupoAtivo && item.grupo !== grupoAtivo) return false;
    if (!palavras.length) return true;
    const alvo = normalizarTexto(`${item.descricao} ${item.grupo} ${item.etapa} ${item.demaos} ${item.codigo}`);
    return palavras.every((p) => alvo.includes(p));
  });
}

function abrirSugestoes() {
  filtrarSugestoes();
  const box = document.getElementById('lista-sugestoes');
  if (box) box.classList.add('open');
}

function fecharSugestoes() {
  const box = document.getElementById('lista-sugestoes');
  if (box) box.classList.remove('open');
}

function filtrarSugestoes() {
  const box = document.getElementById('lista-sugestoes');
  const input = document.getElementById('busca-servico');
  if (!box || !input) return;

  servicoSelecionado = null;
  const filtrados = buscarNoCatalogo(input.value);

  box.innerHTML = '';
  if (!filtrados.length) {
    box.innerHTML = '<div class="suggestion-item"><div class="suggestion-meta">Nenhuma composição SINAPI encontrada para esse termo.</div></div>';
    return;
  }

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
  document.getElementById('busca-servico').value = item.descricao;
  document.getElementById('item-unidade').textContent = item.unidade;
  fecharSugestoes();
  document.getElementById('item-qtd').focus();
}

function adicionarItem() {
  limparAviso();
  const texto = document.getElementById('busca-servico').value.trim();
  const qtd = parseFloat(document.getElementById('item-qtd').value);

  // Caso o usuário tenha digitado sem clicar na lista, tenta resolver correspondência única
  if (!servicoSelecionado && texto) {
    const candidatos = buscarNoCatalogo(texto);
    if (candidatos.length === 1) {
      servicoSelecionado = candidatos[0];
    } else if (candidatos.length > 1) {
      mostrarAviso('Escolha uma das composições sugeridas na lista antes de incluir.', 'error');
      abrirSugestoes();
      return;
    }
  }

  if (!servicoSelecionado) {
    mostrarAviso('Selecione uma composição válida do catálogo SINAPI.', 'error');
    abrirSugestoes();
    return;
  }

  if (!qtd || qtd <= 0) {
    mostrarAviso('Informe uma quantidade maior que zero.', 'error');
    document.getElementById('item-qtd').focus();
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
  document.getElementById('busca-servico').value = '';
  document.getElementById('item-qtd').value = '';
  document.getElementById('item-unidade').textContent = 'm²';
  document.getElementById('busca-servico').focus();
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
  const contador = document.getElementById('qtd-itens-lista');
  if (contador) contador.textContent = itensOrcamento.length;
  if (!tbody) return;

  tbody.innerHTML = '';

  if (!itensOrcamento.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state">Nenhum serviço adicionado ainda. Selecione acima os itens do orçamento.</td></tr>';
    atualizarTotaisTempoReal();
    return;
  }

  itensOrcamento.forEach((it, idx) => {
    const subtotal = it.quantidade * it.custo_unitario;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        ${it.descricao}
        <span class="item-sub">${it.grupo} • Cód. SINAPI ${it.codigo_sinapi}</span>
      </td>
      <td><strong>${it.quantidade} ${it.unidade}</strong></td>
      <td>${formatarMoeda(it.custo_unitario)}</td>
      <td><strong>${formatarMoeda(subtotal)}</strong></td>
      <td style="text-align: right;">
        <button type="button" class="btn btn-danger-ghost" onclick="removerItemOrcamento(${idx})">Remover</button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  atualizarTotaisTempoReal();
}

function atualizarTotaisTempoReal() {
  const custoDireto = itensOrcamento.reduce((acc, it) => acc + (it.quantidade * it.custo_unitario), 0);
  const bdi = parseFloat(document.getElementById('obra-bdi')?.value) || 0;
  const tolerancia = 5;
  const totalComBdi = custoDireto * (1 + bdi / 100);

  document.getElementById('resumo-custo-direto').textContent = formatarMoeda(custoDireto);
  document.getElementById('resumo-com-bdi').textContent = formatarMoeda(totalComBdi);

  const valorCobrado = parseFloat(document.getElementById('valor-total-orcamento')?.value);
  const cardDiag = document.getElementById('card-diagnostico');
  const elDiff = document.getElementById('resumo-diferenca');
  const elStatus = document.getElementById('resumo-status');

  cardDiag.className = 'summary-card';

  if (!itensOrcamento.length || !valorCobrado || valorCobrado <= 0) {
    elDiff.textContent = '—';
    elStatus.textContent = itensOrcamento.length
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
  elDiff.textContent = `${sinal}${formatarMoeda(diff)} (${sinal}${perc.toFixed(1)}%)`;
  elStatus.textContent = `${status} • ${textoStatus}`;
}

async function salvarAuditoria() {
  limparAviso();

  if (!itensOrcamento.length) {
    mostrarAviso('Inclua pelo menos um serviço antes de salvar a avaliação.', 'error');
    return;
  }

  const valorTotalCobrado = parseFloat(document.getElementById('valor-total-orcamento').value);
  if (!valorTotalCobrado || valorTotalCobrado <= 0) {
    mostrarAviso('Informe o valor total cobrado na proposta antes de salvar.', 'error');
    document.getElementById('valor-total-orcamento').focus();
    return;
  }

  const somaBase = itensOrcamento.reduce((acc, it) => acc + (it.quantidade * it.custo_unitario), 0);
  const somaQtd = itensOrcamento.reduce((acc, it) => acc + it.quantidade, 0);

  let acumulado = 0;
  const itensPayload = itensOrcamento.map((it, idx) => {
    const peso = somaBase > 0
      ? (it.quantidade * it.custo_unitario) / somaBase
      : it.quantidade / somaQtd;

    let valorItem = Number((valorTotalCobrado * peso).toFixed(2));
    if (idx === itensOrcamento.length - 1) {
      valorItem = Number((valorTotalCobrado - acumulado).toFixed(2));
    }
    acumulado += valorItem;

    return {
      codigo_sinapi: it.codigo_sinapi,
      quantidade: it.quantidade,
      preco_unitario_cobrado: Number((valorItem / it.quantidade).toFixed(4))
    };
  });

  const { uf, mes_referencia, regime } = getRefSelecionada();
  const payload = {
    titulo_obra: document.getElementById('obra-titulo').value.trim() || 'Orçamento de Pintura',
    uf,
    mes_referencia,
    regime,
    bdi_percentual: parseFloat(document.getElementById('obra-bdi').value) || 20,
    tolerancia_percentual: 5,
    itens: itensPayload
  };

  try {
    const res = await fetch(`${API_BASE}/api/auditorias`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      mostrarAviso(data.detalhe || data.erro || `Erro HTTP ${res.status} ao salvar avaliação.`, 'error');
      return;
    }

    const idCriado = data.id || data.auditoria?.id;
    mostrarAviso('Avaliação salva no histórico com sucesso.', 'success');
    await carregarAuditorias();
    if (idCriado) {
      await verDetalheAuditoria(idCriado);
    }
  } catch (err) {
    mostrarAviso('Não foi possível conectar ao servidor da API.', 'error');
  }
}

async function carregarAuditorias() {
  try {
    const res = await fetch(`${API_BASE}/api/auditorias`);
    const lista = extrairLista(await res.json());

    const badge = document.getElementById('contador-auditorias');
    if (badge) badge.textContent = lista.length;

    const tbody = document.querySelector('#tabela-historico tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">Nenhuma avaliação salva ainda.</td></tr>';
      return;
    }

    lista.forEach((a) => {
      const cobrado = Number(a.valor_total_orcado ?? a.total_cobrado ?? 0);
      const ref = Number(a.total_referencia ?? a.total_referencia ?? 0);
      const diff = cobrado - ref;
      const sinal = diff > 0 ? '+' : '';

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>#${a.id}</td>
        <td><strong>${a.titulo_obra}</strong></td>
        <td>${a.uf || 'RS'} • ${a.mes_referencia || '2026-10'}</td>
        <td>${formatarMoeda(cobrado)}</td>
        <td>${formatarMoeda(ref)}</td>
        <td>${sinal}${formatarMoeda(diff)}</td>
        <td style="text-align: right;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="verDetalheAuditoria(${a.id})">Ver Parecer</button>
          <button type="button" class="btn btn-danger-ghost" onclick="excluirAuditoria(${a.id})">Excluir</button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    console.error('Erro ao carregar avaliações:', err);
  }
}

async function verDetalheAuditoria(id) {
  auditoriaAtualId = id;
  const res = await fetch(`${API_BASE}/api/auditorias/${id}`);
  const dados = await res.json();
  const aud = dados.auditoria || dados;
  const itens = dados.itens || aud.itens || [];

  document.getElementById('detalhe-id').textContent = aud.id;
  document.getElementById('detalhe-subtitulo').textContent =
    `${aud.titulo_obra} • Base ${aud.uf || 'RS'} ${aud.mes_referencia || '2026-10'} (${aud.regime || 'CSD'})`;
  document.getElementById('put-bdi').value = aud.bdi_aplicado ?? aud.bdi_percentual ?? 20;
  document.getElementById('put-tolerancia').value = aud.tolerancia_percentual ?? 5;
  document.getElementById('box-xml').style.display = 'none';

  const cobrado = Number(aud.total_informado ?? aud.valor_total_orcado ?? 0);
  const refComBdi = Number(aud.total_referencia ?? aud.valor_total_referencia ?? 0);
  const bdi = Number(aud.bdi_aplicado ?? aud.valor_total_referencia ?? 20);
  const custoDiretoSinapi = refComBdi / (1 + bdi / 100);
  const diff = cobrado - refComBdi;
  const diffPerc = refComBdi > 0 ? (diff / refComBdi) * 100 : 0;

  document.getElementById('cards-resumo').innerHTML = `
    <div class="kpi"><span>Valor Cobrado no Orçamento</span><strong>${formatarMoeda(cobrado)}</strong></div>
    <div class="kpi"><span>Custo Direto SINAPI (sem BDI)</span><strong>${formatarMoeda(custoDiretoSinapi)}</strong></div>
    <div class="kpi"><span>Referência SINAPI + BDI (${bdi.toFixed(0)}%)</span><strong>${formatarMoeda(refComBdi)}</strong></div>
    <div class="kpi"><span>Variação Total</span><strong>${diff >= 0 ? '+' : ''}${formatarMoeda(diff)} (${diffPerc >= 0 ? '+' : ''}${diffPerc.toFixed(1)}%)</strong></div>
  `;

  const tbody = document.querySelector('#tabela-resultado-itens tbody');
  tbody.innerHTML = '';

  itens.forEach((it) => {
    const totalCob = Number(it.quantidade) * Number(it.preco_unitario_informado ?? it.preco_unitario_cobrado ?? 0);
    const totalRef = Number(it.quantidade) * Number(it.preco_unitario_referencia ?? 0);
    const perc = Number(it.diferenca_percentual ?? (totalRef > 0 ? ((totalCob - totalRef) / totalRef) * 100 : 0));
    const status = it.status || it.status_diagnostico || 'CONFORME';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${it.codigo_sinapi}</strong></td>
      <td>${it.descrcao_informada || it.descricao || '-'}</td>
      <td>${it.quantidade}</td>
      <td>${formatarMoeda(totalCob)}</td>
      <td>${formatarMoeda(totalRef)}</td>
      <td>${perc >= 0 ? '+' : ''}${perc.toFixed(1)}%</td>
      <td class="status-${status}">${status}</td>
    `;
    tbody.appendChild(tr);
  });

  document.getElementById('modal-parecer').classList.add('open');
}

function fecharModal() {
  const modal = document.getElementById('modal-parecer');
  if (modal) modal.classList.remove('open');
}

function fecharModalPorFundo(event) {
  if (event.target.id === 'modal-parecer') {
    fecharModal();
  }
}

async function recalcularAuditoria() {
  if (!auditoriaAtualId) return;
  const payload = {
    bdi_percentual: parseFloat(document.getElementById('put-bdi').value) || 0,
    tolerancia_percentual: parseFloat(document.getElementById('put-tolerancia').value) || 5
  };

  const res = await fetch(`${API_BASE}/api/auditorias/${auditoriaAtualId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (res.ok) {
    await carregarAuditorias();
    await verDetalheAuditoria(auditoriaAtualId);
  }
}

async function excluirAuditoria(id) {
  const res = await fetch(`${API_BASE}/api/auditorias/${id}`, { method: 'DELETE' });
  if (res.ok) {
    if (auditoriaAtualId === id) fecharModal();
    await carregarAuditorias();
  }
}

async function exportarXml() {
  if (!auditoriaAtualId) return;
  const res = await fetch(`${API_BASE}/api/auditorias/${auditoriaAtualId}?formato=xml`);
  xmlAtualTexto = await res.text();

  document.getElementById('xml-viewer').textContent = xmlAtualTexto;
  document.getElementById('box-xml').style.display = 'block';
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

async function importarPlanilhaSinapi() {
  const input = document.getElementById('import-arquivo');
  if (!input.files.length) {
    mostrarAviso('Selecione uma planilha .xlsx oficial da Caixa.', 'error');
    return;
  }

  const formData = new FormData();
  formData.append('arquivo', input.files[0]);
  formData.append('uf', document.getElementById('import-uf').value);
  formData.append('mes_referencia', document.getElementById('import-mes').value);
  formData.append('regime', document.getElementById('import-regime').value);

  const res = await fetch(`${API_BASE}/api/sinapi/importar`, {
    method: 'POST',
    body: formData
  });
  const data = await res.json();

  if (!res.ok) {
    mostrarAviso(data.erro || 'Erro ao importar planilha.', 'error');
    return;
  }

  mostrarAviso(data.mensagem || 'Importação concluída com sucesso!', 'success');
  await carregarReferencias();
}