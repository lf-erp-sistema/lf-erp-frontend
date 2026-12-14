import api from './api.js';
import { getAuth } from './auth.js';
import { showToast, confirmarAcao } from './feedback.js';
import { gerarPIX } from './pix.js';
import { escapeHtml, buildFriendlyError, todayFortaleza, calcPeriodoLocal, debounce, formatCurrency } from './utils.js';
import { enhanceSelect } from './premiumSelect.js';

let _dropClickHandler = null;
let _crMoreClickHandler = null;
let _crLoadVersion = 0;

const state = {
  contas: [],
  resumo: {
    total: 0,
    total_pago: 0,
    total_pendente: 0,
    total_atrasado: 0,
    qtd_pago: 0,
    qtd_pendente: 0,
    qtd_atrasado: 0
  },
  clientes: [],
  clientesCarregados: false,
  clientesLoading: null,
  catalogoScope: '',
  filtros: {
    status: '',
    cliente_id: '',
    busca: ''
  },
  periodo: { preset: 'mesAtual', dataInicial: '', dataFinal: '' },
  pagina: 1,
  totalPaginas: 1,
  totalRegistros: 0,
  loading: false,
  ordem: 'data_vencimento',
  ordemDir: 'desc',
  alertFocus: false,
  selecionadas: new Set()
};

function salvarFiltrosCR() {
  try { sessionStorage.setItem('lf_filtros_cr', JSON.stringify(state.filtros)); } catch {}
}
function carregarFiltrosCR() {
  try {
    const s = JSON.parse(sessionStorage.getItem('lf_filtros_cr') || 'null');
    if (s) Object.assign(state.filtros, s);
  } catch {}
}

function showMessage(message, type = 'info') {
  const feedback = document.getElementById('contasReceberFeedback');

  if (feedback) {
    feedback.className = 'module-feedback';

    if (type === 'success') {
      feedback.classList.add('module-feedback--success');
    } else if (type === 'error') {
      feedback.classList.add('module-feedback--error');
    } else {
      feedback.classList.add('module-feedback--info');
    }

    feedback.textContent = message || '';
  }

  showToast(message, type);
}

function setLoading(value) {
  state.loading = value;
  document.getElementById('contasReceberContainer')?.setAttribute('aria-busy', String(value));

  const btnAtualizar = document.getElementById('btnAtualizarContasReceber');
  const btnFiltrar = document.getElementById('btnFiltrarContasReceber');
  const btnLimpar = document.getElementById('btnLimparFiltrosContasReceber');

  if (btnAtualizar) btnAtualizar.disabled = value;
  if (btnFiltrar) btnFiltrar.disabled = value;
  if (btnLimpar) btnLimpar.disabled = value;

  if (btnAtualizar) {
    btnAtualizar.innerHTML = value
      ? '<i class="fa-solid fa-spinner fa-spin"></i> Atualizando...'
      : '<i class="fa-solid fa-rotate"></i> Atualizar';
  }
}


export async function initContasReceberModule() {
  const loadVersion = ++_crLoadVersion;
  try {
    state.loading = true;
    garantirEscopoCatalogo();
    carregarFiltrosCR();
    if (!state.periodo.dataInicial) {
      const datas = calcPeriodoLocal(state.periodo.preset);
      state.periodo.dataInicial = datas.dataInicial;
      state.periodo.dataFinal = datas.dataFinal;
    }
    renderSkeleton();

    const [atual] = await Promise.all([
      carregarContas(loadVersion),
      // Um filtro de cliente restaurado precisa do catálogo para exibir o nome correto.
      state.filtros.cliente_id ? carregarClientes() : Promise.resolve()
    ]);
    if (!atual || loadVersion !== _crLoadVersion) return;

    _sortItems();
    render();
  } catch (error) {
    if (loadVersion !== _crLoadVersion) return;
    console.error('Erro ao iniciar contas a receber:', error);
    const message = buildFriendlyError(error);
    renderErro(message);
    showMessage(message, 'error');
  } finally {
    if (loadVersion === _crLoadVersion) setLoading(false);
  }
}

function garantirEscopoCatalogo() {
  const auth = getAuth();
  const scope = `${auth?.user?.id || ''}:${api.getEmpresaId() || ''}`;
  if (state.catalogoScope && state.catalogoScope !== scope) {
    state.clientes = [];
    state.clientesCarregados = false;
    state.clientesLoading = null;
  }
  state.catalogoScope = scope;
}

async function carregarClientes({ force = false } = {}) {
  if (state.clientesCarregados && !force) return;
  if (state.clientesLoading && !force) return state.clientesLoading;

  const request = api.getContasReceberClientes({ force })
    .then((response) => {
      state.clientes = Array.isArray(response) ? response : [];
      state.clientesCarregados = true;
    })
    .finally(() => { state.clientesLoading = null; });

  state.clientesLoading = request;
  return request;
}

async function carregarContas(loadVersion) {
  const filtrosGlobais = getFiltrosGlobais();

  const response = await api.getContasReceber({
    incluir_recebidos_parciais: false,
    ...filtrosGlobais,
    ...state.filtros,
    // A API aplica esta ordenação antes de paginar. Isso mantém a página 1
    // realmente com os vencimentos mais recentes, mesmo com muitos clientes.
    ordem: state.ordem,
    ordem_dir: state.ordemDir,
    page: state.pagina,
    limit: 50
  });

  // Uma troca rápida de mês pode terminar antes da consulta anterior.
  if (loadVersion !== _crLoadVersion) return false;
  state.selecionadas.clear();

  state.contas = Array.isArray(response?.contas) ? response.contas : [];

  state.resumo = response?.resumo || {
    total: 0,
    total_pago: 0,
    total_pendente: 0,
    total_atrasado: 0,
    qtd_pago: 0,
    qtd_pendente: 0,
    qtd_atrasado: 0
  };

  if (response?.paginacao) {
    state.totalPaginas = response.paginacao.total_paginas || 1;
    state.totalRegistros = response.paginacao.total || 0;
  }
  return true;
}

function getFiltrosGlobais() {
  return {
    empresa_id:   api.getEmpresaId(),
    data_inicial: state.periodo.dataInicial,
    data_final:   state.periodo.dataFinal,
    busca:        state.filtros.busca || ''
  };
}

function renderSkeleton() {
  const container = document.getElementById('contasReceberContainer');
  if (!container) return;

  const skRow = (cols) => `
    <div class="skeleton-row">
      ${cols.map((w, i) => `<span class="skeleton ${i === cols.length - 1 ? 'skeleton-badge' : 'skeleton-text'}" style="flex:${w}"></span>`).join('')}
    </div>`;

  container.innerHTML = `
    <section class="module-card">
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:20px">
        ${Array.from({length:3},()=>`
          <div class="mini-stat" style="display:flex;flex-direction:column;gap:8px">
            <span class="skeleton skeleton-text" style="width:50%"></span>
            <span class="skeleton skeleton-value"></span>
          </div>`).join('')}
      </div>
      <div style="padding:4px 0">
        ${[[3,1,1,1],[3,1,1,1],[3,1,1,1],[3,1,1,1],[3,1,1,1],[3,1,1,1]].map(skRow).join('')}
      </div>
    </section>`;
}

function calcAlertasVencCR() {
  const today = todayFortaleza();
  const d7 = new Date(`${today}T00:00:00`); d7.setDate(d7.getDate() + 7);
  const in7 = d7.toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
  let atrasadas = 0, valAtrasadas = 0, hoje = 0, valHoje = 0, prox7 = 0, valProx7 = 0;
  state.contas.forEach(c => {
    const st = normalizarStatus(c.status);
    if (st === 'pago') return;
    const venc = (c.data_vencimento || '').split('T')[0];
    if (!venc) return;
    const val = parseFloat(c.valor || 0);
    if (st === 'atrasado' || st === 'parcial_atrasado' || venc < today) {
      atrasadas++; valAtrasadas += val;
    } else if (venc === today) {
      hoje++; valHoje += val;
    } else if (venc > today && venc <= in7) {
      prox7++; valProx7 += val;
    }
  });
  return { atrasadas, valAtrasadas, hoje, valHoje, prox7, valProx7 };
}

function renderAlertasVencCR() {
  const { atrasadas, valAtrasadas, hoje, valHoje, prox7, valProx7 } = calcAlertasVencCR();
  if (!atrasadas && !hoje && !prox7) return '';
  const fmtC = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const insight = (label, qtd, val, tone, icon, action = '') => qtd ? `
    <article class="cr-alert-insight cr-alert-insight--${tone}">
      <span class="cr-alert-insight__icon"><i class="fa-solid ${icon}"></i></span>
      <div class="cr-alert-insight__content">
        <span class="cr-alert-insight__eyebrow">${label}</span>
        <strong>${qtd} título${qtd !== 1 ? 's' : ''} · ${fmtC(val)}</strong>
      </div>
      ${action}
    </article>` : '';
  return `
    <section class="cr-alertas-venc" aria-label="Alertas de vencimento">
      ${insight(
        'Atenção necessária', atrasadas, valAtrasadas, 'danger', 'fa-triangle-exclamation',
        state.alertFocus && state.filtros.status === 'atrasado'
          ? '<button type="button" class="cr-alert-insight__action" data-cr-alert-action="back"><i class="fa-solid fa-arrow-left"></i> Voltar à visão geral</button>'
          : '<button type="button" class="cr-alert-insight__action" data-cr-alert-filter="atrasado">Ver títulos <i class="fa-solid fa-arrow-right"></i></button>'
      )}
      ${insight('Vencem hoje', hoje, valHoje, 'warning', 'fa-calendar-day')}
      ${insight('Próximos 7 dias', prox7, valProx7, 'info', 'fa-calendar-week')}
    </section>`;
}

function _sortItems() {
  const { ordem, ordemDir } = state;
  state.contas.sort((a, b) => {
    let va = a[ordem] ?? '';
    let vb = b[ordem] ?? '';
    if (ordem === 'valor') {
      va = parseFloat(va) || 0;
      vb = parseFloat(vb) || 0;
      return ordemDir === 'asc' ? va - vb : vb - va;
    }
    if (ordem === 'data_vencimento' || ordem === 'data_pagamento') {
      va = String(va).slice(0, 10);
      vb = String(vb).slice(0, 10);
    }
    const cmp = String(va).localeCompare(String(vb), 'pt-BR', { sensitivity: 'base' });
    return ordemDir === 'asc' ? cmp : -cmp;
  });
}

function _highlight(text, term) {
  if (!term) return escapeHtml(text || '');
  const escaped = escapeHtml(text || '');
  const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escaped.replace(new RegExp(`(${safe})`, 'gi'), '<mark class="cr-hl">$1</mark>');
}

function getStatusIconClass(status, dataVencimento) {
  const st = normalizarStatus(status);
  if (st === 'pago') return 'verde';
  const hoje = todayFortaleza();
  const venc = (dataVencimento || '').split('T')[0];
  if (!venc || venc < hoje || st === 'atrasado' || st === 'parcial_atrasado') return 'vermelho';
  const diffDays = Math.round((new Date(`${venc}T12:00:00`) - new Date(`${hoje}T12:00:00`)) / 86400000);
  if (diffDays <= 3) return 'amarelo';
  return 'cinza';
}

function getStatusIconHtml(conta) {
  const cor = getStatusIconClass(conta.status, conta.data_vencimento);
  const cfg = {
    verde:    { fa: 'fa-solid fa-circle-check',      title: 'Recebido — clique para estornar' },
    vermelho: { fa: 'fa-solid fa-circle-xmark',       title: 'Vencido — clique para registrar recebimento' },
    amarelo:  { fa: 'fa-solid fa-circle-exclamation', title: 'Vence em breve — clique para registrar recebimento' },
    cinza:    { fa: 'fa-regular fa-clock',            title: 'Pendente — clique para registrar recebimento' }
  };
  const { fa, title } = cfg[cor];
  return `<button class="cr-status-icon cr-status-icon--${cor}" data-action="toggle-status-cr" data-id="${conta.id}" title="${title}" type="button"><i class="${fa}"></i></button>`;
}

function exportarCSV() {
  const contas = state.contas;
  if (!contas.length) { showMessage('Nenhuma conta para exportar.', 'error'); return; }
  const sep = ';';
  const q = s => `"${String(s || '').replace(/"/g, '""')}"`;
  const headers = ['ID','Cliente','Descrição','Parcela','Vencimento','Valor (R$)','Status','Data Pagamento'];
  const rows = contas.map(c => [
    c.id,
    q(c.cliente_nome || c.cliente_nome_manual || ''),
    q(c.observacao || c.descricao || ''),
    Number(c.total_parcelas || 1) > 1 ? `${c.parcela}/${c.total_parcelas}` : '',
    (c.data_vencimento || '').slice(0, 10),
    Number(c.valor || 0).toFixed(2).replace('.', ','),
    c.status || '',
    (c.data_pagamento || '').slice(0, 10)
  ].join(sep));
  const csv = '﻿' + [headers.join(sep), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url;
  a.download = `contas-receber-${todayFortaleza()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  showMessage(`${contas.length} conta(s) exportada(s).`, 'success');
}

async function baixarEmLote(contas, dataPagamento, formaPagamento) {
  let ok = 0, erros = 0;
  for (const conta of contas) {
    try {
      await api.baixarContaReceber(conta.id, {
        valor_pago: Number(conta.valor),
        data_pagamento: dataPagamento,
        forma_pagamento: formaPagamento
      });
      ok++;
      conta.status = 'pago';
    } catch { erros++; }
  }
  return { ok, erros };
}

function abrirModalBaixaLote(contas) {
  if (document.getElementById('crLoteModal')) return;
  _injectCrNcStyles();
  const totalCentavos = contas.reduce((total, conta) => total + Math.round(Number(conta.valor) * 100), 0);
  const linhas = contas.map(conta => `
    <li>
      <div>
        <strong>${escapeHtml(conta.cliente_nome || conta.cliente_nome_manual || 'Cliente não informado')}</strong>
        <small>Título #${escapeHtml(conta.id)} · Venc. ${escapeHtml(formatDate(conta.data_vencimento))}</small>
      </div>
      <span>${formatCurrency(conta.valor)}</span>
    </li>`).join('');
  const modal = document.createElement('dialog');
  modal.id = 'crLoteModal';
  modal.setAttribute('aria-labelledby', 'crLoteTitulo');
  modal.innerHTML = `
    <header class="cr-lote-cabecalho">
      <h2 id="crLoteTitulo">Recebimento em lote</h2>
      <button class="icon-button" type="button" id="fecharCrLote" aria-label="Fechar" autofocus>
        <span aria-hidden="true">×</span>
      </button>
    </header>
    <div class="cr-lote-corpo">
      <div class="cr-lote-total">
        <span>Total a receber</span>
        <strong>${formatCurrency(totalCentavos / 100)}</strong>
      </div>
      <form id="crLoteForm" class="cr-lote-campos">
        <label for="crLoteData">Data do recebimento
          <input type="date" id="crLoteData" value="${todayFortaleza()}" required>
        </label>
        <label for="crLoteForma">Forma de pagamento
          <select id="crLoteForma" required>
            <option value="dinheiro">Dinheiro</option>
            <option value="pix">PIX</option>
            <option value="cartao_debito">Cartão de débito</option>
            <option value="cartao_credito">Cartão de crédito</option>
            <option value="transferencia">Transferência</option>
            <option value="boleto">Boleto</option>
            <option value="promissoria">Promissória</option>
          </select>
        </label>
      </form>
      <section aria-labelledby="crLoteContagem">
        <h3 id="crLoteContagem">${contas.length} ${contas.length === 1 ? 'conta a receber' : 'contas a receber'}</h3>
        <ul class="cr-lote-contas">${linhas}</ul>
      </section>
    </div>
    <footer class="cr-lote-rodape">
      <button class="btn btn-light" type="button" id="cancelarCrLote">Cancelar</button>
      <button class="btn btn-primary" type="submit" id="confirmarCrLote" form="crLoteForm">Confirmar recebimento</button>
    </footer>`;
  const formulario = modal.querySelector('form');
  const confirmar = modal.querySelector('#confirmarCrLote');
  const cancelar = modal.querySelector('#cancelarCrLote');
  const fechar = modal.querySelector('#fecharCrLote');
  document.body.appendChild(modal);
  modal.addEventListener('close', () => modal.remove(), { once: true });
  modal.addEventListener('cancel', event => { if (confirmar.disabled) event.preventDefault(); });
  fechar.addEventListener('click', () => modal.close());
  cancelar.addEventListener('click', () => modal.close());
  modal.addEventListener('click', event => {
    if (event.target !== modal || confirmar.disabled) return;
    const rect = modal.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) modal.close();
  });
  formulario.addEventListener('submit', async event => {
    event.preventDefault();
    if (confirmar.disabled) return;
    const data = formulario.querySelector('#crLoteData');
    const forma = formulario.querySelector('#crLoteForma');
    for (const controle of [confirmar, cancelar, fechar, data, forma]) controle.disabled = true;
    confirmar.textContent = 'Registrando…';
    const { ok, erros } = await baixarEmLote(contas, data.value, forma.value);
    modal.close();
    state.selecionadas.clear();
    _atualizarBarraLote();
    await recarregar();
    showMessage(`${ok} recebida(s)${erros ? `, ${erros} erro(s)` : ''}.`, erros ? 'error' : 'success');
  });
  modal.showModal();
}

function resumoSelecao() {
  const n = state.selecionadas.size;
  const total = state.contas.reduce((soma, conta) =>
    state.selecionadas.has(String(conta.id)) ? soma + Number(conta.valor || 0) : soma, 0);
  return `${n} ${n === 1 ? 'título selecionado' : 'títulos selecionados'} · ${formatCurrency(total)}`;
}

function _atualizarBarraLote() {
  const bar = document.getElementById('crLoteBar');
  if (!bar) return;
  const n = state.selecionadas.size;
  if (n === 0) {
    bar.style.display = 'none';
    document.getElementById('crCheckAll') && (document.getElementById('crCheckAll').checked = false);
  } else {
    bar.style.display = 'flex';
    const span = document.getElementById('crLoteCount');
    if (span) span.textContent = resumoSelecao();
  }
  // sync individual checkboxes
  document.querySelectorAll('.cr-check-item').forEach(chk => {
    chk.checked = state.selecionadas.has(chk.dataset.id);
  });
  // sync checkAll
  const all = document.getElementById('crCheckAll');
  if (all && state.contas.length) all.checked = state.selecionadas.size === state.contas.length;
}

function getDiasAtrasoText(dataVencimento) {
  if (!dataVencimento) return 'Atrasado';
  const hoje = new Date(`${todayFortaleza()}T12:00:00`);
  const venc = new Date(`${String(dataVencimento).slice(0, 10)}T12:00:00`);
  const dias = Math.round((hoje - venc) / 86400000);
  return dias > 0 ? `${dias} dia${dias !== 1 ? 's' : ''} em atraso` : 'Atrasado';
}

function _gerarMsgCobranca(abertas, _total, clienteNome) {
  const fmt = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDt = (d) => {
    if (!d) return 'sem data';
    const [y, m, day] = String(d).slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  };

  // Filtra apenas parcelas do mês atual
  const hoje = todayFortaleza();
  const mesAtual = hoje.slice(0, 7); // "YYYY-MM"
  const doMes = abertas.filter(c => String(c.data_vencimento || '').slice(0, 7) === mesAtual);
  const lista = doMes.length ? doMes : abertas; // fallback: tudo se não há nada no mês

  // Agrupa por data de vencimento (ordem cronológica)
  const grupos = new Map();
  [...lista]
    .sort((a, b) => String(a.data_vencimento || '').localeCompare(String(b.data_vencimento || '')))
    .forEach(c => {
      const chave = String(c.data_vencimento || '').slice(0, 10);
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(c);
    });

  const blocos = [];
  grupos.forEach((itens, dt) => {
    const dtLabel = fmtDt(dt);
    const sub = itens.map(c => {
      const desc = (c.observacao || 'Produto').trim();
      const parc = c.parcela != null && c.total_parcelas != null ? ` (${c.parcela}/${c.total_parcelas})` : '';
      return `  ↳ ${desc}${parc} — R$ ${fmt(c.valor)}`;
    });
    blocos.push(`• *Vence ${dtLabel}*:\n${sub.join('\n')}`);
  });

  const totalMes = lista.reduce((s, c) => s + Number(c.valor), 0);
  const primeiro = clienteNome ? clienteNome.trim().split(' ')[0] : '';
  const saudacao = primeiro ? `Olá, ${primeiro}! Seguem suas parcelas deste mês:\n\n` : 'Parcelas deste mês:\n\n';
  return `${saudacao}${blocos.join('\n\n')}\n\n*Total: R$ ${fmt(totalMes)}*`;
}

async function abrirVisaoCliente(clienteId, clienteNome) {
  document.getElementById('crVisaoClienteModal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'crVisaoClienteModal';
  modal.className = 'modal-overlay cr-detail-overlay';
  modal.innerHTML = `
    <div class="modal-card cr-detail-card">
      <div class="cr-detail-header">
        <div>
          <span class="cr-detail-eyebrow">Visão do cliente</span>
          <h3>${escapeHtml(clienteNome || 'Cliente')}</h3>
          <p id="crVCTel" style="color:var(--text-muted)">Carregando...</p>
        </div>
        <button class="icon-button" type="button" id="fecharCrVC" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="cr-detail-body" id="crVCBody">
        ${Array.from({length: 4}).map(() => '<div class="skeleton-line" style="height:48px;margin-bottom:10px;border-radius:10px"></div>').join('')}
      </div>
      <div class="cr-detail-footer" id="crVCFooter">
        <button class="btn btn-light" type="button" id="fecharCrVCFooter">Fechar</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  const fechar = () => modal.remove();
  document.getElementById('fecharCrVC')?.addEventListener('click', fechar);
  document.getElementById('fecharCrVCFooter')?.addEventListener('click', fechar);
  modal.addEventListener('click', (e) => { if (e.target === modal) fechar(); });

  try {
    const [hist, contasResp] = await Promise.all([
      api.getHistoricoFinanceiroCliente(clienteId),
      api.getContasReceber({
        empresa_id: api.getEmpresaId(),
        data_inicial: '2000-01-01',
        data_final: '2099-12-31',
        cliente_id: clienteId,
        busca: '', status: '', page: 1, limit: 500
      })
    ]);

    const cliente   = hist?.cliente  || {};
    const todas     = contasResp?.contas || [];
    const abertas   = todas.filter(c => !['pago','cancelado','estornado'].includes(normalizarStatus(c.status)));
    const pagas     = todas.filter(c => normalizarStatus(c.status) === 'pago');
    const atrasadas = abertas.filter(c => ['atrasado','parcial_atrasado'].includes(normalizarStatus(c.status)));
    const totalAberto = abertas.reduce((s, c) => s + Number(c.valor || 0), 0);
    const totalPago   = pagas.reduce((s, c) => s + Number(c.valor || 0), 0);

    const telEl = document.getElementById('crVCTel');
    if (telEl) telEl.textContent = cliente.telefone || 'Sem telefone cadastrado';

    // Grupos de parcelas por produto (para barra de progresso)
    const grupos = new Map();
    for (const c of todas) {
      const chave = (c.observacao || 'Conta a receber').trim();
      if (!grupos.has(chave)) grupos.set(chave, { pagas: 0, abertas: 0, total_parcelas: 0 });
      const g = grupos.get(chave);
      if (normalizarStatus(c.status) === 'pago') g.pagas++;
      else g.abertas++;
      if (Number(c.total_parcelas || 1) > g.total_parcelas) g.total_parcelas = Number(c.total_parcelas || 1);
    }

    const progressBars = Array.from(grupos.entries())
      .filter(([, g]) => g.total_parcelas > 1)
      .map(([nome, g]) => {
        const pct = Math.round((g.pagas / g.total_parcelas) * 100);
        return `<div class="cr-vc-progress">
          <div class="cr-vc-progress__label"><span>${escapeHtml(nome)}</span><span>${g.pagas}/${g.total_parcelas} pagas</span></div>
          <div class="cr-vc-progress__bar"><div class="cr-vc-progress__fill" style="width:${pct}%"></div></div>
        </div>`;
      }).join('');

    const linhasAbertas = abertas.map(c => {
      const st  = normalizarStatus(c.status);
      const cor = getStatusIconClass(st, c.data_vencimento);
      const chip = st === 'atrasado' || st === 'parcial_atrasado'
        ? getDiasAtrasoText(c.data_vencimento) : getVencimentoInfo(c.data_vencimento);
      return `<div class="cr-vc-row">
        <div class="cr-vc-row__icon">${getStatusIconHtml(c)}</div>
        <div class="cr-vc-row__info">
          <strong>${escapeHtml(c.observacao || 'Conta a receber')}</strong>
          <small>${Number(c.total_parcelas || 1) > 1 ? `Parcela ${c.parcela}/${c.total_parcelas} · ` : ''}${formatDate(c.data_vencimento)}</small>
        </div>
        <div class="cr-vc-row__valor">
          <strong>${formatCurrency(c.valor)}</strong>
          <span class="cr-venc-chip cr-venc-chip--${cor}">${chip}</span>
        </div>
        <div class="cr-vc-row__acao">
          <button class="btn btn-sm btn-primary" type="button" data-action="baixar-vc" data-id="${c.id}">
            <i class="fa-solid fa-check"></i> Baixar
          </button>
        </div>
      </div>`;
    }).join('');

    const body = document.getElementById('crVCBody');
    if (!body) return;
    body.innerHTML = `
      <section class="cr-detail-summary" style="margin-bottom:14px">
        <article class="cr-detail-summary__main">
          <span>Em aberto</span>
          <strong>${formatCurrency(totalAberto)}</strong>
          <small>${abertas.length} parcela${abertas.length !== 1 ? 's' : ''}</small>
        </article>
        <article>
          <span>Atrasadas</span>
          <strong style="color:var(--danger)">${atrasadas.length}</strong>
          <small>${formatCurrency(atrasadas.reduce((s,c)=>s+Number(c.valor||0),0))}</small>
        </article>
        <article>
          <span>Já recebido</span>
          <strong style="color:var(--success)">${formatCurrency(totalPago)}</strong>
          <small>${pagas.length} parcela${pagas.length !== 1 ? 's' : ''}</small>
        </article>
        <article>
          <span>Total histórico</span>
          <strong>${formatCurrency(totalAberto + totalPago)}</strong>
        </article>
      </section>

      ${progressBars ? `
      <section class="cr-detail-section" style="margin-bottom:14px">
        <div class="cr-detail-section__header"><div><h4>Progresso de parcelas</h4><p>Por produto / serviço</p></div></div>
        <div style="padding:12px 16px;display:flex;flex-direction:column;gap:10px;">${progressBars}</div>
      </section>` : ''}

      ${abertas.length ? `
      <section class="cr-detail-section">
        <div class="cr-detail-section__header">
          <div><h4>Parcelas em aberto</h4><p>${abertas.length} parcela${abertas.length !== 1 ? 's' : ''} · ${formatCurrency(totalAberto)}</p></div>
        </div>
        <div class="cr-vc-list">${linhasAbertas}</div>
      </section>` : `
      <div style="padding:32px;text-align:center;color:var(--text-muted)">
        <i class="fa-solid fa-circle-check" style="font-size:2rem;color:#16a34a;display:block;margin-bottom:8px"></i>
        <strong style="color:var(--text)">Tudo em dia!</strong><br>
        <span>Nenhuma parcela em aberto.</span>
      </div>`}
    `;

    body.querySelectorAll("[data-action='baixar-vc']").forEach(btn => {
      btn.addEventListener('click', () => {
        const conta = todas.find(c => String(c.id) === btn.dataset.id);
        if (!conta) return;
        fechar();
        abrirModalBaixaConta(conta);
      });
    });

    // Footer com WhatsApp
    let tel = (cliente.telefone || '').replace(/\D/g, '');
    if (tel.length === 11 || tel.length === 10) tel = '55' + tel;
    const waUrl = tel.length >= 12 && abertas.length
      ? `https://wa.me/${tel}?text=${encodeURIComponent(_gerarMsgCobranca(abertas, totalAberto, clienteNome))}`
      : null;

    const footer = document.getElementById('crVCFooter');
    if (footer) {
      footer.innerHTML = `
        ${waUrl
          ? `<a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-success">
               <i class="fa-brands fa-whatsapp"></i> Enviar cobrança
             </a>`
          : abertas.length
            ? `<button class="btn btn-light" type="button" disabled title="Telefone não cadastrado neste cliente" style="opacity:.55;cursor:not-allowed">
                 <i class="fa-brands fa-whatsapp"></i> Sem telefone
               </button>`
            : ''}
        <button class="btn btn-light" type="button" id="fecharCrVCFooter2">Fechar</button>`;
      document.getElementById('fecharCrVCFooter2')?.addEventListener('click', fechar);
    }

  } catch (err) {
    const body = document.getElementById('crVCBody');
    if (body) body.innerHTML = `<div class="module-feedback module-feedback--error">${escapeHtml(buildFriendlyError(err))}</div>`;
  }
}

function mostrarPopoverBaixa(btn, conta) {
  document.getElementById('crStatusPopover')?.remove();
  const rect = btn.getBoundingClientRect();
  const hojeISO = todayFortaleza();
  const formaAtual = (conta.forma_pagamento || '').toLowerCase();

  const pop = document.createElement('div');
  pop.id = 'crStatusPopover';
  pop.className = 'cr-popover';
  pop.style.cssText = `top:${rect.bottom + window.scrollY + 6}px;left:${Math.max(8, Math.min(rect.left + window.scrollX - 10, window.innerWidth - 272))}px`;

  const selOpt = (val, label) =>
    `<option value="${val}" ${formaAtual === val || (val === 'promissoria' && formaAtual.includes('promiss')) ? 'selected' : ''}>${label}</option>`;

  pop.innerHTML = `
    <div class="cr-popover__header">
      <span class="cr-popover__cliente">${escapeHtml(conta.cliente_nome || 'Cliente')}</span>
      <span class="cr-popover__valor">${formatCurrency(conta.valor)}</span>
    </div>
    ${conta.observacao ? `<div class="cr-popover__desc">${escapeHtml(conta.observacao.slice(0, 40))}${conta.observacao.length > 40 ? '…' : ''}</div>` : ''}
    <div class="cr-popover__fields">
      <input type="date" id="crPopData" class="cr-popover__input" value="${hojeISO}">
      <select id="crPopForma" class="cr-popover__input">
        <option value="">Forma de pagamento</option>
        ${selOpt('dinheiro','Dinheiro')}
        ${selOpt('pix','PIX')}
        ${selOpt('promissoria','Promissória')}
        ${selOpt('cartao_credito','Cartão crédito')}
        ${selOpt('cartao_debito','Cartão débito')}
        ${selOpt('transferencia','Transferência')}
        ${selOpt('boleto','Boleto')}
      </select>
    </div>
    <div class="cr-popover__btns">
      <button class="btn btn-primary btn-sm" id="crPopConfirmar" type="button"><i class="fa-solid fa-check"></i> Confirmar</button>
      <button class="btn btn-light btn-sm" id="crPopCancelar" type="button">Cancelar</button>
    </div>`;

  document.body.appendChild(pop);

  const fechar = () => {
    pop.remove();
    document.removeEventListener('click', outsideClick);
    document.removeEventListener('keydown', escKey);
  };
  const outsideClick = (e) => { if (!pop.contains(e.target) && e.target !== btn) fechar(); };
  const escKey = (e) => { if (e.key === 'Escape') fechar(); };
  setTimeout(() => { document.addEventListener('click', outsideClick); document.addEventListener('keydown', escKey); }, 0);

  document.getElementById('crPopCancelar')?.addEventListener('click', fechar);
  document.getElementById('crPopConfirmar')?.addEventListener('click', async () => {
    const data = document.getElementById('crPopData')?.value;
    const forma = document.getElementById('crPopForma')?.value || '';
    if (!data) { showToast('Informe a data do recebimento.', 'error'); return; }
    const btnConf = document.getElementById('crPopConfirmar');
    if (btnConf) { btnConf.disabled = true; btnConf.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'; }
    try {
      await api.baixarContaReceber(conta.id, {
        valor_pago: Number(conta.valor),
        data_pagamento: data,
        ...(forma ? { forma_pagamento: forma } : {})
      });
      fechar();
      const idx = state.contas.findIndex(c => String(c.id) === String(conta.id));
      if (idx !== -1) {
        const val = Number(conta.valor || 0);
        const stOld = normalizarStatus(conta.status);
        state.contas[idx].status = 'pago';
        state.contas[idx].data_pagamento = data;
        state.resumo.total_pago = (state.resumo.total_pago || 0) + val;
        state.resumo.qtd_pago = (state.resumo.qtd_pago || 0) + 1;
        if (stOld === 'atrasado' || stOld === 'parcial_atrasado') {
          state.resumo.total_atrasado = Math.max(0, (state.resumo.total_atrasado || 0) - val);
          state.resumo.qtd_atrasado = Math.max(0, (state.resumo.qtd_atrasado || 0) - 1);
        } else {
          state.resumo.total_pendente = Math.max(0, (state.resumo.total_pendente || 0) - val);
          state.resumo.qtd_pendente = Math.max(0, (state.resumo.qtd_pendente || 0) - 1);
        }
      }
      render();
      showToast('Recebimento registrado!', 'success');
    } catch (err) {
      showToast(buildFriendlyError(err), 'error');
      if (btnConf) { btnConf.disabled = false; btnConf.innerHTML = '<i class="fa-solid fa-check"></i> Confirmar'; }
    }
  });
}

function render() {
  const container = document.getElementById('contasReceberContainer');
  if (!container) return;

  const si = col => state.ordem === col
    ? (state.ordemDir === 'asc' ? ' <span class="sort-icon sort-icon--asc">↑</span>' : ' <span class="sort-icon sort-icon--desc">↓</span>')
    : ' <span class="sort-icon sort-icon--idle">⇅</span>';

  container.innerHTML = `
    <section class="module-card cr-module-card">
      <div id="contasReceberFeedback" class="module-feedback"></div>

      ${renderAlertasVencCR()}

      <div class="cl-tb-kpi-strip">
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Total de títulos</span>
          <span class="cl-tb-kpi-val">${formatCurrency(state.resumo.total)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${state.totalRegistros || state.contas.length} ${(state.totalRegistros || state.contas.length) === 1 ? 'registro' : 'registros'}</span>
        </div>
        <div class="cl-tb-kpi-sep"></div>
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Pendentes</span>
          <span class="cl-tb-kpi-val cl-tb-kpi-warn">${formatCurrency(state.resumo.total_pendente)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${Number(state.resumo.qtd_pendente || 0)} ${Number(state.resumo.qtd_pendente) === 1 ? 'título' : 'títulos'}</span>
        </div>
        <div class="cl-tb-kpi-sep"></div>
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Atrasados</span>
          <span class="cl-tb-kpi-val cl-tb-kpi-danger">${formatCurrency(state.resumo.total_atrasado)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${Number(state.resumo.qtd_atrasado || 0)} ${Number(state.resumo.qtd_atrasado) === 1 ? 'título' : 'títulos'}</span>
        </div>
        <div class="cl-tb-kpi-sep"></div>
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Recebidos</span>
          <span class="cl-tb-kpi-val cl-tb-kpi-ok">${formatCurrency(state.resumo.total_pago)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${Number(state.resumo.qtd_pago || 0)} ${Number(state.resumo.qtd_pago) === 1 ? 'título' : 'títulos'}</span>
        </div>
      </div>

      <div class="cr-toolbar-grid">

        <!-- Linha 1: busca + combobox cliente + botões de ação -->
        <div class="cr-toolbar-row1">
          <div class="module-toolbar__search cr-search-box">
            <i class="fa-solid fa-search"></i>
            <input
              type="text"
              id="crBusca"
              placeholder="Buscar cliente, produto ou nº da venda..."
              value="${escapeHtml(state.filtros.busca || '')}"
            />
          </div>

          <div class="cr-filter-box cr-filter-box--cliente cr-combobox">
            <i class="fa-solid fa-user cr-combobox__icon"></i>
            <input type="text" id="crClienteInput" class="cr-combobox__input"
              placeholder="Filtrar por cliente..." autocomplete="off"
              value="${escapeHtml(state.clientes.find(c => String(c.id) === String(state.filtros.cliente_id))?.nome || '')}">
            <input type="hidden" id="crCliente" value="${escapeHtml(String(state.filtros.cliente_id || ''))}">
            <div class="cr-combobox__dropdown" id="crClienteDrop">
              <div class="cr-combobox__opt" data-val="" data-lbl="Todos os clientes">Todos os clientes</div>
              ${state.clientes.map(c => `<div class="cr-combobox__opt${String(state.filtros.cliente_id) === String(c.id) ? ' cr-combobox__opt--sel' : ''}" data-val="${c.id}" data-lbl="${escapeHtml(c.nome)}">${escapeHtml(c.nome)}</div>`).join('')}
            </div>
          </div>

          <div class="cr-primary-actions">
            <div id="crMesNav" class="cr-month-nav">
              <button type="button" class="cr-month-nav__button" id="crMesAnterior" title="Mês anterior" aria-label="Mês anterior"><i class="fa-solid fa-chevron-left"></i></button>
              <span id="crMesNavLabel" class="cr-month-nav__label">${_getMesNavLabel()}</span>
              <button type="button" class="cr-month-nav__button" id="crMesSeguinte" title="Mês seguinte" aria-label="Mês seguinte"><i class="fa-solid fa-chevron-right"></i></button>
            </div>
            <button class="btn btn-primary" id="btnNovaContaManual" type="button">
              <i class="fa-solid fa-plus"></i> Conta manual
            </button>
            ${(() => {
              const fpCount = [
                state.filtros.status,
                state.filtros.cliente_id,
                state.periodo.preset !== 'mesAtual' ? 'period' : '',
                (state.ordemDir !== 'desc' || state.ordem !== 'data_vencimento') ? 'sort' : ''
              ].filter(Boolean).length;
              return `
              <div class="cr-more-menu" id="crMoreMenu">
                <button class="btn btn-light cr-more-btn${fpCount ? ' cr-more-btn--active' : ''}" id="crMoreBtn" type="button" title="Mais ações" aria-label="Mais ações">
                  <i class="fa-solid fa-ellipsis-vertical"></i>
                </button>
                <div class="cr-more-dropdown hidden" id="crMoreDropdown">
                  <button class="cr-more-item cr-more-item--filtros" id="btnFiltrosPanel" type="button">
                    <i class="fa-solid fa-sliders"></i> Filtros${fpCount ? `<span class="cr-filtros-badge--inline">${fpCount}</span>` : ''}
                  </button>
                  <div class="cr-more-divider"></div>
                  <button class="cr-more-item" id="btnLimparFiltrosContasReceber" type="button">
                    <i class="fa-solid fa-eraser"></i> Limpar filtros
                  </button>
                  <button class="cr-more-item" id="btnExportarCSV" type="button">
                    <i class="fa-solid fa-file-csv"></i> Exportar CSV
                  </button>
                  <button class="cr-more-item" id="btnAtualizarContasReceber" type="button">
                    <i class="fa-solid fa-rotate"></i> Atualizar
                  </button>
                </div>
              </div>`;
            })()}
          </div>
        </div>


      </div>

      <div class="modal-overlay cr-filters-overlay hidden" id="crFiltrosInline"></div>

      <div class="table-wrapper lista-mobile lista-receber">
        <label class="lista-completa"><input type="checkbox"> Todas as colunas</label>
        <table class="data-table cr-table">
          <thead>
            <tr>
              <th class="cr-th-check"><input type="checkbox" id="crCheckAll" title="Selecionar todos"></th>
              <th class="cr-th-situacao">Situação</th>
              <th data-sort-col="id" style="cursor:pointer;user-select:none">Título${si('id')}</th>
              <th data-sort-col="cliente_nome" style="cursor:pointer;user-select:none">Cliente${si('cliente_nome')}</th>
              <th>Origem</th>
              <th class="text-center" data-sort-col="data_vencimento" style="cursor:pointer;user-select:none">Vencimento${si('data_vencimento')}</th>
              <th class="text-center" data-sort-col="valor" style="cursor:pointer;user-select:none">Valor${si('valor')}</th>
              <th class="text-right">Ações</th>
            </tr>
          </thead>

          <tbody>
            ${renderLinhas()}
          </tbody>
          ${state.contas.length ? `
          <tfoot>
            <tr class="cr-tfoot-row">
              <td class="lista-resumo" colspan="2">Total da página</td>
              <td class="lista-secundaria" colspan="6" style="text-align:right;padding:10px 12px;font-size:.82rem;font-weight:700;color:var(--text-muted);">
                Total da página (${state.contas.length} registro${state.contas.length !== 1 ? 's' : ''}):
              </td>
              <td class="text-right" style="padding:10px 12px;font-weight:800;color:var(--text);">
                ${formatCurrency(state.contas.reduce((s, c) => s + Number(c.valor || 0), 0))}
              </td>
              <td></td>
            </tr>
          </tfoot>` : ''}
        </table>
      </div>

      ${state.totalPaginas > 1 ? `
      <div class="lf-pagination">
        <button class="lf-pagination__btn" type="button" data-action="cr-pagina" data-page="prev" ${state.pagina <= 1 ? 'disabled' : ''} aria-label="Página anterior">
          <i class="fa-solid fa-chevron-left"></i>
        </button>
        <span class="lf-pagination__info">
          Pág. ${state.pagina}/${state.totalPaginas}
          <small>· Mostrando ${((state.pagina-1)*50)+1}–${Math.min(state.pagina*50, state.totalRegistros)} de ${state.totalRegistros}</small>
        </span>
        <button class="lf-pagination__btn" type="button" data-action="cr-pagina" data-page="next" ${state.pagina >= state.totalPaginas ? 'disabled' : ''} aria-label="Próxima página">
          <i class="fa-solid fa-chevron-right"></i>
        </button>
      </div>` : ''}
    </section>

    <div class="cr-lote-bar" id="crLoteBar" style="display:${state.selecionadas.size > 0 ? 'flex' : 'none'}">
      <i class="fa-solid fa-check-double"></i>
      <span id="crLoteCount" aria-live="polite">${resumoSelecao()}</span>
      <button class="btn btn-success btn-sm" type="button" id="btnBaixarLote">
        <i class="fa-solid fa-check"></i> Baixar selecionadas
      </button>
      <button class="btn btn-light btn-sm" type="button" id="btnLimparLote">
        <i class="fa-solid fa-xmark"></i> Limpar seleção
      </button>
    </div>
  `;

  bindEventos();
  injectContasReceberStyles();
}

function renderLinhas() {
  if (!state.contas.length) {
    const hasFilter = state.filtros.status || state.filtros.cliente_id || state.filtros.busca;
    const emptyMsg = hasFilter
      ? 'Nenhuma conta encontrada para o filtro aplicado.'
      : 'Use os filtros acima ou gere contas a receber por vendas promissórias.';
    return `
      <tr>
        <td colspan="7">
          <div class="empty-table-state">
            <i class="fa-solid fa-file-invoice-dollar" style="font-size:2rem;opacity:.22;margin-bottom:4px"></i>
            <strong>Nenhuma conta encontrada</strong>
            <span>${emptyMsg}</span>
          </div>
        </td>
      </tr>
    `;
  }

  const termo = state.filtros.busca || '';
  return state.contas
    .map((conta) => {
      const status = normalizarStatus(conta.status);
      const statusColor = getStatusIconClass(status, conta.data_vencimento);
      const _obs = conta.observacao ? conta.observacao.slice(0, 40) + (conta.observacao.length > 40 ? '…' : '') : '';
      const _parc = Number(conta.total_parcelas || 1) > 1 ? `${Number(conta.parcela || 1)}/${Number(conta.total_parcelas || 1)}` : '';
      const descParcela = [escapeHtml(_obs), _parc].filter(Boolean).join(' · ');

      return `
      <tr class="cr-row--${statusColor}">
        <td class="cr-td-check">
          <input type="checkbox" class="cr-check-item" data-id="${conta.id}" ${state.selecionadas.has(String(conta.id)) ? 'checked' : ''}>
        </td>
        <td style="text-align:center;width:52px;padding:8px 4px;">
          ${getStatusIconHtml(conta)}
        </td>

        <td>
          <div class="table-primary">
            <strong>#${escapeHtml(conta.id)}</strong>
          </div>
        </td>

        <td>
          <div class="table-primary">
            ${conta.cliente_id
              ? `<button class="cr-cliente-link" type="button" data-action="visao-cliente-cr" data-id="${conta.cliente_id}" data-nome="${escapeHtml(conta.cliente_nome || '')}">${_highlight(conta.cliente_nome || 'Cliente não informado', termo)}</button>`
              : `<strong>${_highlight(conta.cliente_nome || 'Cliente não informado', termo)}</strong>`}
            ${descParcela ? `<span class="cr-desc-parcela">${descParcela}</span>` : ''}
            <small class="lista-resumo">Venc. ${formatDate(conta.data_vencimento)} · ${status === 'pago' ? 'Recebido' : getVencimentoInfo(conta.data_vencimento)}</small>
          </div>
        </td>

        <td>
          <div class="table-primary">
            <strong>${conta.venda_id ? `Venda #${escapeHtml(conta.venda_id)}` : 'Manual'}</strong>
            <small>${escapeHtml(conta.forma_pagamento || conta.venda_pagamento || 'Conta a receber')}</small>
          </div>
        </td>

        <td class="text-center">
          <div class="table-primary" style="align-items:center">
            <strong>${formatDate(conta.data_vencimento)}</strong>
            ${status === 'pago'
              ? `<small>Recebido em ${formatDate(conta.data_pagamento)}</small>`
              : `<span class="cr-venc-chip cr-venc-chip--${statusColor}">${getVencimentoInfo(conta.data_vencimento)}</span>`}
          </div>
        </td>

        <td class="text-center">
          <strong>${formatCurrency(conta.valor)}</strong>
        </td>

        <td class="text-right">
          <button type="button" class="cr-act-toggle" data-cr-id="${conta.id}" title="Mais ações" aria-label="Mais ações">
            <i class="fa-solid fa-ellipsis-vertical"></i>
          </button>
        </td>
      </tr>
    `;
    })
    .join('');
}

function _escolherEscopo(conta, tipo, { mostrarProximas = true, totalLabel = null } = {}) {
  return new Promise((resolve) => {
    document.getElementById('crEscopoModal')?.remove();
    const m = document.createElement('div');
    m.id = 'crEscopoModal';
    m.className = 'modal-overlay modal-overlay--prompt';
    const parc = conta.parcela || 1;
    const total = conta.total_parcelas || 1;
    const v = tipo === 'excluir' ? 'Excluir' : 'Alterar';
    const subtitulo = conta.venda_id ? `Parcela ${parc}/${total}` : (totalLabel || '');
    m.innerHTML = `
      <div class="modal-card modal-card--compact" style="padding:24px;display:flex;flex-direction:column;gap:16px">
        <div>
          <h3 style="margin:0 0 4px;font-size:1.05rem;font-weight:900">O que você deseja?</h3>
          ${subtitulo ? `<p style="margin:0;font-size:.85rem;color:var(--text-muted)">${subtitulo}</p>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button class="btn btn-light" id="crEscopoApenas" type="button" style="justify-content:flex-start;gap:10px;text-align:left;padding:12px 16px">
            <i class="fa-solid fa-check" style="color:var(--success,#22c55e);min-width:16px"></i> ${v} apenas esta
          </button>
          ${mostrarProximas ? `
          <button class="btn btn-light" id="crEscopoProximas" type="button" style="justify-content:flex-start;gap:10px;text-align:left;padding:12px 16px">
            <i class="fa-regular fa-circle-check" style="color:var(--success,#22c55e);min-width:16px"></i> ${v} esta e as próximas
          </button>` : ''}
          <button class="btn btn-light" id="crEscopoTodas" type="button" style="justify-content:flex-start;gap:10px;text-align:left;padding:12px 16px">
            <i class="fa-solid fa-check-double" style="color:var(--success,#22c55e);min-width:16px"></i> ${v} todas${conta.venda_id ? ` (${total})` : ''}
          </button>
        </div>
        <button class="btn btn-light" id="crEscopoCancelar" type="button">Cancelar</button>
      </div>`;
    document.body.appendChild(m);
    const fechar = (val) => { m.remove(); resolve(val); };
    document.getElementById('crEscopoApenas').onclick   = () => fechar('apenas_esta');
    if (mostrarProximas) document.getElementById('crEscopoProximas').onclick = () => fechar('esta_e_proximas');
    document.getElementById('crEscopoTodas').onclick    = () => fechar('todas');
    document.getElementById('crEscopoCancelar').onclick = () => fechar(null);
    m.addEventListener('click', (e) => { if (e.target === m) fechar(null); });
  });
}

function _escolherModoData(diaNum) {
  return new Promise((resolve) => {
    document.getElementById('crModoDataModal')?.remove();
    const m = document.createElement('div');
    m.id = 'crModoDataModal';
    m.className = 'modal-overlay modal-overlay--prompt';
    m.innerHTML = `
      <div class="modal-card modal-card--compact" style="padding:24px;display:flex;flex-direction:column;gap:16px">
        <div>
          <h3 style="margin:0 0 4px;font-size:1.05rem;font-weight:900">Como alterar a data?</h3>
          <p style="margin:0;font-size:.85rem;color:var(--text-muted)">Você alterou o vencimento. Escolha como aplicar nas demais contas.</p>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button class="btn btn-light" id="crModoDataDia" type="button" style="justify-content:flex-start;gap:10px;text-align:left;padding:12px 16px">
            <i class="fa-solid fa-calendar-day" style="color:var(--primary,#2563eb);min-width:16px"></i>
            <span><strong>Apenas o dia (dia ${diaNum})</strong><br><small style="color:var(--text-muted)">Cada conta mantém seu próprio mês e ano</small></span>
          </button>
          <button class="btn btn-light" id="crModoDataCompleta" type="button" style="justify-content:flex-start;gap:10px;text-align:left;padding:12px 16px">
            <i class="fa-solid fa-calendar" style="color:var(--primary,#2563eb);min-width:16px"></i>
            <span><strong>Data completa</strong><br><small style="color:var(--text-muted)">Sobrescreve todas para a mesma data</small></span>
          </button>
        </div>
        <button class="btn btn-light" id="crModoDataCancelar" type="button">Cancelar</button>
      </div>`;
    document.body.appendChild(m);
    const fechar = (val) => { m.remove(); resolve(val); };
    document.getElementById('crModoDataDia').onclick      = () => fechar('dia');
    document.getElementById('crModoDataCompleta').onclick = () => fechar('completa');
    document.getElementById('crModoDataCancelar').onclick = () => fechar(null);
    m.addEventListener('click', (e) => { if (e.target === m) fechar(null); });
  });
}

function abrirModalEditarConta(conta) {
  document.getElementById('crEditarContaModal')?.remove();
  const modal = document.createElement('div');
  modal.id = 'crEditarContaModal';
  modal.className = 'modal-overlay modal-overlay--prompt';

  const inp = 'width:100%;padding:9px 12px;border:1.5px solid var(--border-color,#d1d5db);border-radius:10px;font-size:.93rem;background:var(--surface-2,#f9fafb);color:var(--text,#111);outline:none;box-sizing:border-box';
  const lbl = 'font-size:.72rem;font-weight:700;color:var(--text-muted);display:block;margin-bottom:5px;text-transform:uppercase;letter-spacing:.05em';
  const vencISO = conta.data_vencimento ? String(conta.data_vencimento).slice(0, 10) : todayFortaleza();
  const parc = (conta.parcela && conta.total_parcelas) ? `Parcela ${conta.parcela}/${conta.total_parcelas}` : '';

  modal.innerHTML = `
    <div class="modal-card modal-card--compact" style="display:flex;flex-direction:column;overflow:hidden">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:20px 24px 16px;border-bottom:1px solid var(--border-color,#e5e7eb)">
        <div>
          <h3 style="margin:0;font-size:1rem;font-weight:900;color:var(--text,#111)">Editar conta</h3>
          ${parc ? `<span style="font-size:.78rem;color:var(--text-muted)">${parc}</span>` : ''}
        </div>
        <button class="icon-button" id="crEditarFechar" type="button" style="flex-shrink:0" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div style="padding:20px 24px 24px;display:flex;flex-direction:column;gap:16px">
        <div>
          <label style="${lbl}">Descrição</label>
          <input id="crEditarObs" style="${inp}" type="text" value="${escapeHtml(conta.observacao || '')}" placeholder="Ex: iPhone 15 – parcela 1" maxlength="200" autocomplete="off">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div>
            <label style="${lbl}">Valor (R$)</label>
            <input id="crEditarValor" style="${inp}" type="number" min="0.01" step="0.01" value="${Number(conta.valor || 0).toFixed(2)}">
          </div>
          <div>
            <label style="${lbl}">Vencimento</label>
            <input id="crEditarVenc" style="${inp}" type="date" value="${vencISO}">
          </div>
        </div>
        <div style="display:flex;gap:10px;justify-content:flex-end;padding-top:4px;border-top:1px solid var(--border-color,#e5e7eb)">
          <button class="btn btn-light" id="crEditarCancelar" type="button">Cancelar</button>
          <button class="btn btn-primary" id="crEditarSalvar" type="button"><i class="fa-solid fa-floppy-disk"></i> Salvar</button>
        </div>
      </div>
    </div>`;

  document.body.appendChild(modal);

  const fechar = () => modal.remove();
  document.getElementById('crEditarFechar').onclick = fechar;
  document.getElementById('crEditarCancelar').onclick = fechar;
  modal.addEventListener('click', (e) => { if (e.target === modal) fechar(); });

  document.getElementById('crEditarSalvar').onclick = async () => {
    const btn = document.getElementById('crEditarSalvar');
    const obs  = document.getElementById('crEditarObs')?.value.trim();
    const venc = document.getElementById('crEditarVenc')?.value;
    const valorRaw = parseFloat(document.getElementById('crEditarValor')?.value || '0');
    if (!obs) { showMessage('Descrição obrigatória.', 'error'); return; }

    // Detecta grupo: parcelas de venda OU contas manuais com mesma descrição e mesmo cliente
    const temParcelas = Number(conta.total_parcelas || 1) > 1 && !!conta.venda_id;
    const obsOrig = String(conta.observacao || '').trim().toLowerCase();

    // Para contas manuais: busca via API (sem filtro de data) para encontrar todas as parcelas do grupo,
    // mesmo que estejam em meses não exibidos no estado atual
    let outrasDoGrupo = [];
    if (!conta.venda_id && conta.cliente_id && obsOrig) {
      try {
        const r = await api.getContasReceber({ cliente_id: conta.cliente_id, limit: 200 });
        const todas = r.contas || r.data || r || [];
        outrasDoGrupo = todas.filter(c =>
          String(c.id) !== String(conta.id) &&
          String(c.observacao || '').trim().toLowerCase() === obsOrig &&
          !['pago', 'parcial', 'parcial_atrasado'].includes(String(c.status || ''))
        );
      } catch (_) { /* ignora erro — segue sem diálogo de escopo */ }
    }

    let escopo = 'apenas_esta';
    if (temParcelas || outrasDoGrupo.length > 0) {
      escopo = await _escolherEscopo(conta, 'editar', {
        mostrarProximas: temParcelas,
        totalLabel: !temParcelas ? `${outrasDoGrupo.length + 1} conta(s) com esta descrição` : null
      });
      if (escopo === null) return;
    }

    btn.disabled = true;
    try {
      if (temParcelas || escopo === 'apenas_esta') {
        // Parcelas de venda (escopo via backend) ou única conta manual
        await api.request(`/contas-receber/${conta.id}`, {
          method: 'PUT',
          body: { observacao: obs, data_vencimento: venc, valor: valorRaw, escopo }
        });
      } else {
        // Contas manuais "todas": atualiza cada uma individualmente
        const vencOrig = String(conta.data_vencimento || '').slice(0, 10);
        const dateChanged = venc !== vencOrig;

        let modoData = null;
        if (dateChanged) {
          const diaNum = parseInt(venc.split('-')[2], 10);
          btn.disabled = false; // libera enquanto aguarda resposta do diálogo
          modoData = await _escolherModoData(diaNum);
          btn.disabled = true;
          if (modoData === null) return; // cancelou
        }

        const ids = [conta.id, ...outrasDoGrupo.map(c => c.id)];
        for (const cid of ids) {
          const body = { observacao: obs, valor: valorRaw, escopo: 'apenas_esta' };
          if (!dateChanged) {
            // data não mudou — só envia para a conta editada
            if (String(cid) === String(conta.id)) body.data_vencimento = venc;
          } else if (modoData === 'completa') {
            body.data_vencimento = venc;
          } else {
            // modoData === 'dia': aplica o mesmo dia mas preserva mês/ano de cada conta
            if (String(cid) === String(conta.id)) {
              body.data_vencimento = venc;
            } else {
              const outra = outrasDoGrupo.find(c => String(c.id) === String(cid));
              const baseDate = String(outra?.data_vencimento || venc).slice(0, 10);
              const [y, mo] = baseDate.split('-');
              body.data_vencimento = `${y}-${mo}-${venc.split('-')[2]}`;
            }
          }
          await api.request(`/contas-receber/${cid}`, { method: 'PUT', body });
        }
      }
      fechar();
      const msg = !temParcelas && escopo === 'todas'
        ? `${outrasDoGrupo.length + 1} conta(s) atualizadas.`
        : escopo === 'todas' ? 'Todas as parcelas atualizadas.'
        : escopo === 'esta_e_proximas' ? 'Esta e as próximas atualizadas.'
        : 'Conta atualizada.';
      showMessage(msg, 'success');
      await recarregar();
    } catch (err) {
      showMessage(err.message || 'Erro ao salvar.', 'error');
    } finally {
      const b = document.getElementById('crEditarSalvar');
      if (b) b.disabled = false;
    }
  };
}

function _getMesNavLabel() {
  const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  const d = state.periodo.dataInicial || todayFortaleza();
  const [y, m] = d.slice(0, 7).split('-').map(Number);
  return `${MESES[m - 1]} ${y}`;
}

function _navegarMes(delta) {
  const d = state.periodo.dataInicial || todayFortaleza();
  const [y, m] = d.slice(0, 7).split('-').map(Number);
  const nova = new Date(y, m - 1 + delta, 1);
  const novoAno = nova.getFullYear();
  const novoMes = nova.getMonth() + 1;
  const ini = `${novoAno}-${String(novoMes).padStart(2,'0')}-01`;
  const ultimo = new Date(novoAno, novoMes, 0).getDate();
  const fim = `${novoAno}-${String(novoMes).padStart(2,'0')}-${String(ultimo).padStart(2,'0')}`;
  state.periodo = { preset: 'personalizado', dataInicial: ini, dataFinal: fim };
  state.pagina = 1;
  salvarFiltrosCR();
  recarregar();
}

function bindEventos() {
  const btnAtualizar = document.getElementById('btnAtualizarContasReceber');
  const btnNovaContaManual = document.getElementById('btnNovaContaManual');
  const btnLimpar = document.getElementById('btnLimparFiltrosContasReceber');
  const busca = document.getElementById('crBusca');

  btnAtualizar?.addEventListener('click', async () => {
    document.getElementById('crMoreDropdown')?.classList.add('hidden');
    await recarregar({ atualizarClientes: true });
  });

  // ── Kebab menu ⋮ ───────────────────────────────────────────────────────────
  document.getElementById('crMoreBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    document.getElementById('crMoreDropdown')?.classList.toggle('hidden');
  });
  document.getElementById('crMoreDropdown')?.addEventListener('click', () => {
    setTimeout(() => document.getElementById('crMoreDropdown')?.classList.add('hidden'), 80);
  });
  if (_crMoreClickHandler) document.removeEventListener('click', _crMoreClickHandler);
  _crMoreClickHandler = (e) => {
    const drop = document.getElementById('crMoreDropdown');
    if (drop && !drop.classList.contains('hidden') && !e.target.closest('#crMoreMenu')) {
      drop.classList.add('hidden');
    }
  };
  document.addEventListener('click', _crMoreClickHandler);

  document.getElementById('crMesAnterior')?.addEventListener('click', () => _navegarMes(-1));
  document.getElementById('crMesSeguinte')?.addEventListener('click', () => _navegarMes(+1));

  btnNovaContaManual?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await carregarClientes();
      abrirModalContaManual();
    } catch (error) {
      showToast('Não foi possível carregar os clientes agora.', 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.querySelectorAll('[data-cr-alert-filter], [data-cr-alert-action="back"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const voltarVisaoGeral = btn.dataset.crAlertAction === 'back';
      state.filtros.status = voltarVisaoGeral ? '' : (btn.dataset.crAlertFilter || '');
      state.alertFocus = !voltarVisaoGeral;
      state.pagina = 1;
      salvarFiltrosCR();
      await recarregar();
    });
  });

  btnLimpar?.addEventListener('click', async () => {
    state.filtros = { status: '', cliente_id: '', busca: '' };
    state.alertFocus = false;
    state.ordem = 'data_vencimento';
    state.ordemDir = 'desc';
    state.periodo.preset = 'mesAtual';
    const { dataInicial, dataFinal } = calcPeriodoLocal('mesAtual');
    state.periodo.dataInicial = dataInicial;
    state.periodo.dataFinal   = dataFinal;
    state.pagina = 1;
    salvarFiltrosCR();
    await recarregar();
  });

  // ── Filter panel (inline, sem modal) ────────────────────────────────────
  {
    const inline = document.getElementById('crFiltrosInline');
    if (inline) {
      const STATUS_OPTS = [
        { val: '',                 lbl: 'Todos' },
        { val: 'pendente',         lbl: 'Pendentes' },
        { val: 'atrasado',         lbl: 'Atrasados' },
        { val: 'pago',             lbl: 'Recebidos' },
        { val: 'parcial_atrasado', lbl: 'Parcial atraso' },
      ];
      const PERIOD_OPTS = [
        { val: 'hoje',         lbl: 'Hoje' },
        { val: '7dias',        lbl: '7 dias' },
        { val: '30dias',       lbl: 'Últ. 30 dias' },
        { val: 'proximos30',   lbl: 'Próx. 30 dias' },
        { val: 'mesAtual',     lbl: 'Este mês' },
        { val: 'mesAnterior',  lbl: 'Mês ant.' },
        { val: 'personalizado',lbl: 'Personalizado' },
      ];

      const _renderPanel = () => {
        const isCustom = state.periodo.preset === 'personalizado';
        const activeCount = [
          state.periodo.preset !== 'mesAtual',
          Boolean(state.filtros.status),
          state.ordem !== 'data_vencimento' || state.ordemDir !== 'desc'
        ].filter(Boolean).length;
        inline.innerHTML = `
          <div class="modal-card modal-card--xl cr-filters-modal-card">
            <div class="modal-card__header">
              <div>
                <span class="cr-fi-panel-kicker"><i class="fa-solid fa-sliders"></i> Filtros avançados</span>
                <p>Refine a visualização das contas por período, situação e vencimento.</p>
                <div class="cr-fi-draft"><i class="fa-solid fa-wand-magic-sparkles"></i><span id="crDraftSummary">${PERIOD_OPTS.find(o => o.val === state.periodo.preset)?.lbl || 'Período'} · ${state.filtros.status ? STATUS_OPTS.find(o => o.val === state.filtros.status)?.lbl || 'Status' : 'Todos os status'} · ${state.ordemDir === 'asc' ? 'Mais antigo' : 'Mais recente'}</span></div>
              </div>
              <div class="cr-fi-head-actions">
                <span class="cr-fi-active-count${activeCount ? ' is-active' : ''}" id="crDraftState">${activeCount ? `${activeCount} filtro${activeCount > 1 ? 's' : ''}` : 'Padrão'}</span>
                <button type="button" class="modal-close" id="crFecharFiltros" title="Fechar filtros" aria-label="Fechar filtros"><i class="fa-solid fa-xmark"></i></button>
              </div>
            </div>
            <div class="modal-card__body cr-filters-modal-body">
              <div class="cr-fi-sections">
            <div class="cr-fi-section">
              <div class="cr-filtros-lbl"><i class="fa-regular fa-calendar"></i> Período</div>
              <div class="cr-fpills">
                ${PERIOD_OPTS.map(o => `<button class="cr-fpill${state.periodo.preset === o.val ? ' cr-fpill--active' : ''}" data-fp-period="${o.val}">${o.lbl}</button>`).join('')}
              </div>
              <div class="cr-fp-custom-dates${isCustom ? '' : ' hidden'}" id="crFpCustomDates">
                <input type="date" id="crFpDataIni" class="input" value="${state.periodo.dataInicial}">
                <span>até</span>
                <input type="date" id="crFpDataFim" class="input" value="${state.periodo.dataFinal}">
              </div>
            </div>
            <div class="cr-fi-section">
              <div class="cr-filtros-lbl"><i class="fa-solid fa-circle-check"></i> Status</div>
              <div class="cr-fpills">
                ${STATUS_OPTS.map(o => `<button class="cr-fpill${state.filtros.status === o.val ? ' cr-fpill--active' : ''}" data-fp-status="${o.val}">${o.lbl}</button>`).join('')}
              </div>
            </div>
            <div class="cr-fi-section">
              <div class="cr-filtros-lbl"><i class="fa-solid fa-arrow-down-wide-short"></i> Ordenar por vencimento</div>
              <div class="cr-fpills">
                <button class="cr-fpill${state.ordemDir === 'asc' && state.ordem === 'data_vencimento' ? ' cr-fpill--active' : ''}" data-fp-ordem="asc">↑ Mais antigo</button>
                <button class="cr-fpill${state.ordemDir === 'desc' && state.ordem === 'data_vencimento' ? ' cr-fpill--active' : ''}" data-fp-ordem="desc">↓ Mais recente</button>
              </div>
              <p class="cr-fi-section-hint"><i class="fa-regular fa-lightbulb"></i> Define a prioridade de exibição das contas por data de vencimento.</p>
            </div>
              </div>
            </div>
            <div class="modal-card__footer cr-fi-footer">
              <span class="cr-fi-footer-note"><i class="fa-solid fa-circle-info"></i> As alterações são aplicadas ao confirmar.</span>
              <button class="btn btn-light btn-sm" id="crLimparFiltrosModal">
                <i class="fa-solid fa-rotate-left"></i> Limpar filtros
              </button>
              <button class="btn btn-primary btn-sm" id="crAplicarFiltros">
                Aplicar filtros
              </button>
            </div>
          </div>`;
      };
      _renderPanel();

      const _onEscape = (event) => { if (event.key === 'Escape') _closePanel(); };
      const _openPanel  = () => { _renderPanel(); inline.classList.remove('hidden'); document.addEventListener('keydown', _onEscape); };
      const _closePanel = () => { inline.classList.add('hidden'); document.removeEventListener('keydown', _onEscape); };
      const _syncDraftSummary = () => {
        const periodButton = inline.querySelector('[data-fp-period].cr-fpill--active');
        const statusButton = inline.querySelector('[data-fp-status].cr-fpill--active');
        const orderButton = inline.querySelector('[data-fp-ordem].cr-fpill--active');
        const period = periodButton?.textContent.trim() || 'Período';
        const status = statusButton?.textContent.trim() || 'Todos os status';
        const order = orderButton?.textContent.trim().replace(/^↑\s*|^↓\s*/, '') || 'Mais recente';
        const summary = inline.querySelector('#crDraftSummary');
        if (summary) summary.textContent = `${period} · ${status} · ${order}`;
        const adjustments = [
          periodButton?.dataset.fpPeriod !== 'mesAtual',
          Boolean(statusButton?.dataset.fpStatus),
          orderButton?.dataset.fpOrdem !== 'desc'
        ].filter(Boolean).length;
        const stateBadge = inline.querySelector('#crDraftState');
        if (stateBadge) {
          stateBadge.textContent = adjustments ? `${adjustments} filtro${adjustments > 1 ? 's' : ''}` : 'Padrão';
          stateBadge.classList.toggle('is-active', adjustments > 0);
        }
      };

      const _applyFiltros = async () => {
        const selPeriod = inline.querySelector('[data-fp-period].cr-fpill--active');
        const selStatus = inline.querySelector('[data-fp-status].cr-fpill--active');
        const selOrdem  = inline.querySelector('[data-fp-ordem].cr-fpill--active');
        if (selPeriod) {
          const preset = selPeriod.dataset.fpPeriod;
          state.periodo.preset = preset;
          if (preset === 'personalizado') {
            state.periodo.dataInicial = inline.querySelector('#crFpDataIni')?.value || '';
            state.periodo.dataFinal   = inline.querySelector('#crFpDataFim')?.value || '';
          } else {
            const { dataInicial, dataFinal } = calcPeriodoLocal(preset);
            state.periodo.dataInicial = dataInicial;
            state.periodo.dataFinal   = dataFinal;
          }
        }
        if (selStatus) state.filtros.status = selStatus.dataset.fpStatus;
        state.alertFocus = false;
        if (selOrdem)  { state.ordem = 'data_vencimento'; state.ordemDir = selOrdem.dataset.fpOrdem; }
        state.pagina = 1;
        salvarFiltrosCR();
        _closePanel();
        await recarregar();
      };

      inline.addEventListener('click', e => {
        if (e.target === inline || e.target.closest('#crFecharFiltros')) { _closePanel(); return; }
        const fpPeriod = e.target.closest('[data-fp-period]');
        const fpStatus = e.target.closest('[data-fp-status]');
        const fpOrdem  = e.target.closest('[data-fp-ordem]');
        if (fpPeriod) {
          inline.querySelectorAll('[data-fp-period]').forEach(b => b.classList.remove('cr-fpill--active'));
          fpPeriod.classList.add('cr-fpill--active');
          const cd = inline.querySelector('#crFpCustomDates');
          if (cd) cd.classList.toggle('hidden', fpPeriod.dataset.fpPeriod !== 'personalizado');
        }
        if (fpStatus) {
          inline.querySelectorAll('[data-fp-status]').forEach(b => b.classList.remove('cr-fpill--active'));
          fpStatus.classList.add('cr-fpill--active');
        }
        if (fpOrdem) {
          inline.querySelectorAll('[data-fp-ordem]').forEach(b => b.classList.remove('cr-fpill--active'));
          fpOrdem.classList.add('cr-fpill--active');
        }
        if (fpPeriod || fpStatus || fpOrdem) _syncDraftSummary();
        if (e.target.closest('#crAplicarFiltros'))  _applyFiltros();
        if (e.target.closest('#crLimparFiltrosModal')) {
          state.filtros = { status: '', cliente_id: '', busca: '' };
          state.alertFocus = false;
          state.ordem = 'data_vencimento'; state.ordemDir = 'desc';
          // "Limpar" deve voltar ao estado-base da tela, igual ao botão
          // principal de limpar filtros: o mês vigente, não os últimos 30 dias.
          state.periodo.preset = 'mesAtual';
          const { dataInicial, dataFinal } = calcPeriodoLocal('mesAtual');
          state.periodo.dataInicial = dataInicial; state.periodo.dataFinal = dataFinal;
          salvarFiltrosCR(); _closePanel(); recarregar();
        }
      });

      document.getElementById('btnFiltrosPanel')?.addEventListener('click', () => {
        document.getElementById('crMoreDropdown')?.classList.add('hidden');
        _openPanel();
      });
    }
  }

  // Exportar CSV
  document.getElementById('btnExportarCSV')?.addEventListener('click', () => exportarCSV());

  // Selecionar todos / individual
  document.getElementById('crCheckAll')?.addEventListener('change', (e) => {
    if (e.target.checked) {
      state.contas.forEach(c => state.selecionadas.add(String(c.id)));
    } else {
      state.selecionadas.clear();
    }
    _atualizarBarraLote();
  });

  document.querySelectorAll('.cr-check-item').forEach(chk => {
    chk.addEventListener('change', () => {
      if (chk.checked) state.selecionadas.add(chk.dataset.id);
      else state.selecionadas.delete(chk.dataset.id);
      _atualizarBarraLote();
    });
  });

  // Baixar em lote
  document.getElementById('btnBaixarLote')?.addEventListener('click', () => {
    if (!state.selecionadas.size) return;
    const abertas = state.contas.filter(conta =>
      state.selecionadas.has(String(conta.id)) && normalizarStatus(conta.status) !== 'pago'
    );
    if (!abertas.length) { showMessage('Todas as contas selecionadas já estão pagas.', 'error'); return; }
    abrirModalBaixaLote(abertas);
  });

  document.getElementById('btnLimparLote')?.addEventListener('click', () => {
    state.selecionadas.clear();
    _atualizarBarraLote();
  });

  busca?.addEventListener('keydown', async (event) => {
    if (event.key === 'Enter') {
      state.filtros.busca = busca.value.trim();
      state.pagina = 1;
      salvarFiltrosCR();
      await recarregar();
    }
  });

  const debouncedBusca = debounce(async () => {
    const inp = document.getElementById('crBusca');
    const curval = inp?.value || '';
    state.filtros.busca = curval.trim();
    state.pagina = 1;
    salvarFiltrosCR();
    await recarregar();
    const restored = document.getElementById('crBusca');
    if (restored) { restored.focus(); restored.setSelectionRange(curval.length, curval.length); }
  }, 250);
  busca?.addEventListener('input', debouncedBusca);

  document.querySelectorAll('#contasReceberContainer th[data-sort-col]').forEach(th => {
    th.addEventListener('click', async () => {
      const col = th.dataset.sortCol;
      if (state.ordem === col) {
        state.ordemDir = state.ordemDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.ordem = col;
        state.ordemDir = 'asc';
      }
      // A troca de coluna altera o conjunto completo, não só os 50 itens em tela.
      state.pagina = 1;
      await recarregar();
    });
  });

  document.querySelectorAll("[data-action='cr-pagina']").forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (state.loading) return;
      const page = btn.dataset.page;
      if (page === 'prev' && state.pagina > 1) state.pagina--;
      else if (page === 'next' && state.pagina < state.totalPaginas) state.pagina++;
      await recarregar();
    });
  });

  document.querySelectorAll("[data-action='estornar-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await estornarConta(button.dataset.id);
      } finally {
        button.disabled = false;
      }
    });
  });

  document.querySelectorAll("[data-action='baixar-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        await baixarConta(button.dataset.id);
      } finally {
        button.disabled = false;
      }
    });
  });

  document.querySelectorAll("[data-action='excluir-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      try {
        await excluirConta(button.dataset.id);
      } finally {
        button.disabled = false;
      }
    });
  });

  document.querySelectorAll("[data-action='editar-cr']").forEach((button) => {
    button.addEventListener('click', () => {
      const conta = state.contas.find(c => String(c.id) === button.dataset.id);
      if (conta) abrirModalEditarConta(conta);
    });
  });

  document.querySelectorAll("[data-action='visao-cliente-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      await abrirVisaoCliente(button.dataset.id, button.dataset.nome);
    });
  });

  // Combobox de clientes pesquisável
  const crInput = document.getElementById('crClienteInput');
  const crDrop  = document.getElementById('crClienteDrop');
  if (crInput && crDrop) {
    const preencherOpcoesClientes = () => {
      crDrop.innerHTML = `
        <div class="cr-combobox__opt" data-val="" data-lbl="Todos os clientes">Todos os clientes</div>
        ${state.clientes.map(c => `<div class="cr-combobox__opt${String(state.filtros.cliente_id) === String(c.id) ? ' cr-combobox__opt--sel' : ''}" data-val="${c.id}" data-lbl="${escapeHtml(c.nome)}">${escapeHtml(c.nome)}</div>`).join('')}`;
    };
    crInput.addEventListener('focus', async () => {
      try {
        await carregarClientes();
        preencherOpcoesClientes();
        const q = crInput.value.toLowerCase().trim();
        crDrop.querySelectorAll('.cr-combobox__opt').forEach(opt => {
          opt.style.display = !q || opt.dataset.lbl.toLowerCase().includes(q) ? '' : 'none';
        });
        crDrop.style.display = 'block';
      } catch (error) {
        showToast('Não foi possível carregar os clientes agora.', 'error');
      }
    });
    crInput.addEventListener('input', () => {
      const q = crInput.value.toLowerCase().trim();
      crDrop.querySelectorAll('.cr-combobox__opt').forEach(opt => {
        opt.style.display = !q || opt.dataset.lbl.toLowerCase().includes(q) ? '' : 'none';
      });
      crDrop.style.display = 'block';
    });
    crDrop.addEventListener('mousedown', async (e) => {
      const opt = e.target.closest('.cr-combobox__opt');
      if (!opt) return;
      e.preventDefault();
      document.getElementById('crCliente').value = opt.dataset.val || '';
      crInput.value = opt.dataset.val ? opt.dataset.lbl : '';
      crDrop.style.display = 'none';
      crDrop.querySelectorAll('.cr-combobox__opt').forEach(o => (o.style.display = ''));
      state.filtros.cliente_id = opt.dataset.val || '';
      state.pagina = 1;
      salvarFiltrosCR();
      await recarregar();
    });
    if (_dropClickHandler) document.removeEventListener('click', _dropClickHandler);
    _dropClickHandler = (e) => {
      const inp  = document.getElementById('crClienteInput');
      const drop = document.getElementById('crClienteDrop');
      if (!inp || !drop) return;
      if (!inp.contains(e.target) && !drop.contains(e.target)) drop.style.display = 'none';
    };
    document.addEventListener('click', _dropClickHandler);
  }

  document.querySelectorAll("[data-action='detalhe-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      await abrirDetalheConta(button.dataset.id);
    });
  });

  document.querySelectorAll("[data-action='cobrar-pix-cr']").forEach((button) => {
    button.addEventListener('click', () => {
      gerarPIX({
        contaReceberID: Number(button.dataset.id),
        valor:          Number(button.dataset.valor),
        clienteNome:    button.dataset.cliente || '',
        onPago:         () => recarregar()
      });
    });
  });

  document.querySelectorAll("[data-action='gerar-boleto-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      await gerarBoleto(Number(button.dataset.id));
    });
  });

  document.querySelectorAll("[data-action='origem-venda-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      await abrirOrigemVenda(button.dataset.id);
    });
  });

  document.querySelectorAll("[data-action='toggle-status-cr']").forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const conta = state.contas.find(c => String(c.id) === String(btn.dataset.id));
      if (!conta) return;
      const st = normalizarStatus(conta.status);
      if (st === 'pago') {
        await estornarConta(conta.id);
      } else {
        mostrarPopoverBaixa(btn, conta);
      }
    });
  });

  // Modal de ações por linha
  document.querySelectorAll('.cr-act-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const conta = state.contas.find(c => String(c.id) === btn.dataset.crId);
      if (conta) _abrirAcoesCRModal(conta);
    });
  });
}

function _abrirAcoesCRModal(conta) {
  document.getElementById('crAcoesModal')?.remove();
  const status = normalizarStatus(conta.status);
  const isPago = status === 'pago';
  const podeExcluir = !['pago', 'parcial', 'parcial_atrasado'].includes(status);

  const _item = (ico, icoClass, label, desc, onclick, cls = '') => `
    <button type="button" class="cr-mai-item ${cls}" data-cr-mai-action="${onclick}">
      <span class="cr-mai-ico ${icoClass}"><i class="${ico}"></i></span>
      <span class="cr-mai-texts">
        <span class="cr-mai-lbl">${label}</span>
        ${desc ? `<span class="cr-mai-desc">${desc}</span>` : ''}
      </span>
    </button>`;

  const acoes = [
    conta.cliente_id ? _item('fa-solid fa-user', '', 'Cliente', 'Ver histórico do cliente', 'cliente') : '',
    _item('fa-solid fa-eye', '', 'Detalhes', 'Ver parcelas e pagamentos', 'detalhes'),
    conta.venda_id   ? _item('fa-solid fa-receipt', '', 'Venda origem', `Venda #${conta.venda_id}`, 'venda') : '',
    isPago
      ? _item('fa-solid fa-rotate-left', 'cr-mai-ico--warning', 'Estornar', 'Desfazer o recebimento', 'estornar', 'cr-mai-item--warning')
      : [
          _item('fa-solid fa-check', 'cr-mai-ico--success', 'Baixar', 'Registrar como recebido', 'baixar', 'cr-mai-item--success'),
          _item('fa-brands fa-pix', 'cr-mai-ico--pix', 'Cobrar via PIX', 'Gerar QR Code PIX', 'pix', 'cr-mai-item--pix'),
          _item('fa-solid fa-barcode', '', 'Gerar Boleto', 'Emitir boleto bancário', 'boleto'),
          _item('fa-solid fa-pen', '', 'Editar', 'Alterar descrição ou vencimento', 'editar'),
          podeExcluir ? _item('fa-solid fa-trash', 'cr-mai-ico--danger', 'Excluir', 'Remover este título', 'excluir', 'cr-mai-item--danger') : '',
        ].join(''),
  ].join('');

  const wrap = document.createElement('div');
  wrap.id = 'crAcoesModal';
  wrap.className = 'cr-mai-overlay';
  wrap.innerHTML = `
    <div class="cr-mai-card">
      <div class="cr-mai-header">
        <div>
          <span class="cr-mai-eyebrow">Título #${conta.id}</span>
          <div class="cr-mai-cliente">${escapeHtml(conta.cliente_nome || 'Cliente não informado')}</div>
          ${conta.descricao ? `<div class="cr-mai-desc-conta">${escapeHtml(conta.descricao)}</div>` : ''}
          <div class="cr-mai-meta">
            <strong>${formatCurrency(conta.valor)}</strong>
            <span class="cr-mai-dot">·</span>
            <span>Vence ${formatDate(conta.data_vencimento)}</span>
          </div>
        </div>
        <button type="button" class="cr-mai-fechar" id="crAcoesFechar" title="Fechar" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <div class="cr-mai-actions">${acoes}</div>
    </div>`;

  document.body.appendChild(wrap);

  const fechar = () => wrap.remove();
  document.getElementById('crAcoesFechar').addEventListener('click', fechar);
  wrap.addEventListener('click', e => { if (e.target === wrap) fechar(); });

  wrap.querySelectorAll('[data-cr-mai-action]').forEach(btn => {
    btn.addEventListener('click', async () => {
      fechar();
      const act = btn.dataset.crMaiAction;
      if (act === 'cliente')  await abrirVisaoCliente(conta.cliente_id, conta.cliente_nome || '');
      if (act === 'detalhes') await abrirDetalheConta(conta.id);
      if (act === 'venda')    await abrirOrigemVenda(conta.id);
      if (act === 'estornar') await estornarConta(conta.id);
      if (act === 'baixar')   await baixarConta(conta.id);
      if (act === 'pix')      gerarPIX({ contaReceberID: Number(conta.id), valor: Number(conta.valor), clienteNome: conta.cliente_nome || '', onPago: () => recarregar() });
      if (act === 'boleto')   await gerarBoleto(Number(conta.id));
      if (act === 'editar')   abrirModalEditarConta(conta);
      if (act === 'excluir')  await excluirConta(conta.id);
    });
  });
}

async function recarregar({ atualizarClientes = false } = {}) {
  const loadVersion = ++_crLoadVersion;
  setLoading(true);
  const feedback = document.getElementById('contasReceberFeedback');
  if (feedback) {
    feedback.className = 'module-feedback module-feedback--info';
    feedback.textContent = 'Carregando período selecionado...';
  }

  try {
    const [atual] = await Promise.all([
      carregarContas(loadVersion),
      atualizarClientes ? carregarClientes({ force: true }) : Promise.resolve()
    ]);
    if (!atual || loadVersion !== _crLoadVersion) return;

    _sortItems();
    render();
  } catch (error) {
    if (loadVersion !== _crLoadVersion) return;
    console.error('Erro ao recarregar contas a receber:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  } finally {
    if (loadVersion === _crLoadVersion) setLoading(false);
  }
}

async function estornarConta(id) {
  if (state._estornando) return;
  state._estornando = true;
  const confirmar = await confirmarAcao('Estornar a baixa desta conta? Ela voltará para pendente ou atrasada conforme o vencimento.', 'Estornar', 'warning');
  if (!confirmar) {
    state._estornando = false;
    return;
  }
  try {
    await api.estornarContaReceber(id);
    showMessage('Baixa estornada com sucesso.', 'success');
    await recarregar();
  } catch (error) {
    console.error('Erro ao estornar conta a receber:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  } finally {
    state._estornando = false;
  }
}

async function baixarConta(id) {
  const conta = state.contas.find((item) => String(item.id) === String(id));

  if (!conta) {
    showMessage('Conta não encontrada para baixa.', 'error');
    return;
  }

  abrirModalBaixaConta(conta);
}

async function excluirConta(id) {
  const _cr = state.contas.find(c => String(c.id) === String(id));
  const _devedor = _cr?.nome_devedor || _cr?.cliente_nome || null;
  const _val = _cr ? ` (${Number(_cr.valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })})` : '';

  // Detecta grupo: parcelas de venda OU contas manuais com mesma descrição e mesmo cliente
  const _temParcelas = Number(_cr?.total_parcelas || 1) > 1 && !!_cr?.venda_id;
  const _obsOrig = String(_cr?.observacao || '').trim().toLowerCase();

  // Para contas manuais: busca via API (sem filtro de data) para encontrar todas as parcelas do grupo,
  // mesmo que estejam em meses não exibidos no estado atual
  let _outrasDoGrupo = [];
  if (!_cr?.venda_id && _cr?.cliente_id && _obsOrig) {
    try {
      const _r = await api.getContasReceber({ cliente_id: _cr.cliente_id, limit: 200 });
      const _todas = _r.contas || _r.data || _r || [];
      _outrasDoGrupo = _todas.filter(c =>
        String(c.id) !== String(id) &&
        String(c.observacao || '').trim().toLowerCase() === _obsOrig &&
        !['pago', 'parcial', 'parcial_atrasado'].includes(String(c.status || ''))
      );
    } catch (_e) { /* ignora erro — segue sem diálogo de escopo */ }
  }

  let escopo = 'apenas_esta';
  if (_temParcelas || _outrasDoGrupo.length > 0) {
    escopo = await _escolherEscopo(_cr, 'excluir', {
      mostrarProximas: _temParcelas,
      totalLabel: !_temParcelas ? `${_outrasDoGrupo.length + 1} conta(s) com esta descrição` : null
    });
    if (escopo === null) return;
  }

  const _totalLabel = _temParcelas ? _cr?.total_parcelas : (_outrasDoGrupo.length + 1);
  const _msgCr = escopo === 'todas'
    ? `Excluir TODAS as ${_totalLabel} conta(s) de "${_devedor}" com esta descrição? Esta ação não pode ser desfeita.`
    : escopo === 'esta_e_proximas'
      ? `Excluir esta e as próximas parcelas de "${_devedor}"? Esta ação não pode ser desfeita.`
      : _devedor
        ? `Excluir conta de "${_devedor}"${_val}? Esta ação não pode ser desfeita.`
        : 'Excluir esta conta? Esta ação não pode ser desfeita.';

  const confirmar = await confirmarAcao(_msgCr, 'Excluir', 'danger');
  if (!confirmar) return;

  try {
    if (_temParcelas || escopo === 'apenas_esta') {
      // Parcelas de venda (escopo via backend) ou conta manual única
      await api.request(`/contas-receber/${id}`, {
        method: 'DELETE',
        query: { empresa_id: api.getEmpresaId(), escopo }
      });
    } else {
      // Contas manuais "todas": exclui cada uma individualmente
      const ids = [id, ..._outrasDoGrupo.map(c => c.id)];
      for (const cid of ids) {
        await api.request(`/contas-receber/${cid}`, {
          method: 'DELETE',
          query: { empresa_id: api.getEmpresaId(), escopo: 'apenas_esta' }
        });
      }
    }
    const msg = escopo === 'todas' ? `${_totalLabel} conta(s) excluída(s).`
              : escopo === 'esta_e_proximas' ? 'Esta e as próximas parcelas excluídas.'
              : 'Conta excluída com sucesso.';
    showMessage(msg, 'success');
    await recarregar();
  } catch (error) {
    showMessage(buildFriendlyError(error), 'error');
  }
}

async function abrirRecebimentosParciais(id) {
  try {
    const data = await api.request(`/contas-receber/${id}/recebimentos-parciais`, { query: { empresa_id: api.getEmpresaId() } });
    const recebimentos = Array.isArray(data?.recebimentos) ? data.recebimentos : [];

    const modalExistente = document.getElementById('crRecebimentosParciaisModal');
    if (modalExistente) modalExistente.remove();

    const modal = document.createElement('div');
    modal.id = 'crRecebimentosParciaisModal';
    modal.className = 'modal-overlay cr-detail-overlay';

    modal.innerHTML = `
      <div class="modal-card cr-detail-card">
        <div class="cr-detail-header">
          <div>
            <span class="cr-detail-eyebrow">Conta #${escapeHtml(id)}</span>
            <h3>Recebimentos parciais</h3>
            <p>Estorne apenas o recebimento lançado incorretamente.</p>
          </div>

          <button class="icon-button" type="button" id="fecharRecebimentosParciais" title="Fechar" aria-label="Fechar">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="cr-detail-body">
          <section class="cr-detail-section">
            <div class="cr-detail-section__header">
              <div>
                <h4>Baixas parciais realizadas</h4>
                <p>${recebimentos.length} recebimento(s)</p>
              </div>
            </div>

            <div class="cr-detail-list">
              ${
                recebimentos.length
                  ? recebimentos
                      .map(
                        (item) => `
                          <div class="cr-detail-row">
                            <div>
                              <strong>${formatCurrency(item.valor)}</strong>
                              <small>${escapeHtml(item.descricao || 'Recebimento parcial')}</small>
                            </div>

                            <div>
                              <span>Data</span>
                              <strong>${formatDate(item.pagamento_data)}</strong>
                            </div>

                            <div>
                              <button
                                class="btn-inline btn-inline--warning"
                                type="button"
                                data-action="estornar-parcial-cr"
                                data-id="${item.id}"
                              >
                                <i class="fa-solid fa-rotate-left"></i>
                                Estornar
                              </button>
                            </div>
                          </div>
                        `
                      )
                      .join('')
                  : `<div class="empty-detail-state">Nenhum recebimento parcial encontrado.</div>`
              }
            </div>
          </section>
        </div>

        <div class="cr-detail-footer">
          <button class="btn btn-light" type="button" id="fecharRecebimentosParciaisFooter">
            Fechar
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    document
      .getElementById('fecharRecebimentosParciais')
      ?.addEventListener('click', () => modal.remove());

    document
      .getElementById('fecharRecebimentosParciaisFooter')
      ?.addEventListener('click', () => modal.remove());

    modal.querySelectorAll("[data-action='estornar-parcial-cr']").forEach((button) => {
      button.addEventListener('click', async () => {
        await estornarRecebimentoParcial(button.dataset.id, modal);
      });
    });

    modal.addEventListener('click', (event) => {
      if (event.target === modal) modal.remove();
    });
  } catch (error) {
    console.error('Erro ao abrir recebimentos parciais:', error);
    showMessage(buildFriendlyError(error), 'error');
  }
}

async function estornarRecebimentoParcial(lancamentoId, modal) {
  const confirmar = await confirmarAcao('Estornar este recebimento parcial? O valor voltará para o saldo da conta.', 'Estornar', 'warning');

  if (!confirmar) return;

  try {
    await api.request(`/contas-receber/estornar-parcial/${lancamentoId}`, {
      method: 'POST',
      body: { empresa_id: api.getEmpresaId() }
    });

    showMessage('Recebimento parcial estornado com sucesso.', 'success');

    modal.remove();

    await recarregar();
  } catch (error) {
    console.error('Erro ao estornar recebimento parcial:', error);
    showMessage(buildFriendlyError(error), 'error');
  }
}

function abrirModalBaixaConta(conta) {
  _injectCrNcStyles();
  const modalExistente = document.getElementById('crBaixaModal');
  if (modalExistente) modalExistente.remove();

  const valorAtual = Number(conta?.valor_atualizado || conta?.valor || 0);
  const hojeISO = todayFortaleza();

  const modal = document.createElement('div');
  modal.id = 'crBaixaModal';
  modal.className = 'modal-overlay cr-detail-overlay';

  modal.innerHTML = `
    <div class="modal-card cr-detail-card cr-bx-card">
      <div class="cr-detail-header">
        <div>
          <span class="cr-detail-eyebrow">Recebimento</span>
          <h3>Baixar conta #${escapeHtml(conta.id)}</h3>
          <p>${escapeHtml(conta.cliente_nome || 'Cliente não informado')}</p>
        </div>
        <button class="icon-button" type="button" id="fecharCrBaixa" title="Fechar" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="cr-detail-body cr-bx-body">
        <div class="cr-bx-section">
          <p class="cr-bx-section-title">Recebimento</p>
          <div class="cr-bx-card-group">
            <div class="cr-bx-cells-2col">
              <div class="cr-bx-cell">
                <span class="cr-bx-cell-ico cr-bx-cell-ico--green"><i class="fa-solid fa-brazilian-real-sign"></i></span>
                <div class="cr-bx-cell-content">
                  <label class="cr-bx-lbl" for="crBaixaValor">Valor <span class="cr-bx-req">*</span></label>
                  <input type="number" step="0.01" min="0.01" max="${valorAtual}" id="crBaixaValor" class="cr-bx-cell-input cr-bx-valor" inputmode="decimal" value="${valorAtual}" />
                </div>
              </div>
              <div class="cr-bx-cell">
                <span class="cr-bx-cell-ico cr-bx-cell-ico--blue"><i class="fa-solid fa-calendar-days"></i></span>
                <div class="cr-bx-cell-content">
                  <label class="cr-bx-lbl" for="crBaixaData">Data <span class="cr-bx-req">*</span></label>
                  <input type="hidden" id="crBaixaData" value="${hojeISO}" />
                  <button type="button" id="crBaixaDataBotao" class="cr-baixa-data-botao" aria-expanded="false" aria-controls="crBaixaCalendario">
                    <span>${formatDate(hojeISO)}</span><i class="fa-regular fa-calendar" aria-hidden="true"></i>
                  </button>
                </div>
              </div>
            </div>
            <div id="crBaixaCalendario" class="cr-baixa-calendario" popover="manual" role="group" aria-label="Calendário do recebimento"></div>
            <div class="cr-bx-cell">
              <span class="cr-bx-cell-ico"><i class="fa-solid fa-credit-card"></i></span>
              <div class="cr-bx-cell-content">
                <label class="cr-bx-lbl" for="crBaixaForma">Forma de pagamento</label>
                <select id="crBaixaForma" class="cr-bx-cell-input">
                  <option value="">Não informado</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="pix">PIX</option>
                  <option value="cartao_credito">Cartão de Crédito</option>
                  <option value="cartao_debito">Cartão de Débito</option>
                  <option value="boleto">Boleto</option>
                  <option value="transferencia">Transferência</option>
                  <option value="cheque">Cheque</option>
                  <option value="crediario">Crediário</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <div class="cr-bx-section">
          <p class="cr-bx-section-title">Observação</p>
          <textarea id="crBaixaObs" class="cr-bx-obs" rows="2" placeholder="Observação do recebimento (opcional)" maxlength="200"></textarea>
        </div>
      </div>

      <div class="cr-detail-footer">
        <button class="btn btn-primary" type="button" id="confirmarCrBaixa">
          <i class="fa-solid fa-check"></i>
          Confirmar recebimento
        </button>
        <button class="btn btn-light" type="button" id="cancelarCrBaixa">
          Cancelar
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  enhanceSelect(modal.querySelector('#crBaixaForma'));
  const dataInput = modal.querySelector('#crBaixaData');
  const dataBotao = modal.querySelector('#crBaixaDataBotao');
  const calendario = modal.querySelector('#crBaixaCalendario');
  const seletor = modal.querySelector('.premium-select');
  const menu = seletor.querySelector('.premium-select__menu');
  menu.setAttribute('popover', 'manual');
  calendario.addEventListener('click', event => event.stopPropagation());
  menu.addEventListener('click', event => event.stopPropagation());

  function posicionarPainel(painel, ancora, larguraDesejada) {
    const rect = ancora.getBoundingClientRect();
    const margem = 12;
    const largura = Math.min(larguraDesejada, window.innerWidth - margem * 2);
    painel.style.width = `${largura}px`;
    const altura = painel.offsetHeight;
    const abaixo = window.innerHeight - rect.bottom - margem;
    const acima = rect.top - margem;
    const topo = abaixo >= altura || abaixo >= acima
      ? Math.min(rect.bottom + 6, window.innerHeight - margem - altura)
      : Math.max(margem, rect.top - altura - 6);
    painel.style.left = `${Math.max(margem, Math.min(rect.left, window.innerWidth - largura - margem))}px`;
    painel.style.top = `${Math.max(margem, topo)}px`;
  }
  function atualizarPaineis() {
    if (calendario.matches(':popover-open')) posicionarPainel(calendario, dataBotao, 292);
    if (menu.matches(':popover-open')) posicionarPainel(menu, seletor.querySelector('.premium-select__trigger'), seletor.clientWidth);
  }
  const observarSeletor = new MutationObserver(() => {
    if (seletor.classList.contains('is-open')) {
      if (calendario.matches(':popover-open')) fecharCalendario();
      if (!menu.matches(':popover-open')) menu.showPopover();
      atualizarPaineis();
    } else if (menu.matches(':popover-open')) menu.hidePopover();
  });
  observarSeletor.observe(seletor, { attributes: true, attributeFilter: ['class'] });
  const atualizarAoMover = () => atualizarPaineis();
  window.addEventListener('resize', atualizarAoMover);
  modal.querySelector('.cr-bx-body').addEventListener('scroll', atualizarAoMover);
  const removerModal = () => {
    observarSeletor.disconnect();
    window.removeEventListener('resize', atualizarAoMover);
    modal.remove();
  };
  let mes = dataInput.value.slice(0, 7);
  function renderCalendario() {
    const [ano, mesNumero] = mes.split('-').map(Number);
    const primeiroDia = new Date(ano, mesNumero - 1, 1).getDay();
    const quantidade = new Date(ano, mesNumero, 0).getDate();
    const nomeMes = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(ano, mesNumero - 1, 1));
    calendario.innerHTML = `
      <div class="cr-cal-header">
        <button type="button" data-mes="-1" aria-label="Mês anterior">‹</button>
        <strong>${escapeHtml(nomeMes)}</strong>
        <button type="button" data-mes="1" aria-label="Próximo mês">›</button>
      </div>
      <div class="cr-cal-grade">
        ${['D','S','T','Q','Q','S','S'].map(d => `<span>${d}</span>`).join('')}
        ${'<span></span>'.repeat(primeiroDia)}
        ${Array.from({ length: quantidade }, (_, i) => {
          const dia = i + 1;
          const iso = `${mes}-${String(dia).padStart(2, '0')}`;
          return `<button type="button" data-dia="${iso}" aria-label="${formatDate(iso)}" aria-pressed="${iso === dataInput.value}">${dia}</button>`;
        }).join('')}
      </div>
      <button type="button" class="cr-cal-hoje" data-hoje>Hoje</button>`;
  }
  function fecharCalendario() {
    if (calendario.matches(':popover-open')) calendario.hidePopover();
    dataBotao.setAttribute('aria-expanded', 'false');
  }
  dataBotao.addEventListener('click', () => {
    const abrir = !calendario.matches(':popover-open');
    if (abrir) {
      mes = dataInput.value.slice(0, 7);
      renderCalendario();
      if (seletor.classList.contains('is-open')) seletor.querySelector('.premium-select__trigger').click();
      calendario.showPopover();
      atualizarPaineis();
      dataBotao.setAttribute('aria-expanded', 'true');
    } else fecharCalendario();
  });
  calendario.addEventListener('click', event => {
    const botao = event.target.closest('button');
    if (!botao) return;
    if (botao.dataset.mes) {
      const [ano, numero] = mes.split('-').map(Number);
      const proximo = new Date(ano, numero - 1 + Number(botao.dataset.mes), 1);
      mes = `${proximo.getFullYear()}-${String(proximo.getMonth() + 1).padStart(2, '0')}`;
      renderCalendario();
      calendario.querySelector(`[data-mes="${botao.dataset.mes}"]`).focus();
      return;
    }
    dataInput.value = botao.hasAttribute('data-hoje') ? todayFortaleza() : botao.dataset.dia;
    dataBotao.querySelector('span').textContent = formatDate(dataInput.value);
    fecharCalendario();
    dataBotao.focus();
  });
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape' && calendario.matches(':popover-open')) {
      event.preventDefault();
      fecharCalendario();
      dataBotao.focus();
    }
  });

  document.getElementById('fecharCrBaixa')?.addEventListener('click', removerModal);
  document.getElementById('cancelarCrBaixa')?.addEventListener('click', removerModal);

  document.getElementById('confirmarCrBaixa')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;

    const valorPago = document.getElementById('crBaixaValor')?.value || '';
    const dataPagamento = document.getElementById('crBaixaData')?.value || '';
    const formaPagamento = document.getElementById('crBaixaForma')?.value || '';
    const observacaoBaixa = document.getElementById('crBaixaObs')?.value?.trim() || '';

    const _numVP = Number(valorPago);
    if (!valorPago || !Number.isFinite(_numVP) || _numVP <= 0) {
      showMessage('Informe um valor recebido válido.', 'error');
      return;
    }

    if (Number(valorPago) > valorAtual) {
      showMessage('O valor recebido não pode ser maior que o saldo atual.', 'error');
      return;
    }

    if (!dataPagamento) {
      showMessage('Informe a data do recebimento.', 'error');
      return;
    }

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Confirmando...';
    try {
      await api.baixarContaReceber(conta.id, {
        valor_pago: Number(valorPago),
        data_pagamento: dataPagamento,
        ...(formaPagamento ? { forma_pagamento: formaPagamento } : {}),
        ...(observacaoBaixa ? { observacao: observacaoBaixa } : {})
      });

      showMessage('Recebimento registrado com sucesso.', 'success');

      removerModal();

      await recarregar();
    } catch (error) {
      console.error('Erro ao baixar conta a receber:', error);
      showMessage(buildFriendlyError(error), 'error');
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-check"></i> Confirmar recebimento';
    }
  });

  modal.addEventListener('click', (event) => {
    if (event.target === modal) removerModal();
    else if (!event.target.closest('#crBaixaDataBotao') && calendario.matches(':popover-open')) fecharCalendario();
  });
}

async function abrirDetalheConta(id) {
  try {
    const conta = await api.getContaReceberDetalhe(id);
    await renderDetalheConta(conta);
  } catch (error) {
    console.error('Erro ao abrir detalhe da conta:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  }
}

async function renderDetalheConta(conta) {
  const modalExistente = document.getElementById('crDetalheModal');
  if (modalExistente) modalExistente.remove();

  const status = normalizarStatus(conta.status);

  let recebimentosParciais = [];

  if (['parcial', 'parcial_atrasado'].includes(status)) {
    try {
      const recebimentosResponse = await api.request(
        `/contas-receber/${conta.id}/recebimentos-parciais`,
        { query: { empresa_id: api.getEmpresaId() } }
      );

      recebimentosParciais = Array.isArray(recebimentosResponse?.recebimentos)
        ? recebimentosResponse.recebimentos
        : [];
    } catch (error) {
      console.error('Erro ao carregar recebimentos parciais:', error);
    }
  }

  const modal = document.createElement('div');
  modal.id = 'crDetalheModal';
  modal.className = 'modal-overlay cr-detail-overlay';

  modal.innerHTML = `
    <div class="modal-card cr-detail-card">
      <div class="cr-detail-header">
        <div>
          <span class="cr-detail-eyebrow">Conta #${escapeHtml(conta.id || '-')}</span>
          <h3>Detalhe da conta a receber</h3>
          <p>${escapeHtml(conta.cliente_nome || 'Cliente não informado')}</p>
        </div>

        <button class="icon-button" type="button" id="fecharCrDetalhe" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="cr-detail-body">
        <section class="cr-detail-summary">
          <article class="cr-detail-summary__main">
            <span>Valor do título</span>
            <strong>${formatCurrency(conta.valor)}</strong>
            <small>${getStatusLabel(status)}</small>
          </article>

          <article>
            <span>Vencimento</span>
            <strong>${formatDate(conta.data_vencimento)}</strong>
          </article>

          <article>
            <span>Recebimento</span>
            <strong>${formatDate(conta.data_pagamento)}</strong>
          </article>

          <article>
            <span>Parcela</span>
            <strong>${Number(conta.parcela || 1)}/${Number(conta.total_parcelas || 1)}</strong>
          </article>
        </section>

        <section class="cr-detail-section">
          <div class="cr-detail-section__header">
            <div>
              <h4>Informações financeiras</h4>
              <p>Regra: só entra no Fluxo de Caixa após baixa como recebido.</p>
            </div>
            <span class="${getStatusBadgeClass(status)}">${getStatusLabel(status)}</span>
          </div>

          <div class="cr-detail-grid">
            <div>
              <span>Origem</span>
              <strong>${conta.venda_id ? `Venda #${escapeHtml(conta.venda_id)}` : 'Manual'}</strong>
            </div>

            <div>
              <span>Forma de pagamento</span>
              <strong>${escapeHtml(conta.forma_pagamento || '-')}</strong>
            </div>

            <div>
              <span>Status financeiro</span>
              <strong>${getStatusLabel(status)}</strong>
            </div>

            <div>
              <span>Valor</span>
              <strong>${formatCurrency(conta.valor)}</strong>
            </div>
          </div>
        </section>

        <section class="cr-detail-note">
          <span>Observação</span>
          <p>${escapeHtml(conta.observacao || 'Nenhuma observação registrada.')}</p>
        </section>
        ${
          recebimentosParciais.length
            ? `
      <section class="cr-detail-section">
        <div class="cr-detail-section__header">
          <div>
            <h4>Recebimentos parciais</h4>
            <p>${recebimentosParciais.length} recebimento(s) registrado(s)</p>
          </div>
        </div>

        <div class="cr-detail-list">
          ${recebimentosParciais
            .map(
              (item) => `
                <div class="cr-detail-row">
                  <div>
                    <strong>${formatCurrency(item.valor)}</strong>
                    <small>${escapeHtml(item.descricao || 'Recebimento parcial')}</small>
                  </div>

                  <div>
                    <span>Data</span>
                    <strong>${formatDate(item.pagamento_data)}</strong>
                  </div>

                  <div>
                    <button
                      class="btn-inline btn-inline--warning"
                      type="button"
                      data-action="estornar-parcial-cr"
                      data-id="${item.id}"
                    >
                      <i class="fa-solid fa-rotate-left"></i>
                      Estornar
                    </button>
                  </div>
                </div>
              `
            )
            .join('')}
        </div>
      </section>
    `
            : ''
        }
      </div>

      <div class="cr-detail-footer">
        ${
          status === 'pago'
            ? `
              <button class="btn btn-warning" type="button" id="estornarCrDetalhe" data-id="${conta.id}">
                <i class="fa-solid fa-rotate-left"></i>
                Estornar baixa
              </button>
            `
            : `
              <button class="btn btn-primary" type="button" id="baixarCrDetalhe" data-id="${conta.id}">
                <i class="fa-solid fa-check"></i>
                Baixar como recebido
              </button>
            `
        }

        <button class="btn btn-light" type="button" id="fecharCrDetalheFooter">
          Fechar
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  document.getElementById('fecharCrDetalhe')?.addEventListener('click', () => modal.remove());
  document.getElementById('fecharCrDetalheFooter')?.addEventListener('click', () => modal.remove());

  document.getElementById('baixarCrDetalhe')?.addEventListener('click', async (event) => {
    const contaId = event.currentTarget.dataset.id;
    modal.remove();
    await baixarConta(contaId);
  });

  document.getElementById('estornarCrDetalhe')?.addEventListener('click', async (event) => {
    const contaId = event.currentTarget.dataset.id;
    modal.remove();
    await estornarConta(contaId);
  });

  modal.querySelectorAll("[data-action='estornar-parcial-cr']").forEach((button) => {
    button.addEventListener('click', async () => {
      await estornarRecebimentoParcial(button.dataset.id, modal);
    });
  });

  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.remove();
  });
}

async function gerarBoleto(contaReceberID) {
  // Cria ou reutiliza o modal de boleto
  let modal = document.getElementById('boletoModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'boletoModal';
    modal.className = 'modal-overlay';
    modal.innerHTML = `
      <div class="modal-card" style="max-width:500px;width:95vw">
        <div class="modal-card__header">
          <div>
            <h3><i class="fa-solid fa-barcode" style="margin-right:8px"></i>Boleto Bancário</h3>
            <p id="boletoSubtitulo" style="color:var(--text-muted);font-size:.9rem"></p>
          </div>
          <button type="button" class="icon-button" id="boletoFecharBtn" title="Fechar" aria-label="Fechar">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>
        <div id="boletoCorpo" style="padding:20px 24px 24px"></div>
        <div class="modal-card__footer" style="padding:16px 24px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:10px">
          <button type="button" class="btn btn-light" id="boletoFecharFooter">Fechar</button>
          <button type="button" class="btn btn-primary" id="boletoAbrirLinkBtn" style="display:none">
            <i class="fa-solid fa-arrow-up-right-from-square"></i> Abrir link
          </button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    document.getElementById('boletoFecharBtn')?.addEventListener('click', () => modal.classList.add('hidden'));
    document.getElementById('boletoFecharFooter')?.addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
  }

  modal.classList.remove('hidden');
  const corpo   = document.getElementById('boletoCorpo');
  const sub     = document.getElementById('boletoSubtitulo');
  const linkBtn = document.getElementById('boletoAbrirLinkBtn');

  if (sub) sub.textContent = 'Gerando boleto…';
  if (corpo) corpo.innerHTML = `<div class="module-feedback module-feedback--info">Aguarde…</div>`;
  if (linkBtn) linkBtn.style.display = 'none';

  try {
    const empresa = window.LfErpApi?.getEmpresaNome?.() || '';
    const resp = await api.request('/pagamentos/boleto/gerar', {
      method: 'POST',
      body:   { conta_receber_id: contaReceberID, empresa, empresa_id: api.getEmpresaId() }
    });

    const boleto  = resp.boleto || resp;
    const sandbox = resp.sandbox || boleto.demo;

    const linha = boleto.linhaDigitavel || boleto.linha_digitavel || null;
    const url   = boleto.invoiceUrl     || boleto.boleto_url      || null;

    if (sub) sub.textContent = sandbox ? 'Modo sandbox — dados de demonstração' : 'Boleto gerado com sucesso';

    corpo.innerHTML = `
      ${sandbox ? `<div class="module-feedback module-feedback--info" style="margin-bottom:14px">
        <i class="fa-solid fa-flask"></i>
        Modo <strong>Sandbox</strong> — configure a API Key Asaas em Configurações para emitir boletos reais.
      </div>` : ''}

      ${linha ? `
        <div style="margin-bottom:14px">
          <div style="font-size:.8rem;color:var(--text-muted);margin-bottom:4px;font-weight:600">LINHA DIGITÁVEL</div>
          <div style="
            background:var(--surface-2);
            border:1px solid var(--border);
            border-radius:10px;
            padding:12px 14px;
            font-family:monospace;
            font-size:.9rem;
            letter-spacing:.04em;
            word-break:break-all;
            cursor:pointer
          " id="boletoLinhaDigitavel" title="Clique para copiar">${escapeHtml(linha)}</div>
          <small style="color:var(--text-muted)">Clique na linha para copiar</small>
        </div>` : ''}

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px">
        <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px">
          <div style="font-size:.78rem;color:var(--text-muted)">ID Boleto</div>
          <div style="font-size:.85rem;font-weight:700;word-break:break-all">${escapeHtml(String(boleto.id || '-'))}</div>
        </div>
        <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px">
          <div style="font-size:.78rem;color:var(--text-muted)">Status</div>
          <div style="font-size:.85rem;font-weight:700">${escapeHtml(boleto.status || 'PENDING')}</div>
        </div>
      </div>`;

    if (url && String(url).startsWith('https://')) {
      linkBtn.style.display = 'inline-flex';
      linkBtn.onclick = () => window.open(url, '_blank', 'noopener,noreferrer');
    }

    // Copia linha ao clicar
    document.getElementById('boletoLinhaDigitavel')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(linha);
        showToast('Linha digitável copiada!', 'success');
      } catch { /* fallback silencioso */ }
    });

  } catch (err) {
    if (sub) sub.textContent = 'Erro ao gerar boleto';
    if (corpo) corpo.innerHTML = `<div class="module-feedback module-feedback--error">${escapeHtml(buildFriendlyError(err))}</div>`;
  }
}

async function abrirOrigemVenda(id) {
  try {
    const origem = await api.getOrigemVendaContaReceber(id);
    renderOrigemVenda(origem);
  } catch (error) {
    console.error('Erro ao abrir origem da venda:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  }
}

function renderOrigemVenda(data) {
  const modalExistente = document.getElementById('crOrigemVendaModal');
  if (modalExistente) modalExistente.remove();

  const venda = data?.venda || {};
  const conta = data?.conta || {};
  const itens = Array.isArray(data?.itens) ? data.itens : [];
  const parcelas = Array.isArray(data?.parcelas) ? data.parcelas : [];

  const modal = document.createElement('div');
  modal.id = 'crOrigemVendaModal';
  modal.className = 'modal-overlay cr-origin-overlay';

  modal.innerHTML = `
    <div class="modal-card cr-origin-card">
      <div class="cr-detail-header">
        <div>
          <span class="cr-detail-eyebrow">Venda #${escapeHtml(venda.id || '-')}</span>
          <h3>Origem da conta a receber</h3>
          <p>${escapeHtml(venda.cliente_nome || conta.cliente_nome || 'Cliente não informado')}</p>
        </div>

        <button class="icon-button" type="button" id="fecharCrOrigem" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="cr-detail-body">
        <section class="cr-detail-summary">
          <article class="cr-detail-summary__main">
            <span>Total da venda</span>
            <strong>${formatCurrency(venda.total)}</strong>
            <small>${formatDate(venda.data)}</small>
          </article>

          <article>
            <span>Pagamento</span>
            <strong>${escapeHtml(venda.pagamento || '-')}</strong>
          </article>

          <article>
            <span>Parcelas</span>
            <strong>${Number(venda.parcelas || 1)}x</strong>
          </article>

          <article>
            <span>Status</span>
            <strong>${escapeHtml(capitalize(venda.status_pagamento || 'pago'))}</strong>
          </article>
        </section>

        <section class="cr-detail-section">
          <div class="cr-detail-section__header">
            <div>
              <h4>Itens vendidos</h4>
              <p>Produtos que deram origem à conta</p>
            </div>
            <span>${itens.length} item(ns)</span>
          </div>

          <div class="cr-detail-list">
            ${
              itens.length
                ? itens
                    .map(
                      (item) => `
                  <div class="cr-detail-row">
                    <div>
                      <strong>${escapeHtml(item.produto_nome || 'Produto')}</strong>
                      <small>Qtd. ${Number(item.quantidade || 0)}</small>
                    </div>

                    <div>
                      <span>Preço unit.</span>
                      <strong>${formatCurrency(item.preco_unitario || 0)}</strong>
                    </div>

                    <div>
                      <span>Total</span>
                      <strong>${formatCurrency(item.total || 0)}</strong>
                    </div>
                  </div>
                `
                    )
                    .join('')
                : `<div class="empty-detail-state">Nenhum item vinculado.</div>`
            }
          </div>
        </section>

        <section class="cr-detail-section">
          <div class="cr-detail-section__header">
            <div>
              <h4>Parcelas geradas</h4>
              <p>Títulos financeiros vinculados à venda</p>
            </div>
            <span>${parcelas.length} parcela(s)</span>
          </div>

          <div class="cr-detail-list">
            ${
              parcelas.length
                ? parcelas
                    .map(
                      (parcela) => `
                  <div class="cr-detail-row">
                    <div>
                      <strong>Parcela ${Number(parcela.parcela || 1)}/${Number(parcela.total_parcelas || 1)}</strong>
                      <small>Vencimento: ${formatDate(parcela.data_vencimento)}</small>
                    </div>

                    <div>
                      <span>Status</span>
                      <strong>${getStatusLabel(normalizarStatus(parcela.status))}</strong>
                    </div>

                    <div>
                      <span>Valor</span>
                      <strong>${formatCurrency(parcela.valor || 0)}</strong>
                    </div>
                  </div>
                `
                    )
                    .join('')
                : `<div class="empty-detail-state">Nenhuma parcela vinculada.</div>`
            }
          </div>
        </section>
      </div>

      <div class="cr-detail-footer">
        <button class="btn btn-light" type="button" id="fecharCrOrigemFooter">
          Fechar
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  document.getElementById('fecharCrOrigem')?.addEventListener('click', () => modal.remove());
  document.getElementById('fecharCrOrigemFooter')?.addEventListener('click', () => modal.remove());

  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.remove();
  });
}

function renderErro(message) {
  const container = document.getElementById('contasReceberContainer');
  if (!container) return;

  container.innerHTML = `
    <section class="module-card">
      <div class="module-feedback module-feedback--error">
        ${escapeHtml(message)}
      </div>
    </section>
  `;
}

function normalizarStatus(status) {
  return String(status || 'pendente')
    .trim()
    .toLowerCase();
}

function getStatusLabel(status) {
  const normalized = normalizarStatus(status);

  if (normalized === 'pago') return 'Recebido';
  if (normalized === 'atrasado') return 'Atrasado';
  if (normalized === 'pendente') return 'Pendente';
  if (normalized === 'parcial') return 'Parcial';
  if (normalized === 'parcial_atrasado') return 'Parcial em atraso';

  return capitalize(normalized);
}

function getStatusBadgeClass(status) {
  const normalized = normalizarStatus(status);

  if (normalized === 'pago') return 'badge badge--success';
  if (normalized === 'atrasado') return 'badge badge--danger';
  if (normalized === 'pendente') return 'badge badge--warning';
  if (normalized === 'parcial_atrasado') return 'badge badge--danger';

  return 'badge badge--info';
}

function getDiasAtrasoHtml(status, dataVencimento) {
  if (status !== 'atrasado' && status !== 'parcial_atrasado') return '';
  if (!dataVencimento) return '';
  const hoje = new Date(`${todayFortaleza()}T12:00:00`);
  const venc = new Date(`${String(dataVencimento).slice(0, 10)}T12:00:00`);
  if (isNaN(venc.getTime())) return '';
  const dias = Math.round((hoje.getTime() - venc.getTime()) / 86400000);
  if (dias <= 0) return '';
  return `<small class="cr-dias-atraso">${dias} ${dias === 1 ? 'dia' : 'dias'}</small>`;
}

function getVencimentoInfo(dataVencimento) {
  if (!dataVencimento) return 'Sem vencimento';

  const hoje = new Date(`${todayFortaleza()}T12:00:00`);

  const vencimento = new Date(`${String(dataVencimento).slice(0, 10)}T12:00:00`);

  if (Number.isNaN(vencimento.getTime())) {
    return 'Vencimento informado';
  }

  const diffMs = vencimento.getTime() - hoje.getTime();
  const diffDias = Math.round(diffMs / (1000 * 60 * 60 * 24));

  if (diffDias < 0) return `${Math.abs(diffDias)} ${Math.abs(diffDias) === 1 ? 'dia' : 'dias'} em atraso`;
  if (diffDias === 0) return 'Vence hoje';
  if (diffDias === 1) return 'Vence amanhã';

  return `Vence em ${diffDias} ${diffDias === 1 ? 'dia' : 'dias'}`;
}


function formatDate(value) {
  if (!value) return '-';

  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza' });
}


function capitalize(value) {
  const text = String(value || '').trim();
  if (!text) return '';

  return text.charAt(0).toUpperCase() + text.slice(1);
}

function injectContasReceberStyles() {
  if (document.getElementById('contasReceberProfessionalStyles')) return;

  const style = document.createElement('style');
  style.id = 'contasReceberProfessionalStyles';
  style.textContent = `
    .cr-period-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }

    .cr-period-bar .periodo-local {
      margin-bottom: 0;
      flex: 1;
      min-width: 0;
    }

    .cr-toolbar-grid {
      display: flex;
      flex-direction: column;
      gap: 0;
      margin-bottom: 18px;
      width: 100%;
      box-sizing: border-box;
      background: linear-gradient(135deg, var(--surface), var(--surface-2));
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 10px clamp(18px, 2.25vw, 32px);
      box-shadow: 0 8px 22px rgba(15, 23, 42, .035);
    }

    .cr-toolbar-row1 {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: nowrap;
      min-width: 0;
      width: 100%;
      justify-content: flex-start;
    }

    .cr-toolbar-row2 {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-top: 10px;
      border-top: 1px solid var(--border-color, #e5e7eb);
    }

    .cr-chips-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      flex: 1;
    }

    .cr-util-actions {
      display: flex;
      gap: 4px;
      flex-shrink: 0;
      align-items: center;
    }

    /* ── Painel de filtros inline (substitui o modal overlay) ── */
    .cr-filtros-inline {
      background: linear-gradient(145deg, var(--surface), var(--surface-2));
      border: 1px solid var(--border);
      border-radius: 20px; padding: 18px 20px 16px;
      display: flex; flex-direction: column; gap: 14px;
      box-shadow: 0 10px 26px rgba(15, 23, 42, .045);
    }
    .cr-filtros-inline.hidden { display: none; }
    .cr-fi-panel-head { display:flex; align-items:center; justify-content:space-between; gap:16px; }
    .cr-fi-panel-kicker { display:flex; align-items:center; gap:8px; color:var(--text); font-size:.94rem; font-weight:800; }
    .cr-fi-panel-kicker i { color:var(--primary); }
    .cr-fi-panel-head p { margin:4px 0 0; color:var(--text-muted); font-size:.79rem; }
    .cr-fi-active-count { flex-shrink:0; padding:6px 10px; border:1px solid var(--border); border-radius:999px; color:var(--text-muted); background:var(--surface); font-size:.74rem; font-weight:700; }
    .cr-fi-active-count.is-active { border-color:color-mix(in srgb, var(--primary) 30%, var(--border)); color:var(--primary); background:var(--primary-soft); }
    .cr-fi-sections {
      display: grid; grid-template-columns: 1.25fr 1.1fr .95fr; gap: 12px;
    }
    @media (max-width: 820px) { .cr-fi-sections { grid-template-columns: 1fr; } }
    .cr-fi-section { display:flex; flex-direction:column; gap:10px; min-width:0; padding:14px; border:1px solid var(--border); border-radius:14px; background:color-mix(in srgb, var(--surface) 86%, var(--surface-2)); }
    .cr-fi-footer {
      display: flex; align-items: center; justify-content: flex-end;
      gap: 8px; border-top: 1px solid var(--border); padding-top: 14px;
    }
    .cr-fi-footer-note { margin-right:auto; color:var(--text-muted); font-size:.76rem; }
    .cr-fi-footer-note i { margin-right:5px; color:var(--primary); }
    .cr-filtros-lbl { display:flex; align-items:center; gap:7px; font-size:.71rem; font-weight:800; color:var(--text-muted); text-transform:uppercase; letter-spacing:.06em; }
    .cr-filtros-lbl i { color:var(--primary); font-size:.72rem; }
    .cr-fpills { display:flex; flex-wrap:wrap; gap:7px; }
    .cr-fpill { min-height:36px; background:var(--surface); border:1px solid var(--border); border-radius:10px; padding:6px 12px; font-size:.82rem; font-weight:650; color:var(--text); cursor:pointer; transition:background .15s,border-color .15s,color .15s,box-shadow .15s; }
    .cr-fpill:hover { border-color:var(--primary, #2563eb); color:var(--primary, #2563eb); background:var(--primary-soft); }
    .cr-fpill--active { background:var(--primary, #2563eb) !important; color:#fff !important; border-color:var(--primary, #2563eb) !important; box-shadow:0 5px 12px color-mix(in srgb,var(--primary) 22%,transparent); }
    .cr-filtros-badge { background: #fff; color: var(--primary, #2563eb); font-size: .7rem; font-weight: 800; border-radius: 99px; padding: 1px 6px; margin-left: 4px; display: inline-block; }
    .cr-filtros-trigger .cr-filtros-badge { background: rgba(255,255,255,.25); color: #fff; }
    .cr-fp-custom-dates { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .cr-fp-custom-dates .input { height: 36px; font-size: .82rem; padding: 0 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--text); flex: 1; min-width: 120px; }
    .cr-fp-custom-dates span { color: var(--text-muted); font-size: .82rem; flex-shrink: 0; }
    .cr-fp-custom-dates.hidden { display: none; }

    @media (max-width: 560px) {
      .cr-filtros-inline { padding:16px; border-radius:16px; }
      .cr-fi-panel-head { align-items:flex-start; }
      .cr-fi-panel-head p { max-width:260px; }
      .cr-fi-footer { flex-wrap:wrap; }
      .cr-fi-footer-note { width:100%; margin:0 0 4px; }
      .cr-fi-footer .btn { flex:1; justify-content:center; }
    }

    .cr-util-btn {
      height: 34px;
      padding: 0 10px;
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 0.82rem;
    }

    .cr-util-label {
      font-size: 0.80rem;
    }

    .cr-search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 0 14px;
      background: var(--surface);
      height: 44px;
      flex: 2;
      min-width: 160px;
      max-width: 320px;
    }

    .cr-search-box input {
      border: none;
      outline: none;
      background: transparent;
      color: var(--text);
      font-size: 0.94rem;
      width: 100%;
    }

    .cr-search-box i {
      color: var(--text-muted);
      font-size: 0.82rem;
    }

    .cr-filter-box select {
      min-height: 44px;
      min-width: 160px;
    }

    .cr-filter-box--cliente {
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 0 14px;
      background: var(--surface);
      height: 44px;
      flex: 1;
      min-width: 160px;
      max-width: 240px;
    }

    .cr-combobox__icon {
      color: var(--text-muted);
      font-size: 0.82rem;
      flex-shrink: 0;
    }

    .cr-filter-box--cliente .cr-combobox__input {
      border: none;
      outline: none;
      background: transparent;
      color: var(--text);
      font-size: 0.94rem;
      width: 100%;
      padding: 0;
      height: 100%;
    }

    .cr-primary-actions {
      display: flex;
      gap: 8px;
      flex-wrap: nowrap;
      align-items: center;
      margin-left: auto;
      flex-shrink: 0;
      padding-left: 10px;
      border-left: 1px solid var(--border);
    }

    /* A busca absorve a área disponível: o toolbar permanece equilibrado sem
       criar margens vazias nas laterais em telas largas. */
    .cr-toolbar-row1 .cr-search-box { max-width:none; min-width:220px; flex:1 1 360px; height:46px; border-radius:13px; }
    .cr-toolbar-row1 .cr-filter-box--cliente { flex:0 1 250px; min-width:190px; max-width:300px; height:46px; border-radius:13px; }
    .cr-month-nav { display:flex; align-items:center; gap:2px; height:46px; padding:3px; border:1px solid var(--border); border-radius:13px; background:var(--surface); flex-shrink:0; }
    .cr-month-nav__button { display:grid; width:32px; height:36px; place-items:center; border:0; border-radius:10px; background:transparent; color:var(--text-muted); cursor:pointer; font-size:.82rem; }
    .cr-month-nav__button:hover { background:var(--surface-2); color:var(--primary); }
    .cr-month-nav__button:focus-visible { outline:2px solid var(--primary); outline-offset:1px; }
    .cr-month-nav__label { min-width:116px; padding:0 4px; color:var(--text); font-size:.88rem; font-weight:800; text-align:center; white-space:nowrap; }

    /* ── Kebab menu ⋮ ── */
    .cr-more-menu { position: relative; flex-shrink: 0; }
    .cr-more-btn {
      height: 44px; min-width: 44px; width: 44px; padding: 0;
      border-radius: 14px; display: flex; align-items: center; justify-content: center;
      position: relative;
    }
    .cr-more-dropdown {
      position: absolute; right: 0; top: calc(100% + 6px);
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 12px; box-shadow: 0 8px 28px rgba(0,0,0,.12);
      min-width: 185px; z-index: 150; overflow: hidden;
    }
    .cr-more-dropdown.hidden { display: none; }
    .cr-more-item {
      display: flex; align-items: center; gap: 10px; width: 100%;
      padding: 10px 14px; border: none; background: transparent;
      cursor: pointer; font-size: .87rem; font-weight: 600;
      color: var(--text); text-align: left; font-family: inherit;
      transition: background .1s;
    }
    .cr-more-item:hover { background: var(--surface-2, rgba(0,0,0,.04)); }
    .cr-more-item i { color: var(--text-muted); width: 16px; text-align: center; }
    .cr-more-item--filtros { font-weight: 700; }
    .cr-more-divider { height: 1px; background: var(--border); margin: 4px 0; }
    .cr-more-btn--active { border-color: var(--primary); color: var(--primary); }
    .cr-more-badge {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 16px; height: 16px; border-radius: 99px; padding: 0 4px;
      background: var(--primary); color: #fff; font-size: .68rem; font-weight: 800;
      margin-left: 4px; line-height: 1;
    }
    .cr-filtros-badge--inline {
      background: var(--primary); color: #fff; font-size: .7rem; font-weight: 800;
      border-radius: 99px; padding: 1px 7px; margin-left: auto;
    }

    /* ── Resumo de vencimentos: informação concisa, com ação para atrasos ── */
    .cr-alertas-venc {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
      gap: 10px;
      margin-bottom: 16px;
    }
    .cr-alert-insight {
      display: flex;
      align-items: center;
      min-width: 0;
      min-height: 74px;
      gap: 11px;
      padding: 12px 14px;
      border: 1px solid var(--border);
      border-radius: 14px;
      background: var(--surface);
    }
    .cr-alert-insight__icon {
      display: grid;
      flex: 0 0 34px;
      width: 34px;
      height: 34px;
      place-items: center;
      border-radius: 10px;
      font-size: .86rem;
    }
    .cr-alert-insight__content { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
    .cr-alert-insight__eyebrow { color: var(--text-muted); font-size: .72rem; font-weight: 800; letter-spacing: .03em; text-transform: uppercase; }
    .cr-alert-insight__content strong { overflow: hidden; color: var(--text); font-size: .93rem; font-variant-numeric: tabular-nums; text-overflow: ellipsis; white-space: nowrap; }
    .cr-alert-insight--danger { border-color: rgba(220,38,38,.18); background: linear-gradient(110deg, var(--danger-soft, rgba(220,38,38,.08)), var(--surface) 68%); }
    .cr-alert-insight--danger .cr-alert-insight__icon { background: rgba(220,38,38,.12); color: #c62828; }
    .cr-alert-insight--danger .cr-alert-insight__content strong { color: #c62828; }
    .cr-alert-insight--warning { border-color: rgba(217,119,6,.18); background: linear-gradient(110deg, var(--warning-soft, rgba(217,119,6,.08)), var(--surface) 68%); }
    .cr-alert-insight--warning .cr-alert-insight__icon { background: rgba(217,119,6,.12); color: #a16207; }
    .cr-alert-insight--info { border-color: rgba(8,145,178,.18); background: linear-gradient(110deg, var(--info-soft, rgba(8,145,178,.08)), var(--surface) 68%); }
    .cr-alert-insight--info .cr-alert-insight__icon { background: rgba(8,145,178,.12); color: #0e7490; }
    .cr-alert-insight__action {
      display: inline-flex;
      flex: 0 0 auto;
      align-items: center;
      gap: 6px;
      padding: 7px 9px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: #b91c1c;
      cursor: pointer;
      font: inherit;
      font-size: .76rem;
      font-weight: 800;
    }
    .cr-alert-insight__action:hover { background: rgba(220,38,38,.10); }
    .cr-alert-insight__action:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }

    .sort-icon {
      font-size: 0.72rem;
      margin-left: 2px;
      opacity: 0.55;
      font-style: normal;
    }

    .sort-icon--asc,
    .sort-icon--desc {
      opacity: 1;
      color: var(--primary);
    }

    mark.cr-hl {
      background: rgba(234, 179, 8, 0.28);
      color: inherit;
      border-radius: 3px;
      padding: 0 1px;
    }

    .cr-dias-atraso {
      display: block;
      color: #dc2626;
      font-weight: 800;
      font-size: 11px;
      margin-top: 3px;
    }

    #crHistoricoClienteModal .cr-detail-row {
      grid-template-columns: 1.2fr 0.8fr 0.8fr 0.8fr;
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) .cr-explain-card {
        border-color: rgba(96, 165, 250, 0.18);
        background: linear-gradient(135deg, rgba(37, 99, 235, 0.13), rgba(8, 145, 178, 0.1));
      }
      :root:not([data-theme="light"]) .cr-dias-atraso {
        color: #f87171;
      }
      :root:not([data-theme="light"]) mark.cr-hl {
        background: rgba(234, 179, 8, 0.38);
      }
    }

    :root[data-theme="dark"] .cr-explain-card {
      border-color: rgba(96, 165, 250, 0.18);
      background: linear-gradient(135deg, rgba(37, 99, 235, 0.13), rgba(8, 145, 178, 0.1));
    }
    :root[data-theme="dark"] .cr-dias-atraso {
      color: #f87171;
    }
    :root[data-theme="dark"] mark.cr-hl {
      background: rgba(234, 179, 8, 0.38);
    }

    .cr-stats-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }

    .cr-module-card {
      position: relative;
      padding-bottom: 24px;
    }

    .cr-explain-card {
      border: 1px solid rgba(37, 99, 235, 0.14);
      background: linear-gradient(135deg, rgba(37, 99, 235, 0.07), rgba(8, 145, 178, 0.05));
      border-radius: 10px;
      padding: 8px 14px;
      margin-bottom: 14px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .cr-explain-card strong {
      display: inline;
      color: var(--primary-hover);
      font-weight: 700;
      margin-right: 4px;
    }

    .cr-explain-card span {
      color: var(--text-soft);
      font-weight: 500;
      font-size: 0.85rem;
      line-height: 1.3;
    }

    .cr-explain-card .cr-explain-ico {
      color: var(--primary, #2563eb);
      font-size: 0.85rem;
      flex-shrink: 0;
    }

    .cr-stat-card {
      min-width: 170px;
      position: relative;
      overflow: hidden;
    }

    .cr-stat-card small {
      color: var(--text-muted);
      font-weight: 700;
      font-size: 0.78rem;
    }

    .cr-stat-card--pendente {
      border-color: rgba(217, 119, 6, 0.2);
    }

    .cr-stat-card--atrasado {
      border-color: rgba(220, 38, 38, 0.2);
    }

    .cr-stat-card--pago {
      border-color: rgba(22, 163, 74, 0.2);
    }

    .cr-stat-card--parcial {
  border-color: rgba(8, 145, 178, 0.24);
}

    .badge--warning {
      background: var(--warning-soft);
      color: #a16207;
      border-color: rgba(217, 119, 6, 0.16);
    }

    .badge--info {
      background: var(--info-soft);
      color: #0e7490;
      border-color: rgba(8, 145, 178, 0.16);
    }

    .btn-inline--success {
      color: var(--success);
      border-color: rgba(22, 163, 74, 0.2);
    }

    .btn-inline--success:hover {
      background: var(--success-soft);
      color: #15803d;
    }

    .btn-inline--warning {
      color: #d97706;
      border-color: rgba(217, 119, 6, 0.24);
    }

    .btn-inline--warning:hover {
      background: var(--warning-soft);
      color: #b45309;
    }

    .btn-inline--danger {
  color: #dc2626;
  border-color: rgba(220, 38, 38, 0.22);
}

.btn-inline--danger:hover {
  background: rgba(220, 38, 38, 0.08);
  color: #b91c1c;
}

    .btn-warning {
      background: #d97706;
      color: #ffffff;
      border-color: #d97706;
    }

    .btn-warning:hover {
      background: #b45309;
      border-color: #b45309;
    }

    .empty-table-state {
      min-height: 120px;
      display: grid;
      place-items: center;
      text-align: center;
      color: var(--text-muted);
      gap: 4px;
    }

    .empty-table-state strong {
      display: block;
      color: var(--text);
      font-weight: 800;
    }

    .empty-table-state span {
      display: block;
      color: var(--text-muted);
      font-size: 0.9rem;
    }

    .table-primary {
      display: grid;
      gap: 3px;
    }

    .table-primary small {
      color: var(--text-muted);
      font-size: 0.78rem;
      font-weight: 600;
    }

    .cr-detail-overlay,
    .cr-origin-overlay {
      padding: 18px;
      align-items: center;
    }

    .cr-detail-card,
.cr-origin-card {
  width: min(100%, 820px);
  height: auto;
  max-height: calc(100vh - 36px);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border-radius: 26px;
  padding: 0;
}

    .cr-detail-header {
      padding: 20px 22px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-shrink: 0;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      background:
        radial-gradient(circle at top right, rgba(37, 99, 235, 0.08), transparent 32%),
        var(--surface);
    }

    .cr-detail-eyebrow {
      display: inline-flex;
      width: fit-content;
      padding: 5px 10px;
      margin-bottom: 8px;
      border-radius: 999px;
      background: var(--primary-soft);
      color: var(--primary-hover);
      font-size: 0.74rem;
      font-weight: 800;
    }

    .cr-detail-header h3 {
      font-size: 1.28rem;
      font-weight: 800;
      letter-spacing: -0.04em;
      color: var(--text);
      margin-bottom: 4px;
    }

    .cr-detail-header p {
      color: var(--text-muted);
      font-size: 0.9rem;
      font-weight: 600;
    }

    .cr-detail-body {
  padding: 18px 22px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  min-height: 0;
  flex: 1 1 auto;
}

    .cr-detail-summary {
      display: grid;
      grid-template-columns: 1.25fr repeat(3, minmax(0, 1fr));
      gap: 10px;
    }

    .cr-detail-summary article,
    .cr-detail-note {
      border: 1px solid var(--border);
      background: var(--surface-2);
      border-radius: 18px;
      padding: 14px 16px;
      min-width: 0;
    }

    .cr-detail-summary article span,
    .cr-detail-note span,
    .cr-detail-grid span {
      display: block;
      color: var(--text-muted);
      font-size: 0.76rem;
      font-weight: 800;
      margin-bottom: 6px;
    }

    .cr-detail-summary article strong,
    .cr-detail-grid strong {
      display: block;
      color: var(--text);
      font-size: 0.98rem;
      font-weight: 800;
      line-height: 1.25;
      word-break: break-word;
    }

    .cr-detail-summary__main strong {
      font-size: 1.35rem !important;
      letter-spacing: -0.04em;
    }

    .cr-detail-summary article small {
      display: block;
      margin-top: 6px;
      color: var(--text-muted);
      font-weight: 700;
    }

    .cr-detail-note {
      padding: 12px 16px;
    }

    .cr-detail-note p {
      color: var(--text);
      font-weight: 700;
      line-height: 1.45;
    }

    .cr-detail-section {
      border: 1px solid var(--border);
      border-radius: 20px;
      background: var(--surface);
      overflow: hidden;
    }

    .cr-detail-section__header {
      padding: 13px 16px;
      background: var(--surface-2);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }

    .cr-detail-section__header h4 {
      color: var(--text);
      font-size: 0.98rem;
      font-weight: 800;
      margin-bottom: 3px;
    }

    .cr-detail-section__header p {
      color: var(--text-muted);
      font-size: 0.82rem;
      font-weight: 600;
    }

    .cr-detail-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      padding: 14px 16px;
    }

    .cr-detail-grid > div {
      border: 1px solid var(--border);
      background: var(--surface-2);
      border-radius: 16px;
      padding: 12px;
    }

    .cr-detail-list {
      display: grid;
    }

    .cr-detail-row {
      display: grid;
      grid-template-columns: 1.4fr 0.8fr 0.8fr;
      gap: 14px;
      align-items: center;
      padding: 13px 16px;
      border-bottom: 1px solid var(--border);
    }

    .cr-detail-row:last-child {
      border-bottom: none;
    }

    .cr-detail-row strong {
      color: var(--text);
      font-size: 0.92rem;
      font-weight: 800;
    }

    .cr-detail-row small,
    .cr-detail-row span {
      display: block;
      color: var(--text-muted);
      font-size: 0.76rem;
      font-weight: 700;
      margin-bottom: 3px;
    }

    .empty-detail-state {
      padding: 18px 16px;
      color: var(--text-muted);
      font-weight: 700;
    }

    .cr-detail-footer {
  padding: 14px 22px 18px;
  border-top: 1px solid var(--border);
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  background: var(--surface);
  flex-shrink: 0;
}

    .cr-detail-card .form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 20px;
}

.cr-detail-card .form-group {
  display: grid;
  gap: 8px;
}

.cr-detail-card .form-group--full {
  grid-column: 1 / -1;
}

.cr-detail-card .form-group label {
  color: var(--text-soft);
  font-size: 0.88rem;
  font-weight: 800;
}

.cr-detail-card .form-group small {
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1.35;
}

.cr-detail-card .input,
.cr-detail-card input,
.cr-detail-card select,
.cr-detail-card textarea {
  width: 100%;
  min-height: 48px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  color: var(--text);
  padding: 0 14px;
  font-size: 0.95rem;
  font-weight: 700;
  outline: none;
  box-shadow: var(--shadow-xs);
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    background 0.18s ease;
}

.cr-detail-card textarea.input,
.cr-detail-card textarea {
  min-height: 96px;
  padding-top: 12px;
  resize: vertical;
}

.cr-detail-card .input::placeholder,
.cr-detail-card input::placeholder,
.cr-detail-card textarea::placeholder {
  color: var(--text-light);
  font-weight: 600;
}

.cr-detail-card .input:focus,
.cr-detail-card input:focus,
.cr-detail-card select:focus,
.cr-detail-card textarea:focus {
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 4px rgba(37, 99, 235, 0.1);
}

.cr-detail-card input[type='date'] {
  color-scheme: light;
}

.cr-detail-card input[type='date']::-webkit-calendar-picker-indicator {
  cursor: pointer;
  opacity: 0.7;
}

.cr-detail-card input[type='date']::-webkit-calendar-picker-indicator:hover {
  opacity: 1;
}

    @media (max-width: 980px) {
      .cr-toolbar-row1 {
        flex-direction: column;
      }

      .cr-filter-box--cliente { min-width: unset; width: 100%; }

      .cr-primary-actions {
        display: grid;
        grid-template-columns: 1fr 1fr 1fr;
        width: 100%;
        margin-left: 0;
        padding: 10px 0 0;
        border-top: 1px solid var(--border);
        border-left: 0;
      }

      .cr-toolbar-row1 .cr-search-box,
      .cr-toolbar-row1 .cr-filter-box--cliente { flex-basis: 100%; width: 100%; }

      .cr-toolbar-row2 {
        flex-wrap: wrap;
      }

      .cr-util-label { display: none; }

      .cr-detail-summary,
      .cr-detail-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .cr-detail-row {
        grid-template-columns: 1fr;
        gap: 8px;
      }
    }

    @media (max-width: 560px) {
      .cr-detail-overlay,
      .cr-origin-overlay {
        padding: 10px;
        align-items: flex-start;
      }

      .cr-detail-card .form-grid {
  grid-template-columns: 1fr;
}

      .cr-detail-card,
      .cr-origin-card {
        max-height: calc(100vh - 20px);
        border-radius: 20px;
      }

      .cr-detail-summary,
      .cr-detail-grid {
        grid-template-columns: 1fr;
      }

      .cr-detail-body {
        padding: 14px;
      }

      .cr-primary-actions {
        grid-template-columns: 1fr;
      }
    }

    .cr-detail-card {
  height: min(92vh, 820px);
}

.cr-detail-body {
  overflow-y: auto !important;
  overflow-x: hidden;
  min-height: 0;
  flex: 1;
}

.cr-detail-section {
  overflow: visible;
}

.cr-detail-grid {
  overflow: visible;
}

.cr-detail-list {
  overflow: visible;
}

.cr-detail-row {
  min-height: auto;
}

.cr-detail-footer {
  flex-shrink: 0;
}

.lf-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 16px 0 4px;
}
.lf-pagination__btn {
  width: 36px;
  height: 36px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text);
}
.lf-pagination__btn:hover:not(:disabled) {
  background: var(--surface-2);
}
.lf-pagination__btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.lf-pagination__info {
  font-size: 0.88rem;
  font-weight: 700;
  color: var(--text-muted);
}
.lf-pagination__info small {
  font-weight: 600;
  font-size: 0.8rem;
}
    @media (max-width: 620px) {
      .cr-alertas-venc { grid-template-columns: 1fr; }
      .cr-alert-insight { min-height: 66px; }
    }

    /* ── Coluna Situação ── */
    .cr-th-situacao { width: 60px; text-align: center; }
    .cr-status-icon {
      display: flex; align-items: center; justify-content: center;
      width: 34px; height: 34px; border-radius: 50%; border: none;
      cursor: pointer; margin: 0 auto; font-size: 1.22rem; background: transparent;
      transition: transform .12s, opacity .12s;
    }
    .cr-status-icon:hover { transform: scale(1.2); opacity: .8; }
    .cr-status-icon--verde    { color: #16a34a; }
    .cr-status-icon--vermelho { color: #dc2626; }
    .cr-status-icon--amarelo  { color: #d97706; }
    .cr-status-icon--cinza    { color: var(--text-muted); }

    /* ── Destaque de linha ── */
    tr.cr-row--vermelho td:first-child { border-left: 3px solid rgba(220,38,38,.55); }
    tr.cr-row--amarelo  { background: rgba(217,119,6,.04); }

    /* ── Chip de vencimento ── */
    .cr-venc-chip {
      display: inline-block; padding: 2px 8px; border-radius: 20px;
      font-size: .73rem; font-weight: 700; margin-top: 3px;
    }
    .cr-venc-chip--verde    { background: var(--success-soft); color: #15803d; }
    .cr-venc-chip--vermelho { background: var(--danger-soft);  color: #b91c1c; }
    .cr-venc-chip--amarelo  { background: var(--warning-soft); color: #b45309; }
    .cr-venc-chip--cinza    { background: var(--surface-2);    color: var(--text-muted); }

    /* ── Nome do cliente clicável ── */
    .cr-cliente-link {
      background: none; border: none; cursor: pointer; padding: 0;
      color: var(--text); font-weight: 800; font-size: inherit; text-align: left;
      font-family: inherit; transition: color .15s;
    }
    .cr-cliente-link:hover { color: var(--primary); text-decoration: underline; }

    /* ── Combobox de clientes ── */
    .cr-combobox { position: relative; }
    .cr-combobox__input { width: 100%; }
    .cr-combobox__dropdown {
      display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 200;
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,.14);
      max-height: 220px; overflow-y: auto; margin-top: 4px;
    }
    .cr-combobox__opt {
      padding: 8px 14px; cursor: pointer; font-size: .88rem; font-weight: 600;
      color: var(--text); transition: background .1s;
    }
    .cr-combobox__opt:hover, .cr-combobox__opt--sel { background: var(--surface-2); }
    .cr-combobox__opt--sel { color: var(--primary); font-weight: 800; }

    /* ── Modal visão do cliente ── */
    .cr-detail-overlay {
      position: fixed; inset: 0; background: rgba(0,0,0,.45); z-index: 9999;
      display: flex; align-items: flex-start; justify-content: center;
      padding: 24px 12px; overflow-y: auto;
    }
    .cr-detail-card {
      background: var(--surface); border-radius: 18px; width: 100%; max-width: 680px;
      box-shadow: 0 8px 40px rgba(0,0,0,.18); display: flex; flex-direction: column;
    }
    .cr-detail-header {
      display: flex; justify-content: space-between; align-items: flex-start;
      padding: 20px 24px 0; gap: 12px; flex-shrink: 0;
    }
    .cr-detail-header h3 { margin: 0; font-size: 1.2rem; font-weight: 900; }
    .cr-detail-eyebrow {
      display: block; font-size: .7rem; font-weight: 800; letter-spacing: .06em;
      text-transform: uppercase; color: var(--primary); margin-bottom: 2px;
    }
    .cr-detail-body { padding: 16px 24px 24px; overflow-y: auto; }
    .cr-detail-footer {
      display: flex; gap: 10px; justify-content: flex-end;
      padding: 14px 24px 20px; border-top: 1px solid var(--border); flex-shrink: 0;
    }
    .cr-detail-summary {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px;
    }
    .cr-detail-summary article {
      background: var(--surface-2); border-radius: 12px; padding: 10px 12px;
      display: flex; flex-direction: column; gap: 3px; min-width: 0;
    }
    .cr-detail-summary article span { font-size: .68rem; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cr-detail-summary article strong { font-size: clamp(.88rem, 2.2vw, 1.05rem); font-weight: 900; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
    .cr-detail-summary article small { font-size: .7rem; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cr-detail-summary__main { background: var(--primary-pale, color-mix(in srgb,var(--primary) 12%,transparent)) !important; }
    .cr-detail-section { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
    .cr-detail-section__header {
      display: flex; justify-content: space-between; align-items: flex-start;
      padding: 12px 16px; border-bottom: 1px solid var(--border);
    }
    .cr-detail-section__header h4 { margin: 0; font-size: .95rem; font-weight: 900; }
    .cr-detail-section__header p { margin: 2px 0 0; font-size: .76rem; color: var(--text-muted); }
    .cr-vc-list { display: flex; flex-direction: column; }
    .cr-vc-row {
      display: grid; grid-template-columns: 40px 1fr auto auto;
      gap: 10px; align-items: center; padding: 10px 16px;
      border-bottom: 1px solid var(--border);
    }
    .cr-vc-row:last-child { border-bottom: none; }
    .cr-vc-row__info strong { font-size: .88rem; font-weight: 800; display: block; }
    .cr-vc-row__info small { color: var(--text-muted); font-size: .75rem; }
    .cr-vc-row__valor { text-align: right; }
    .cr-vc-row__valor strong { display: block; font-size: .94rem; font-weight: 800; }
    .cr-vc-row__icon { display: flex; align-items: center; justify-content: center; font-size: 1.1rem; }
    .cr-vc-progress { padding: 10px 16px; border-bottom: 1px solid var(--border); }
    .cr-vc-progress__label {
      display: flex; justify-content: space-between;
      font-size: .78rem; font-weight: 700; margin-bottom: 4px; color: var(--text-muted);
    }
    .cr-vc-progress__label span:first-child { color: var(--text); font-weight: 800; }
    .cr-vc-progress__bar { background: var(--surface-2); border-radius: 20px; height: 8px; overflow: hidden; }
    .cr-vc-progress__fill { height: 100%; background: var(--primary); border-radius: 20px; transition: width .3s ease; }

    @media (max-width: 520px) {
      .cr-detail-summary { grid-template-columns: 1fr 1fr; }
      .cr-vc-row { grid-template-columns: 36px 1fr; grid-template-rows: auto auto; }
      .cr-vc-row__acao { grid-column: 2; }
    }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) .cr-combobox__dropdown { box-shadow: 0 4px 24px rgba(0,0,0,.5); }
      :root:not([data-theme="light"]) .cr-detail-card { box-shadow: 0 8px 40px rgba(0,0,0,.5); }
    }
    :root[data-theme="dark"] .cr-combobox__dropdown { box-shadow: 0 4px 24px rgba(0,0,0,.5); }
    :root[data-theme="dark"] .cr-detail-card { box-shadow: 0 8px 40px rgba(0,0,0,.5); }

    /* ── Descrição + parcela abaixo do cliente ── */
    .cr-desc-parcela {
      color: var(--text-muted); font-size: .75rem; font-weight: 600;
      display: block; margin-top: 2px; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis; max-width: 220px;
    }

    /* ── Checkbox de seleção ── */
    .cr-th-check, .cr-td-check {
      width: 36px; text-align: center; padding: 8px 4px; vertical-align: middle;
    }
    .cr-check-item, #crCheckAll {
      width: 16px; height: 16px; cursor: pointer; accent-color: var(--primary);
    }

    /* ── Barra de ação em lote ── */
    .cr-lote-bar {
      position: fixed; bottom: 28px; left: 50%; transform: translateX(-50%);
      background: var(--primary); color: #fff; border-radius: 40px;
      padding: 10px 20px; display: flex; align-items: center; gap: 12px;
      box-shadow: 0 4px 24px rgba(0,0,0,.3); z-index: 9000;
      font-weight: 700; font-size: .88rem; white-space: nowrap;
      width: max-content; max-width: calc(100vw - 32px); flex-wrap: wrap; justify-content: center;
    }
    .cr-lote-bar .btn-success { background: #16a34a; color: #fff; border: none; }
    .cr-lote-bar .btn-light   { background: rgba(255,255,255,.2); color: #fff; border: none; }
    .cr-lote-bar .btn-success:hover { background: #15803d; }
    .cr-lote-bar .btn-light:hover   { background: rgba(255,255,255,.3); }
    .btn-sm { padding: 5px 12px; font-size: .8rem; }

    /* ── Variante warning do btn ── */
    .btn-warning {
      background: linear-gradient(135deg, #d97706, #f59e0b);
      color: #fff; border: none;
    }
    .btn-warning:hover { background: linear-gradient(135deg, #b45309, #d97706); }

    /* ── Quick-filter chips de status ── */
    .cr-chip {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 5px 12px; border-radius: 20px; border: 1.5px solid var(--border);
      background: var(--surface); color: var(--text-muted); font-size: .78rem;
      font-weight: 700; cursor: pointer; transition: all .15s; white-space: nowrap;
      font-family: inherit;
    }
    .cr-chip:hover { border-color: var(--primary); color: var(--primary); background: var(--surface-2); }
    .cr-chip--active {
      border-color: var(--primary); color: var(--primary);
      background: color-mix(in srgb, var(--primary) 12%, transparent);
      font-weight: 800;
    }

    /* ── Badge de filtros ativos ── */
    .cr-filter-badge {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 18px; height: 18px; border-radius: 9px; padding: 0 5px;
      background: #fff; color: var(--primary); font-size: .7rem; font-weight: 900;
      margin-left: 4px;
    }
    .btn-warning .cr-filter-badge { color: var(--warning, #d97706); }

    /* ── Tfoot ── */
    .cr-tfoot-row td { background: var(--surface-2); border-top: 1px solid var(--border); }

    /* ── Popover de baixa rápida ── */
    .cr-popover {
      position: absolute; z-index: 9999;
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 16px; box-shadow: 0 8px 32px rgba(0,0,0,.18);
      padding: 14px 16px; width: 260px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .cr-popover__header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .cr-popover__cliente { font-weight: 800; font-size: .9rem; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cr-popover__valor   { font-weight: 800; font-size: 1rem; color: var(--primary); white-space: nowrap; }
    .cr-popover__desc    { font-size: .76rem; color: var(--text-muted); font-weight: 600; margin-top: -4px; }
    .cr-popover__fields  { display: flex; flex-direction: column; gap: 7px; }
    .cr-popover__input {
      width: 100%; min-height: 36px; border: 1px solid var(--border); border-radius: 10px;
      padding: 0 10px; background: var(--surface); color: var(--text);
      font-size: .88rem; font-weight: 700; outline: none; box-sizing: border-box;
    }
    .cr-popover__input:focus { border-color: var(--primary); }
    .cr-popover__btns { display: flex; gap: 8px; }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) .cr-popover { box-shadow: 0 8px 32px rgba(0,0,0,.42); }
      :root:not([data-theme="light"]) tr.cr-row--amarelo  { background: rgba(217,119,6,.07); }
      :root:not([data-theme="light"]) .cr-venc-chip--verde    { background: rgba(22,163,74,.18);  color: #4ade80; }
      :root:not([data-theme="light"]) .cr-venc-chip--vermelho { background: rgba(220,38,38,.18);  color: #f87171; }
      :root:not([data-theme="light"]) .cr-venc-chip--amarelo  { background: rgba(217,119,6,.18);  color: #fbbf24; }
      :root:not([data-theme="light"]) .cr-sticky-bar--vermelho { color: #f87171; }
      :root:not([data-theme="light"]) .cr-sticky-bar--verde    { color: #4ade80; }
      :root:not([data-theme="light"]) .cr-status-icon--verde   { color: #4ade80; }
      :root:not([data-theme="light"]) .cr-status-icon--vermelho{ color: #f87171; }
      :root:not([data-theme="light"]) .cr-status-icon--amarelo { color: #fbbf24; }
    }
    :root[data-theme="dark"] .cr-popover { box-shadow: 0 8px 32px rgba(0,0,0,.42); }
    :root[data-theme="dark"] tr.cr-row--amarelo  { background: rgba(217,119,6,.07); }
    :root[data-theme="dark"] .cr-venc-chip--verde    { background: rgba(22,163,74,.18);  color: #4ade80; }
    :root[data-theme="dark"] .cr-venc-chip--vermelho { background: rgba(220,38,38,.18);  color: #f87171; }
    :root[data-theme="dark"] .cr-venc-chip--amarelo  { background: rgba(217,119,6,.18);  color: #fbbf24; }
    :root[data-theme="dark"] .cr-sticky-bar--vermelho { color: #f87171; }
    :root[data-theme="dark"] .cr-sticky-bar--verde    { color: #4ade80; }
    :root[data-theme="dark"] .cr-status-icon--verde   { color: #4ade80; }
    :root[data-theme="dark"] .cr-status-icon--vermelho{ color: #f87171; }
    :root[data-theme="dark"] .cr-status-icon--amarelo { color: #fbbf24; }
  `;

  document.head.appendChild(style);
}

function _crNcSpinner(id, label, ini) {
  return `
    <div class="cr-nc-spinner-block">
      <span class="cr-nc-field-lbl">${label}</span>
      <div class="cr-nc-spinner">
        <button type="button" class="cr-nc-spin-up" data-spin="${id}" title="Aumentar" aria-label="Aumentar"><i class="fa-solid fa-chevron-up"></i></button>
        <span class="cr-nc-spin-val" id="${id}Val">${ini}</span>
        <button type="button" class="cr-nc-spin-down" data-spin="${id}" title="Diminuir" aria-label="Diminuir"><i class="fa-solid fa-chevron-down"></i></button>
      </div>
    </div>`;
}

function _injectCrNcStyles() {
  if (document.getElementById('crNcModalStyles')) return;
  const s = document.createElement('style');
  s.id = 'crNcModalStyles';
  s.textContent = `
    .cr-nc-card {
      width: min(96vw, 900px) !important;
      max-width: min(96vw, 900px) !important;
      max-height: 94vh;
    }

    .cr-nc-body {
      display: grid !important;
      grid-template-columns: minmax(0,1fr) minmax(0,1fr) !important;
      gap: 0 !important;
      padding: 0 !important;
      overflow: visible !important;
      width: 100% !important;
      min-height: unset !important;
      flex: 1 1 auto !important;
    }
    .cr-nc-col { display: flex; flex-direction: column; min-width: 0; }
    .cr-nc-col:first-child { border-right: 1px solid var(--border); }

    .cr-nc-spinner-block { display: flex; flex-direction: column; gap: 6px; }
    .cr-nc-field-lbl { font-size: .8rem; font-weight: 600; color: var(--text-muted); }
    .cr-nc-spinner {
      display: flex; flex-direction: column; align-items: stretch;
      border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
      width: fit-content;
    }
    .cr-nc-spin-up, .cr-nc-spin-down {
      border: none; background: var(--surface-2); color: var(--text-muted);
      padding: 6px 16px; cursor: pointer; font-size: .75rem;
      transition: background .1s, color .1s;
    }
    .cr-nc-spin-up:hover, .cr-nc-spin-down:hover { background: var(--primary-soft); color: var(--primary); }
    .cr-nc-spin-val {
      font-size: 1rem; font-weight: 900; font-variant-numeric: tabular-nums;
      color: var(--text); padding: 4px 16px; min-width: 44px; text-align: center;
    }

    .cr-nc-section {
      padding: 18px 22px;
      border-bottom: 1px solid var(--border);
    }
    .cr-nc-col .cr-nc-section:last-child { border-bottom: none; }
    .cr-nc-section-title {
      font-size: 0.68rem; font-weight: 900; color: var(--text-muted);
      text-transform: uppercase; letter-spacing: .08em; margin-bottom: 10px;
    }

    /* Agrupador de cells */
    .cr-nc-card-group {
      border: 1px solid var(--border);
      border-radius: 18px;
      overflow: hidden;
      background: var(--surface);
    }

    /* Cell individual */
    .cr-nc-cell {
      display: flex; align-items: center; gap: 14px;
      padding: 13px 16px; border-bottom: 1px solid var(--border);
      background: var(--surface); transition: background .1s;
    }
    .cr-nc-cell:last-child { border-bottom: none; }
    .cr-nc-cell:focus-within { background: var(--surface-2, rgba(0,0,0,.025)); }

    /* Duas cells em linha */
    .cr-nc-cells-2col {
      display: grid; grid-template-columns: 1fr 1fr;
      border-bottom: 1px solid var(--border);
    }
    .cr-nc-cells-2col .cr-nc-cell { border-bottom: none; }
    .cr-nc-cells-2col .cr-nc-cell:first-child { border-right: 1px solid var(--border); }
    .cr-nc-cells-2col--last { border-bottom: none; }
    .cr-nc-cells-3col { display: grid; grid-template-columns: 1fr 1fr 1fr; border-bottom: 1px solid var(--border); }
    .cr-nc-cells-3col:last-child { border-bottom: none; }
    .cr-nc-cells-3col .cr-nc-cell { border-bottom: none; }
    .cr-nc-cells-3col .cr-nc-cell:not(:last-child) { border-right: 1px solid var(--border); }

    /* Ícone da cell */
    .cr-nc-cell-ico {
      width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center; font-size: 0.88rem;
      background: var(--surface-2); color: var(--text-muted);
    }
    .cr-nc-cell-ico--green { background: rgba(22,163,74,.1); color: #16a34a; }
    .cr-nc-cell-ico--blue  { background: rgba(37,99,235,.1); color: #2563eb; }
    .cr-nc-cell-ico--orange{ background: rgba(217,119,6,.12); color: #c2410c; }

    /* Conteúdo da cell */
    .cr-nc-cell-content { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }

    .cr-nc-lbl {
      display: block; font-size: 0.67rem; font-weight: 900; color: var(--text-muted);
      text-transform: uppercase; letter-spacing: .06em;
    }
    .cr-nc-req { color: var(--danger, #dc2626); }

    /* Input dentro da cell — sem borda, fundo transparente */
    .cr-nc-cell-input {
      border: none !important; outline: none !important;
      background: transparent !important; padding: 0 !important;
      margin: 0 !important; min-height: unset !important;
      border-radius: 0 !important; box-shadow: none !important;
      font-size: 0.93rem; font-weight: 600; color: var(--text);
      width: 100%; font-family: inherit;
      -webkit-appearance: none; appearance: none;
    }
    .cr-nc-cell-input::placeholder { color: var(--text-muted); font-weight: 500; }
    .cr-nc-cell-input:focus { box-shadow: none !important; border: none !important; outline: none !important; }

    /* Seta customizada no select */
    select.cr-nc-cell-input {
      cursor: pointer;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E") !important;
      background-repeat: no-repeat !important;
      background-position: right 0 center !important;
      padding-right: 16px !important;
    }

    .cr-nc-valor { font-size: 1.2rem !important; font-weight: 800 !important; letter-spacing: -.02em; }

    /* Divisor "ou" entre campos de cliente */
    .cr-nc-or-divider {
      display: flex; align-items: center; gap: 10px;
      padding: 2px 16px; color: var(--text-muted); font-size: .7rem; font-weight: 700;
      text-transform: uppercase; letter-spacing: .08em;
    }
    .cr-nc-or-divider::before, .cr-nc-or-divider::after {
      content: ''; flex: 1; height: 1px; background: var(--border);
    }
    /* Célula final no grupo (sem border-bottom) */
    .cr-nc-cell--last { border-bottom: none !important; }

    /* Textarea observação */
    .cr-nc-obs {
      width: 100%; resize: none; font-size: 0.9rem; font-weight: 500;
      color: var(--text); line-height: 1.5;
      background: var(--surface-2); border: 1px solid var(--border);
      border-radius: 14px; padding: 12px 14px; font-family: inherit;
      box-sizing: border-box;
    }
    .cr-nc-obs::placeholder { color: var(--text-muted); }
    .cr-nc-obs:focus { outline: none; border-color: var(--primary); background: var(--surface); }

    /* Recorrência — row único */
    .cr-nc-rec-single {
      display: flex; align-items: center; gap: 14px;
      padding: 14px 16px; width: 100%;
      border: 1px solid var(--border); border-radius: 16px;
      background: var(--surface); cursor: pointer; text-align: left;
      transition: background .12s;
    }
    .cr-nc-rec-single:hover { background: var(--surface-2); }
    .cr-nc-rec-texts { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .cr-nc-rec-label { font-size: .92rem; font-weight: 800; color: var(--text); }
    .cr-nc-rec-summary-txt { font-size: .78rem; color: var(--text-muted); font-weight: 600; }
    .cr-nc-rec-chev { color: var(--text-muted); font-size: .78rem; flex-shrink: 0; }

    .cr-nc-rec-icon {
      width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center; font-size: 0.95rem;
    }
    .cr-nc-rec-icon--gray  { background: var(--surface-2); color: var(--text-muted); }
    .cr-nc-rec-icon--blue  { background: rgba(37,99,235,.1); color: #2563eb; }
    .cr-nc-rec-icon--green { background: rgba(22,163,74,.1); color: #16a34a; }

    /* Modal de seleção de recorrência (shared — injected here as fallback) */
    .cp-rec-sel-overlay { z-index: 10000 !important; }
    .cp-rec-sel-card {
      background: var(--surface); border-radius: 24px;
      width: min(94vw, 420px); box-shadow: 0 24px 60px rgba(0,0,0,.28); overflow: hidden;
    }
    .cp-rec-sel-header {
      padding: 16px 20px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between;
    }
    .cp-rec-sel-header strong { font-size: 1rem; font-weight: 800; }
    .cp-rec-sel-body { padding: 8px 0 10px; }
    .cp-rec-sel-opt {
      display: flex; align-items: center; gap: 14px; padding: 14px 20px;
      width: 100%; border: none; background: none; cursor: pointer;
      text-align: left; transition: background .1s;
    }
    .cp-rec-sel-opt:hover { background: var(--surface-2); }
    .cp-rec-sel-opt--active { background: var(--primary-soft, rgba(37,99,235,.06)); }
    .cp-rec-sel-info { flex: 1; min-width: 0; }
    .cp-rec-sel-info strong { display: block; font-size: .93rem; font-weight: 700; color: var(--text); }
    .cp-rec-sel-info small  { display: block; font-size: .78rem; color: var(--text-muted); margin-top: 2px; }
    .cp-rec-radio {
      width: 22px; height: 22px; border-radius: 50%;
      border: 2px solid var(--border); flex-shrink: 0; position: relative;
    }
    .cp-rec-radio--sel { border-color: #16a34a; background: #16a34a; }
    .cp-rec-radio--sel::after {
      content: ''; position: absolute; inset: 4px; background: #fff; border-radius: 50%;
    }

    /* Modal de configuração de parcelamento (shared — injected here as fallback) */
    .cp-rec-cfg-overlay { z-index: 10000 !important; }
    .cp-rec-cfg-card {
      background: var(--surface); border-radius: 24px;
      width: min(94vw, 460px); box-shadow: 0 24px 60px rgba(0,0,0,.28); overflow: hidden;
    }
    .cp-rec-cfg-header {
      padding: 14px 20px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .cp-rec-cfg-header strong { font-size: .98rem; font-weight: 800; flex: 1; text-align: center; }
    .cp-rec-cfg-concluir {
      background: #16a34a; color: #fff; border: none; border-radius: 20px;
      padding: 8px 18px; font-size: .88rem; font-weight: 700;
      cursor: pointer; transition: background .12s; white-space: nowrap;
    }
    .cp-rec-cfg-concluir:hover { background: #15803d; }
    .cp-rec-cfg-body { padding: 6px 0 10px; }
    .cp-rec-cfg-row {
      display: flex; align-items: center; gap: 14px;
      padding: 14px 20px; border-bottom: 1px solid var(--border);
    }
    .cp-rec-cfg-row:last-of-type { border-bottom: none; }
    .cp-rec-cfg-icon { color: var(--text-muted); font-size: .9rem; width: 20px; text-align: center; flex-shrink: 0; }
    .cp-rec-cfg-lbl { flex: 1; font-size: .9rem; font-weight: 600; color: var(--text); }
    .cp-rec-cfg-spin {
      display: flex; align-items: center;
      border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
    }
    .cp-rec-cfg-dn, .cp-rec-cfg-up {
      border: none; background: var(--surface-2); color: var(--text-muted);
      padding: 8px 12px; cursor: pointer; font-size: .75rem;
      transition: background .1s, color .1s;
    }
    .cp-rec-cfg-dn:hover, .cp-rec-cfg-up:hover { background: var(--primary-soft); color: var(--primary); }
    .cp-rec-cfg-val {
      font-size: 1.1rem; font-weight: 900; font-variant-numeric: tabular-nums;
      color: var(--text); padding: 0 16px; min-width: 44px; text-align: center;
    }
    .cp-rec-cfg-sel {
      border: 1px solid var(--border); border-radius: 10px; padding: 8px 12px;
      font-size: .88rem; background: var(--surface); color: var(--text); cursor: pointer;
    }
    .cp-rec-cfg-tipo { padding: 14px 20px; border-bottom: 1px solid var(--border); }
    .cp-rec-cfg-tipo-lbl {
      font-size: .74rem; font-weight: 800; color: var(--text-muted);
      text-transform: uppercase; letter-spacing: .04em; margin-bottom: 10px;
    }
    .cp-rec-cfg-tipo-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .cp-rec-cfg-tipo-btn {
      display: flex; align-items: center; gap: 6px; padding: 8px 14px;
      border: 1.5px solid var(--border); border-radius: 10px;
      background: var(--surface); color: var(--text-muted);
      font-size: .83rem; font-weight: 700; cursor: pointer;
      transition: border-color .12s, background .12s, color .12s;
    }
    .cp-rec-cfg-tipo-btn:hover { border-color: var(--primary); color: var(--primary); }
    .cp-rec-cfg-tipo-btn--active { border-color: var(--primary); background: var(--primary-soft); color: var(--primary-hover); }
    .cp-rec-cfg-preview {
      display: flex; align-items: flex-start; gap: 8px;
      margin: 12px 20px;
      background: var(--info-soft, rgba(8,145,178,.07));
      border: 1px solid rgba(8,145,178,.18);
      border-radius: 10px; padding: 10px 12px;
      font-size: .84rem; font-weight: 700; color: #0e7490;
    }
    .cp-rec-cfg-preview i { margin-top: 2px; flex-shrink: 0; }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) .cp-rec-cfg-preview { background: rgba(8,145,178,.12); color: #67e8f9; border-color: rgba(8,145,178,.25); }
    }
    :root[data-theme="dark"] .cp-rec-cfg-preview { background: rgba(8,145,178,.12); color: #67e8f9; border-color: rgba(8,145,178,.25); }

    @media (max-width: 640px) {
      .cr-nc-body { grid-template-columns: 1fr !important; }
      .cr-nc-col:first-child { border-right: none; border-bottom: 1px solid var(--border); }
      .cr-nc-col .cr-nc-section:last-child { border-bottom: 1px solid var(--border); }
      .cr-nc-col:last-child .cr-nc-section:last-child { border-bottom: none; }
      .cr-nc-section { padding: 14px 16px; }
      .cr-nc-cells-2col { grid-template-columns: 1fr; }
      .cr-nc-cells-2col .cr-nc-cell:first-child { border-right: none; border-bottom: 1px solid var(--border); }
      .cr-nc-cells-3col { grid-template-columns: 1fr; }
      .cr-nc-cells-3col .cr-nc-cell:not(:last-child) { border-right: none; border-bottom: 1px solid var(--border); }
    }

    #crLoteModal {
      box-sizing: border-box; width: min(36rem, calc(100% - 24px)); min-width: 0;
      max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px);
      margin: auto; padding: 0; overflow: hidden; color: var(--text);
      background: var(--surface); border: 1px solid var(--border); border-radius: 20px;
      box-shadow: 0 24px 60px rgba(15, 23, 42, .22);
    }
    #crLoteModal[open] { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; }
    #crLoteModal::backdrop { background: rgba(15, 23, 42, .5); }
    .cr-lote-cabecalho, .cr-lote-rodape { display: flex; align-items: center; gap: 12px; padding: 14px 20px; }
    .cr-lote-cabecalho { justify-content: space-between; border-bottom: 1px solid var(--border); }
    .cr-lote-cabecalho h2 { margin: 0; font-size: 1.18rem; line-height: 1.3; }
    .cr-lote-cabecalho .icon-button { flex-shrink: 0; font-size: 1.4rem; }
    .cr-lote-corpo { padding: 18px 20px; overflow-y: auto; overscroll-behavior: contain; display: grid; align-content: start; gap: 18px; }
    .cr-lote-total { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px 12px;
      padding: 12px 14px; border-radius: 12px; background: var(--primary-soft); }
    .cr-lote-total span, .cr-lote-campos label, #crLoteContagem { font-size: .88rem; font-weight: 650; }
    .cr-lote-total strong { font-size: 1.35rem; font-variant-numeric: tabular-nums; }
    .cr-lote-campos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .cr-lote-campos label { display: grid; gap: 5px; min-width: 0; }
    .cr-lote-campos :is(input, select) { box-sizing: border-box; display: block; width: 100%; min-width: 0; min-height: 44px;
      padding: 8px 10px; border: 1px solid var(--border); border-radius: 10px; background-color: var(--surface);
      color: var(--text); font: inherit; font-weight: 500; }
    #crLoteContagem { margin: 0 0 4px; }
    .cr-lote-contas { list-style: none; margin: 0; padding: 0; }
    .cr-lote-contas li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px;
      padding: 9px 0; border-bottom: 1px solid var(--border); font-size: .9rem; }
    .cr-lote-contas li:last-child { border-bottom: 0; }
    .cr-lote-contas strong, .cr-lote-contas small { display: block; overflow-wrap: anywhere; }
    .cr-lote-contas small { margin-top: 2px; color: var(--text-muted); }
    .cr-lote-contas li > span { font-weight: 650; font-variant-numeric: tabular-nums; }
    .cr-lote-rodape { border-top: 1px solid var(--border); justify-content: flex-end; flex-wrap: wrap; }
    @media (max-width: 460px) {
      .cr-lote-campos { grid-template-columns: minmax(0, 1fr); }
      .cr-lote-cabecalho, .cr-lote-rodape, .cr-lote-corpo { padding: 12px 14px; }
      .cr-lote-rodape .btn { min-width: 0; }
    }

    #crBaixaModal .cr-bx-card {
      width: min(96vw, 520px) !important; height: auto; max-height: calc(100dvh - 24px);
    }
    #crBaixaModal .cr-detail-header {
      padding: 20px 24px 16px; border-bottom: 1px solid var(--border);
    }
    #crBaixaModal .cr-detail-header h3 { margin: 0 0 4px; }
    #crBaixaModal .cr-detail-header p { margin: 0; }
    #crBaixaModal .cr-bx-body { flex: 0 1 auto; padding: 20px 24px 24px; gap: 18px; }
    #crBaixaModal .cr-bx-section { padding: 0; }
    #crBaixaModal .cr-bx-section-title { margin: 0 0 10px; }
    #crBaixaModal .cr-bx-card-group { border: 0; border-radius: 0; overflow: visible; }
    #crBaixaModal .cr-bx-cells-2col {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 14px; border: 0; margin-bottom: 14px;
    }
    #crBaixaModal .cr-bx-cell, #crBaixaModal .cr-bx-cells-2col .cr-bx-cell:first-child {
      display: block; min-width: 0; padding: 0; border: 0; background: transparent;
    }
    #crBaixaModal .cr-bx-cell-ico { display: none; }
    #crBaixaModal .cr-bx-lbl {
      margin-bottom: 6px; font-size: .8rem; font-weight: 650;
      text-transform: none; letter-spacing: 0; color: var(--text);
    }
    #crBaixaModal .cr-bx-cell-input {
      box-sizing: border-box; display: block; width: 100%; min-width: 0; min-height: 46px;
      border: 1px solid var(--border) !important; border-radius: 10px;
      padding: 8px 12px !important; background-color: var(--surface) !important;
      color: var(--text); font: inherit; font-weight: 600;
    }
    #crBaixaModal .cr-bx-valor { font-size: 1rem !important; }
    #crBaixaModal .cr-baixa-data-botao {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      width: 100%; min-height: 46px; padding: 8px 12px; border: 1px solid var(--border);
      border-radius: 10px; background: var(--surface); color: var(--text); font: inherit; font-weight: 600; cursor: pointer;
    }
    #crBaixaModal .cr-baixa-data-botao i { color: var(--primary); }
    #crBaixaModal .cr-baixa-data-botao:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
    #crBaixaModal .cr-baixa-calendario { position: fixed; inset: auto; box-sizing: border-box; margin: 0; padding: 12px; border: 1px solid var(--border);
      border-radius: 12px; background: var(--surface); box-shadow: 0 8px 24px rgba(15,23,42,.12); }
    #crBaixaModal .cr-baixa-calendario:not(:popover-open) { display: none; }
    #crBaixaModal .cr-cal-header { display: flex; align-items: center; justify-content: space-between; text-transform: capitalize; }
    #crBaixaModal .cr-cal-header button, #crBaixaModal .cr-cal-grade button, #crBaixaModal .cr-cal-hoje {
      border: 0; background: transparent; color: var(--text); cursor: pointer; border-radius: 8px; font: inherit;
    }
    #crBaixaModal .cr-cal-header button { width: 40px; height: 40px; color: var(--primary); font-size: 1.4rem; }
    #crBaixaModal .cr-cal-grade { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); text-align: center; gap: 3px; }
    #crBaixaModal .cr-cal-grade span { padding: 8px 0; color: var(--text-muted); font-size: .8rem; }
    #crBaixaModal .cr-cal-grade button { min-height: 38px; }
    #crBaixaModal .cr-cal-grade button:hover { background: var(--primary-soft); }
    #crBaixaModal .cr-cal-grade button[aria-pressed="true"] { background: var(--primary); color: white; font-weight: 700; }
    #crBaixaModal .cr-cal-hoje { display: block; margin: 8px 0 0 auto; padding: 8px; color: var(--primary); font-weight: 700; }
    #crBaixaModal .premium-select { width: 100%; }
    #crBaixaModal .premium-select__trigger {
      min-height: 46px; border-color: var(--border); border-radius: 10px;
      padding: 8px 12px; text-align: left; font-weight: 600; color: var(--text);
    }
    #crBaixaModal .premium-select__trigger::before { display: none; }
    #crBaixaModal .premium-select__trigger::after { content: '⌄'; color: var(--primary); font-size: 1.2rem; }
    #crBaixaModal .premium-select__trigger:focus-visible,
    #crBaixaModal .cr-bx-cell-input:focus-visible { outline: 2px solid var(--primary) !important; outline-offset: 2px; }
    #crBaixaModal .premium-select__menu {
      position: fixed; inset: auto; margin: 0; max-height: min(240px, 60vh); box-sizing: border-box;
    }
    #crBaixaModal .premium-select__option { text-align: left; }
    #crBaixaModal .cr-bx-obs { min-height: 76px; resize: vertical; }
    #crBaixaModal .cr-detail-footer {
      display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end;
      padding: 14px 24px; border-top: 1px solid var(--border);
    }
    @media (max-width: 480px) {
      #crBaixaModal .cr-bx-cells-2col { grid-template-columns: minmax(0, 1fr); }
      #crBaixaModal .cr-detail-header, #crBaixaModal .cr-detail-footer { padding: 14px 18px; }
      #crBaixaModal .cr-bx-body { padding: 16px 18px 20px; }
    }

    /* ── Baixa modal (cr-bx-*) ── */
    .cr-bx-card { width: min(96vw, 480px) !important; }
    .cr-bx-body { overflow-y: auto; }
    .cr-bx-section { padding: 16px 20px; }
    .cr-bx-section-title { font-size: 0.7rem; font-weight: 900; color: var(--text-muted); text-transform: uppercase; letter-spacing: .08em; margin: 0 0 8px; }
    .cr-bx-card-group { border: 1px solid var(--border); border-radius: 18px; overflow: hidden; background: var(--surface); }
    .cr-bx-cell { display: flex; align-items: center; gap: 14px; padding: 13px 16px; border-bottom: 1px solid var(--border); background: var(--surface); transition: background .1s; }
    .cr-bx-cell:last-child { border-bottom: none; }
    .cr-bx-cell:focus-within { background: var(--surface-2, rgba(0,0,0,.025)); }
    .cr-bx-cells-2col { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--border); }
    .cr-bx-cells-2col:last-child { border-bottom: none; }
    .cr-bx-cells-2col .cr-bx-cell { border-bottom: none; }
    .cr-bx-cells-2col .cr-bx-cell:first-child { border-right: 1px solid var(--border); }
    .cr-bx-cell-ico { width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 0.88rem; background: var(--surface-2); color: var(--text-muted); }
    .cr-bx-cell-ico--green { background: rgba(22,163,74,.1); color: #16a34a; }
    .cr-bx-cell-ico--blue { background: rgba(37,99,235,.1); color: #2563eb; }
    .cr-bx-cell-content { flex: 1; min-width: 0; }
    .cr-bx-lbl { display: block; font-size: 0.67rem; font-weight: 900; color: var(--text-muted); text-transform: uppercase; letter-spacing: .06em; margin-bottom: 2px; }
    .cr-bx-req { color: #dc2626; }
    .cr-bx-cell-input { border: none !important; outline: none !important; background: transparent !important; padding: 0 !important; font-size: 0.93rem; font-weight: 600; color: var(--text); width: 100%; font-family: inherit; -webkit-appearance: none; appearance: none; }
    select.cr-bx-cell-input { cursor: pointer; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%23888' d='M6 8L1 3h10z'/%3E%3C/svg%3E"); background-repeat: no-repeat !important; background-position: right 0 center !important; padding-right: 16px !important; }
    .cr-bx-valor { font-size: 1.2rem !important; font-weight: 800 !important; }
    .cr-bx-obs { width: 100%; resize: none; font-size: 0.9rem; background: var(--surface-2); border: 1px solid var(--border); border-radius: 14px; padding: 12px 14px; font-family: inherit; color: var(--text); box-sizing: border-box; }
    /* ── Autocomplete cliente (modal conta manual) ── */
    .cr-nc-combo-drop { display: none; position: fixed; z-index: 10001; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,.12); max-height: 220px; overflow-y: auto; }
    .cr-nc-combo-opt { padding: 10px 16px; cursor: pointer; font-size: .88rem; font-weight: 600; color: var(--text); border-bottom: 1px solid var(--border); transition: background .1s; }
    .cr-nc-combo-opt:last-child { border-bottom: none; }
    .cr-nc-combo-opt:hover, .cr-nc-combo-opt--sel { background: var(--surface-2); }
    .cr-nc-combo-opt--sel { color: var(--primary, #2563eb); }
    .cr-nc-combo-opt--novo { color: var(--primary, #2563eb); font-weight: 700; border-bottom: 1px solid var(--border); }
    .cr-nc-combo-trigger { display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; font-size: 15px; font-weight: 500; color: var(--text); background: transparent; user-select: none; width: 100%; padding: 0; border: none; outline: none; }
    .cr-nc-combo-trigger .cr-nc-combo-chev { font-size: 11px; color: var(--text-muted, #6b7280); flex-shrink: 0; transition: transform 0.15s; }
    .cr-nc-combo-trigger.open .cr-nc-combo-chev { transform: rotate(180deg); }
    .cr-nc-cal { display: none; position: fixed; z-index: 10002; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 8px 28px rgba(0,0,0,.14); padding: 14px 12px 12px; width: 272px; }
    .cr-nc-cal-hdr { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .cr-nc-cal-hdr-lbl { font-size: .86rem; font-weight: 700; color: var(--text); text-transform: capitalize; }
    .cr-nc-cal-nav { background: none; border: none; cursor: pointer; color: var(--text-muted, #6b7280); font-size: 1rem; padding: 3px 8px; border-radius: 6px; line-height: 1; }
    .cr-nc-cal-nav:hover { background: var(--surface-2); }
    .cr-nc-cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
    .cr-nc-cal-wday { font-size: .7rem; font-weight: 700; color: var(--text-muted, #9ca3af); text-align: center; padding: 4px 0 6px; }
    .cr-nc-cal-day { font-size: .83rem; font-weight: 500; color: var(--text); text-align: center; padding: 6px 2px; border-radius: 7px; cursor: pointer; transition: background .1s; }
    .cr-nc-cal-day:hover { background: var(--surface-2); }
    .cr-nc-cal-other { color: var(--text-muted, #9ca3af) !important; }
    .cr-nc-cal-today { font-weight: 700; color: var(--primary, #2563eb); }
    .cr-nc-cal-sel { background: var(--primary, #2563eb) !important; color: #fff !important; font-weight: 700; border-radius: 7px; }
    .cr-nc-cal-foot { display: flex; justify-content: space-between; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }
    .cr-nc-cal-foot-btn { background: none; border: none; cursor: pointer; font-size: .82rem; font-weight: 600; color: var(--primary, #2563eb); padding: 4px 8px; border-radius: 6px; }
    .cr-nc-cal-foot-btn:hover { background: var(--surface-2); }
    @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .cr-nc-cal { box-shadow: 0 8px 36px rgba(0,0,0,.5); } }
    :root[data-theme="dark"] .cr-nc-cal { box-shadow: 0 8px 36px rgba(0,0,0,.5); }
    @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .cr-nc-combo-drop { box-shadow: 0 8px 32px rgba(0,0,0,.45); } }
    :root[data-theme="dark"] .cr-nc-combo-drop { box-shadow: 0 8px 32px rgba(0,0,0,.45); }
  `;
  document.head.appendChild(s);
}

// ── Cadastro rápido de cliente (mesmo padrão visual/fluxo do PDV) ───────────
// onCriado(cliente) é chamado com { id, nome } após o cadastro ser salvo.
function abrirNovoClienteRapidoModal(onCriado) {
  _injectCrNcStyles();

  let modal = document.getElementById('crNovoClienteRapidoModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'crNovoClienteRapidoModal';
    modal.className = 'modal-overlay hidden';
    modal.style.zIndex = '10050'; // acima de .cr-detail-overlay (9999) e dos dropdowns do form (10001/10002)
    modal.innerHTML = `
      <div class="modal-card" style="width:min(96vw,480px)">
        <div class="modal-card__header">
          <div><h3>Novo Cliente</h3><p style="margin:0;font-size:13px;color:var(--text-muted)">Cadastro rápido</p></div>
          <button type="button" class="icon-button" id="crNCRFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div style="padding:16px 0">
          <div class="cr-nc-section">
            <p class="cr-nc-section-title">Novo Cliente</p>
            <div class="cr-nc-card-group">
              <div class="cr-nc-cell">
                <span class="cr-nc-cell-ico cr-nc-cell-ico--green"><i class="fa-solid fa-user"></i></span>
                <div class="cr-nc-cell-content">
                  <label class="cr-nc-lbl" for="crNCRNome">Nome <span class="cr-nc-req">*</span></label>
                  <input type="text" id="crNCRNome" class="cr-nc-cell-input" placeholder="Nome completo" autocomplete="off">
                </div>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr">
                <div class="cr-nc-cell" style="border-bottom:none;border-right:1px solid var(--border)">
                  <span class="cr-nc-cell-ico"><i class="fa-solid fa-phone"></i></span>
                  <div class="cr-nc-cell-content">
                    <label class="cr-nc-lbl" for="crNCRTelefone">Telefone</label>
                    <input type="text" id="crNCRTelefone" class="cr-nc-cell-input" placeholder="(00) 00000-0000">
                  </div>
                </div>
                <div class="cr-nc-cell" style="border-bottom:none">
                  <span class="cr-nc-cell-ico"><i class="fa-solid fa-id-card"></i></span>
                  <div class="cr-nc-cell-content">
                    <label class="cr-nc-lbl" for="crNCRCpf">CPF</label>
                    <input type="text" id="crNCRCpf" class="cr-nc-cell-input" placeholder="000.000.000-00">
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div id="crNCRFeedback" style="padding:0 20px 4px"></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;padding:8px 20px 4px">
            <button type="button" class="btn btn-light" id="crNCRCancelarBtn">Cancelar</button>
            <button type="button" class="btn btn-primary" id="crNCRSalvarBtn"><i class="fa-solid fa-floppy-disk"></i> Salvar e selecionar</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const fechar = () => modal.classList.add('hidden');
    document.getElementById('crNCRFechar')?.addEventListener('click', fechar);
    document.getElementById('crNCRCancelarBtn')?.addEventListener('click', fechar);
    modal.addEventListener('click', (e) => { if (e.target === modal) fechar(); });

    document.getElementById('crNCRSalvarBtn')?.addEventListener('click', async () => {
      const nomeEl = document.getElementById('crNCRNome');
      const telEl  = document.getElementById('crNCRTelefone');
      const cpfEl  = document.getElementById('crNCRCpf');
      const fb     = document.getElementById('crNCRFeedback');
      const btn    = document.getElementById('crNCRSalvarBtn');

      const nome = nomeEl?.value?.trim() || '';
      if (!nome) {
        if (fb) fb.innerHTML = '<p style="color:var(--danger,#ef4444);font-size:12px;margin:0">Informe o nome do cliente.</p>';
        nomeEl?.focus();
        return;
      }

      if (fb) fb.innerHTML = '';
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...';
      try {
        const resp = await api.createCliente({
          nome,
          telefone: telEl?.value?.trim() || '',
          cpf: cpfEl?.value?.trim() || ''
        });
        const cliente = { id: resp?.id ?? resp?.dados?.id, nome };
        modal._onCriado?.(cliente);
        fechar();
        showToast(`Cliente "${nome}" cadastrado e selecionado.`, 'success');
      } catch (error) {
        if (fb) fb.innerHTML = `<p style="color:var(--danger,#ef4444);font-size:12px;margin:0">${escapeHtml(buildFriendlyError(error))}</p>`;
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar e selecionar';
      }
    });
  }

  // Reanexa ao final do body: o modal de Conta Manual é destruído e recriado a
  // cada abertura (vai parar depois deste no DOM), e dois .modal-overlay têm o
  // mesmo z-index — sem isso, este modal passa a renderizar por baixo do outro.
  document.body.appendChild(modal);

  // Reseta os campos a cada abertura e registra quem deve ser avisado do cadastro
  document.getElementById('crNCRNome').value = '';
  document.getElementById('crNCRTelefone').value = '';
  document.getElementById('crNCRCpf').value = '';
  document.getElementById('crNCRFeedback').innerHTML = '';
  modal._onCriado = onCriado;
  modal.classList.remove('hidden');
  setTimeout(() => document.getElementById('crNCRNome')?.focus(), 50);
}

function abrirModalContaManual() {
  _injectCrNcStyles();

  const modalExistente = document.getElementById('crContaManualModal');
  if (modalExistente) modalExistente.remove();

  const hoje = todayFortaleza ? todayFortaleza() : new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
  const [_hy, _hm, _hd] = hoje.split('-');
  const hojeDisplay = `${_hd}/${_hm}/${_hy}`;

  const modal = document.createElement('div');
  modal.id = 'crContaManualModal';
  modal.className = 'modal-overlay cr-detail-overlay';

  modal.innerHTML = `
    <div class="modal-card cr-detail-card cr-nc-card">
      <div class="cr-detail-header">
        <div>
          <span class="cr-detail-eyebrow">Conta manual</span>
          <h3>Nova promissória / conta a receber</h3>
          <p>Sem gerar venda ou movimentar estoque.</p>
        </div>
        <button class="icon-button" type="button" id="fecharContaManual" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
      </div>

      <div class="cr-detail-body cr-nc-body">

        <!-- Coluna esquerda: Detalhes + Cliente -->
        <div class="cr-nc-col">

          <!-- Seção: Detalhes -->
          <div class="cr-nc-section">
            <p class="cr-nc-section-title">Detalhes</p>
            <div class="cr-nc-card-group">
              <div class="cr-nc-cell">
                <span class="cr-nc-cell-ico"><i class="fa-solid fa-file-lines"></i></span>
                <div class="cr-nc-cell-content">
                  <label class="cr-nc-lbl" for="crManualDescricao">Descrição <span class="cr-nc-req">*</span></label>
                  <input type="text" id="crManualDescricao" class="cr-nc-cell-input" placeholder="Ex: Promissória, dívida antiga..." autocomplete="off" />
                </div>
              </div>
              <div class="cr-nc-cells-2col cr-nc-cells-2col--last">
                <div class="cr-nc-cell">
                  <span class="cr-nc-cell-ico cr-nc-cell-ico--green"><i class="fa-solid fa-brazilian-real-sign"></i></span>
                  <div class="cr-nc-cell-content">
                    <label class="cr-nc-lbl" for="crManualValor">Valor <span class="cr-nc-req">*</span></label>
                    <input type="number" step="0.01" id="crManualValor" class="cr-nc-cell-input cr-nc-valor" inputmode="decimal" placeholder="0,00" />
                  </div>
                </div>
                <div class="cr-nc-cell">
                  <span class="cr-nc-cell-ico cr-nc-cell-ico--blue"><i class="fa-solid fa-calendar-days"></i></span>
                  <div class="cr-nc-cell-content">
                    <label class="cr-nc-lbl">1º Vencimento <span class="cr-nc-req">*</span></label>
                    <div id="crManualVencTrigger" class="cr-nc-combo-trigger" tabindex="0" role="button">
                      <span id="crManualVencLabel">${hojeDisplay}</span>
                      <i class="fa-solid fa-calendar-days cr-nc-combo-chev" style="font-size:13px;color:var(--primary,#2563eb)"></i>
                    </div>
                    <input type="hidden" id="crManualVencimento" value="${hoje}">
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Seção: Cliente ── mesmo padrão visual do painel de Cliente no PDV -->
          <div class="cr-nc-section">
            <p class="cr-nc-section-title">Cliente</p>
            <div class="form-field" style="margin-bottom:0">
              <label>Buscar cadastrado</label>
              <div style="display:flex;gap:6px;align-items:flex-start">
                <div style="position:relative;flex:1">
                  <input type="text" id="crManualClienteSearch" class="pdv-v2__search-input" autocomplete="off"
                    placeholder="Buscar pelo nome, telefone ou CPF...">
                  <input type="hidden" id="crManualCliente" value="">
                </div>
                <button type="button" class="btn btn-light btn-sm" id="crManualClienteNovoBtn" style="white-space:nowrap;height:40px" title="Cadastrar novo cliente">
                  <i class="fa-solid fa-user-plus"></i> Novo
                </button>
              </div>
              <small class="pdv-helper" id="crManualClienteInfo">Nenhum cliente selecionado.</small>
            </div>
            <div class="cr-nc-or-divider"><span>ou</span></div>
            <div class="cr-nc-card-group">
              <div class="cr-nc-cell cr-nc-cell--last">
                <span class="cr-nc-cell-ico"><i class="fa-solid fa-pen-to-square"></i></span>
                <div class="cr-nc-cell-content">
                  <label class="cr-nc-lbl" for="crManualNome">Nome avulso</label>
                  <input type="text" id="crManualNome" class="cr-nc-cell-input" placeholder="Cliente sem cadastro..." autocomplete="off" />
                </div>
              </div>
            </div>
          </div>

        </div>

        <!-- Coluna direita: Forma de pagamento + Recorrência + Observação -->
        <div class="cr-nc-col">

          <!-- Forma de pagamento -->
          <div class="cr-nc-section">
            <p class="cr-nc-section-title">Forma de pagamento</p>
            <div class="cr-nc-card-group">
              <div class="cr-nc-cell cr-nc-cell--last">
                <span class="cr-nc-cell-ico"><i class="fa-solid fa-credit-card"></i></span>
                <div class="cr-nc-cell-content">
                  <label class="cr-nc-lbl">Forma</label>
                  <div id="crManualFormaTrigger" class="cr-nc-combo-trigger" tabindex="0" role="button" aria-haspopup="listbox">
                    <span id="crManualFormaLabel">Promissória</span>
                    <i class="fa-solid fa-chevron-down cr-nc-combo-chev"></i>
                  </div>
                  <input type="hidden" id="crManualForma" value="promissoria">
                </div>
              </div>
            </div>
          </div>

          <!-- Recorrência -->
          <div class="cr-nc-section cr-nc-section--rec">
            <p class="cr-nc-section-title">Recorrência</p>
            <button type="button" class="cr-nc-rec-single" id="crNcRecRow">
              <span class="cr-nc-rec-icon cr-nc-rec-icon--gray" id="crNcRecIcon"><i class="fa-solid fa-ban"></i></span>
              <span class="cr-nc-rec-texts">
                <span class="cr-nc-rec-label" id="crNcRecLabel">Não recorrente</span>
                <span class="cr-nc-rec-summary-txt" id="crNcRecSummary"></span>
              </span>
              <i class="fa-solid fa-chevron-right cr-nc-rec-chev"></i>
            </button>
          </div>

          <!-- Observação -->
          <div class="cr-nc-section">
            <p class="cr-nc-section-title">Observação</p>
            <textarea id="crManualObservacao" class="cr-nc-obs" rows="3" placeholder="Observações da promissória..."></textarea>
          </div>

        </div>

      </div>

      <div class="cr-detail-footer">
        <button class="btn btn-primary" type="button" id="salvarContaManual">
          <i class="fa-solid fa-floppy-disk"></i> Salvar conta
        </button>
        <button class="btn btn-light" type="button" id="cancelarContaManual">Cancelar</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  // ── Combobox cliente ─────────────────────────────────────────────────────
  {
    const srch = document.getElementById('crManualClienteSearch');
    const hid  = document.getElementById('crManualCliente');
    const info = document.getElementById('crManualClienteInfo');
    const drop = document.createElement('div');
    drop.className = 'cr-nc-combo-drop';

    const _renderOpts = () => `
      <div class="cr-nc-combo-opt cr-nc-combo-opt--sel" data-val="" data-lbl="">Avulso / sem cliente</div>
      ${state.clientes.map(c => `<div class="cr-nc-combo-opt" data-val="${c.id}" data-lbl="${escapeHtml(c.nome)}">${escapeHtml(c.nome)}</div>`).join('')}`;

    drop.innerHTML = _renderOpts();
    document.body.appendChild(drop);

    const _pos = () => {
      const r = srch.getBoundingClientRect();
      drop.style.left  = r.left + 'px';
      drop.style.top   = (r.bottom + 4) + 'px';
      drop.style.width = r.width + 'px';
    };
    const _atualizarInfo = () => {
      if (!info) return;
      info.textContent = hid.value ? `Cliente selecionado: ${srch.value}` : 'Nenhum cliente selecionado.';
    };

    srch.addEventListener('focus', () => { _pos(); drop.style.display = 'block'; });
    srch.addEventListener('input', () => {
      hid.value = ''; // digitar invalida a seleção anterior até escolher de novo na lista
      _atualizarInfo();
      const q = srch.value.toLowerCase();
      drop.querySelectorAll('.cr-nc-combo-opt[data-val]').forEach(o => {
        o.style.display = !q || o.dataset.lbl.toLowerCase().includes(q) ? '' : 'none';
      });
      _pos(); drop.style.display = 'block';
    });
    drop.addEventListener('mousedown', e => {
      const opt = e.target.closest('.cr-nc-combo-opt[data-val]');
      if (!opt) return;
      e.preventDefault();
      hid.value  = opt.dataset.val;
      srch.value = opt.dataset.val ? opt.dataset.lbl : '';
      drop.querySelectorAll('.cr-nc-combo-opt[data-val]').forEach(o => { o.style.display = ''; o.classList.remove('cr-nc-combo-opt--sel'); });
      opt.classList.add('cr-nc-combo-opt--sel');
      drop.style.display = 'none';
      _atualizarInfo();
    });
    srch.addEventListener('blur', () => setTimeout(() => { drop.style.display = 'none'; }, 150));

    const _crCliObs = new MutationObserver(() => {
      if (!document.getElementById('crContaManualModal')) { drop.remove(); _crCliObs.disconnect(); }
    });
    _crCliObs.observe(document.body, { childList: true });

    // ── Botão "Novo" — cadastro rápido de cliente, mesmo padrão do PDV ───────
    document.getElementById('crManualClienteNovoBtn')?.addEventListener('click', () => {
      abrirNovoClienteRapidoModal((cliente) => {
        state.clientes.push(cliente);
        hid.value  = cliente.id;
        srch.value = cliente.nome;
        _atualizarInfo();
      });
    });
  }

  // ── Combobox forma de recebimento ─────────────────────────────────────────
  {
    const FORMAS = [
      { val: 'promissoria',   lbl: 'Promissória' },
      { val: 'dinheiro',      lbl: 'Dinheiro' },
      { val: 'pix',           lbl: 'PIX' },
      { val: 'cheque',        lbl: 'Cheque' },
      { val: 'cartao_credito',lbl: 'Cartão de Crédito' },
      { val: 'cartao_debito', lbl: 'Cartão de Débito' },
      { val: 'transferencia', lbl: 'Transferência' },
      { val: 'boleto',        lbl: 'Boleto' },
    ];
    const trigger = document.getElementById('crManualFormaTrigger');
    const lblEl   = document.getElementById('crManualFormaLabel');
    const hid     = document.getElementById('crManualForma');
    const drop    = document.createElement('div');
    drop.className = 'cr-nc-combo-drop';
    drop.innerHTML = FORMAS.map(f =>
      `<div class="cr-nc-combo-opt${f.val === 'promissoria' ? ' cr-nc-combo-opt--sel' : ''}" data-val="${f.val}">${f.lbl}</div>`
    ).join('');
    document.body.appendChild(drop);

    const _posForma = () => {
      const r = trigger.getBoundingClientRect();
      drop.style.left  = r.left + 'px';
      drop.style.top   = (r.bottom + 4) + 'px';
      drop.style.width = r.width + 'px';
    };
    const _openForma  = () => { _posForma(); drop.style.display = 'block'; trigger.classList.add('open'); };
    const _closeForma = () => { drop.style.display = 'none'; trigger.classList.remove('open'); };

    trigger.addEventListener('click', () => drop.style.display === 'block' ? _closeForma() : _openForma());
    trigger.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.style.display === 'block' ? _closeForma() : _openForma(); }
    });

    drop.addEventListener('mousedown', e => {
      const opt = e.target.closest('.cr-nc-combo-opt');
      if (!opt) return;
      e.preventDefault();
      hid.value = opt.dataset.val;
      lblEl.textContent = opt.textContent;
      drop.querySelectorAll('.cr-nc-combo-opt').forEach(o => o.classList.remove('cr-nc-combo-opt--sel'));
      opt.classList.add('cr-nc-combo-opt--sel');
      _closeForma();
    });

    const _crFormaOutside = e => {
      if (!trigger.contains(e.target) && !drop.contains(e.target)) _closeForma();
    };
    document.addEventListener('click', _crFormaOutside);

    const _crFormaObs = new MutationObserver(() => {
      if (!document.getElementById('crContaManualModal')) {
        drop.remove();
        document.removeEventListener('click', _crFormaOutside);
        _crFormaObs.disconnect();
      }
    });
    _crFormaObs.observe(document.body, { childList: true });
  }

  // ── Date picker vencimento ────────────────────────────────────────────────
  {
    const hid     = document.getElementById('crManualVencimento');
    const trigger = document.getElementById('crManualVencTrigger');
    const lblEl   = document.getElementById('crManualVencLabel');
    const MESES   = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho',
                     'Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
    const WDAYS   = ['D','S','T','Q','Q','S','S'];

    const _isoToDisplay = iso => { const [y,m,d] = iso.split('-'); return `${d}/${m}/${y}`; };

    let curYear = 0, curMonth = 0;
    const _initView = () => {
      const v = hid.value;
      if (v) { const [y,m] = v.split('-').map(Number); curYear = y; curMonth = m - 1; }
      else { const n = new Date(); curYear = n.getFullYear(); curMonth = n.getMonth(); }
    };

    const cal = document.createElement('div');
    cal.className = 'cr-nc-cal';
    cal.innerHTML = `
      <div class="cr-nc-cal-hdr">
        <button class="cr-nc-cal-nav" id="crVencPrev">&#8249;</button>
        <span class="cr-nc-cal-hdr-lbl" id="crVencLbl"></span>
        <button class="cr-nc-cal-nav" id="crVencNext">&#8250;</button>
      </div>
      <div class="cr-nc-cal-grid" id="crVencGrid"></div>
      <div class="cr-nc-cal-foot">
        <button class="cr-nc-cal-foot-btn" id="crVencClear">Limpar</button>
        <button class="cr-nc-cal-foot-btn" id="crVencHoje">Hoje</button>
      </div>`;
    document.body.appendChild(cal);

    const _render = () => {
      cal.querySelector('#crVencLbl').textContent = `${MESES[curMonth]} de ${curYear}`;
      const selIso = hid.value;
      const now = new Date();
      const todayIso = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
      const firstWday = new Date(curYear, curMonth, 1).getDay();
      const lastDate  = new Date(curYear, curMonth + 1, 0).getDate();
      const prevLast  = new Date(curYear, curMonth, 0).getDate();
      let html = WDAYS.map(w => `<div class="cr-nc-cal-wday">${w}</div>`).join('');
      for (let i = firstWday - 1; i >= 0; i--) {
        const d = prevLast - i;
        const pm = curMonth === 0 ? 12 : curMonth;
        const py = curMonth === 0 ? curYear - 1 : curYear;
        const iso = `${py}-${String(pm).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        html += `<div class="cr-nc-cal-day cr-nc-cal-other${iso===selIso?' cr-nc-cal-sel':''}" data-iso="${iso}">${d}</div>`;
      }
      for (let d = 1; d <= lastDate; d++) {
        const iso = `${curYear}-${String(curMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        const cls = ['cr-nc-cal-day'];
        if (iso === selIso) cls.push('cr-nc-cal-sel');
        else if (iso === todayIso) cls.push('cr-nc-cal-today');
        html += `<div class="${cls.join(' ')}" data-iso="${iso}">${d}</div>`;
      }
      const total = Math.ceil((firstWday + lastDate) / 7) * 7;
      for (let d = 1; d <= total - firstWday - lastDate; d++) {
        const nm = curMonth === 11 ? 1 : curMonth + 2;
        const ny = curMonth === 11 ? curYear + 1 : curYear;
        const iso = `${ny}-${String(nm).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
        html += `<div class="cr-nc-cal-day cr-nc-cal-other${iso===selIso?' cr-nc-cal-sel':''}" data-iso="${iso}">${d}</div>`;
      }
      cal.querySelector('#crVencGrid').innerHTML = html;
    };

    const _posCal = () => {
      const r = trigger.getBoundingClientRect();
      cal.style.left = r.left + 'px';
      const below = window.innerHeight - r.bottom;
      cal.style.top = below >= 300 ? (r.bottom + 4) + 'px' : (r.top - cal.offsetHeight - 4) + 'px';
    };
    const _openCal  = () => { _initView(); _render(); cal.style.display = 'block'; trigger.classList.add('open'); requestAnimationFrame(_posCal); };
    const _closeCal = () => { cal.style.display = 'none'; trigger.classList.remove('open'); };

    trigger.addEventListener('click', () => cal.style.display === 'block' ? _closeCal() : _openCal());
    trigger.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cal.style.display === 'block' ? _closeCal() : _openCal(); } });

    cal.querySelector('#crVencPrev').addEventListener('click', e => { e.stopPropagation(); curMonth--; if (curMonth < 0) { curMonth = 11; curYear--; } _render(); });
    cal.querySelector('#crVencNext').addEventListener('click', e => { e.stopPropagation(); curMonth++; if (curMonth > 11) { curMonth = 0; curYear++; } _render(); });

    cal.querySelector('#crVencClear').addEventListener('click', e => { e.stopPropagation(); hid.value = ''; lblEl.textContent = 'Selecionar data'; _closeCal(); });
    cal.querySelector('#crVencHoje').addEventListener('click', e => {
      e.stopPropagation();
      const n = new Date();
      const iso = `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}-${String(n.getDate()).padStart(2,'0')}`;
      hid.value = iso; lblEl.textContent = _isoToDisplay(iso); _initView(); _render(); _closeCal();
    });

    cal.addEventListener('click', e => {
      const day = e.target.closest('.cr-nc-cal-day');
      if (!day) return;
      hid.value = day.dataset.iso;
      lblEl.textContent = _isoToDisplay(day.dataset.iso);
      _closeCal();
    });

    const _crVencOutside = e => { if (!trigger.contains(e.target) && !cal.contains(e.target)) _closeCal(); };
    document.addEventListener('click', _crVencOutside);

    const _crVencObs = new MutationObserver(() => {
      if (!document.getElementById('crContaManualModal')) { cal.remove(); document.removeEventListener('click', _crVencOutside); _crVencObs.disconnect(); }
    });
    _crVencObs.observe(document.body, { childList: true });
  }

  // ── Estado local ──────────────────────────────────────────────────────────
  let recorrencia  = 'nao_recorrente';
  let tipoValor    = 'parcela';
  let parcIni      = 1;
  let qtd          = 2;
  let periodicidade = 30;

  const fmtBRL = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  function atualizarRecRow() {
    const icons = { nao_recorrente:'fa-ban', parcelar:'fa-layer-group', fixa_mensal:'fa-calendar-days' };
    const cls   = { nao_recorrente:'gray',   parcelar:'blue',           fixa_mensal:'green' };
    const lbls  = { nao_recorrente:'Não recorrente', parcelar:'Parcelar ou repetir', fixa_mensal:'Fixa mensal' };
    const iconEl    = document.getElementById('crNcRecIcon');
    const labelEl   = document.getElementById('crNcRecLabel');
    const summaryEl = document.getElementById('crNcRecSummary');
    if (iconEl) {
      iconEl.className = `cr-nc-rec-icon cr-nc-rec-icon--${cls[recorrencia]}`;
      iconEl.innerHTML = `<i class="fa-solid ${icons[recorrencia]}"></i>`;
    }
    if (labelEl) labelEl.textContent = lbls[recorrencia];
    if (summaryEl) {
      const valorNum = parseFloat(document.getElementById('crManualValor')?.value || '') || 0;
      const perLabel = { 30:'mensal', 15:'quinzenal', 7:'semanal', 60:'bimestral', 90:'trimestral' }[periodicidade] || 'mensal';
      if (recorrencia === 'nao_recorrente') {
        summaryEl.textContent = '';
      } else if (recorrencia === 'fixa_mensal') {
        summaryEl.textContent = valorNum > 0
          ? `${qtd}× ${fmtBRL(valorNum)} (${perLabel})`
          : `${qtd} títulos ${perLabel}`;
      } else {
        const restantes = Math.max(1, qtd - parcIni + 1);
        summaryEl.textContent = tipoValor === 'total' && valorNum > 0
          ? `${restantes}× ~${fmtBRL(Number((valorNum/qtd).toFixed(2)))} — da ${parcIni} à ${qtd}`
          : valorNum > 0
            ? `${restantes}× ${fmtBRL(valorNum)} — da ${parcIni} à ${qtd}`
            : `${restantes} parcela(s) da ${parcIni} à ${qtd}`;
      }
    }
  }

  function abrirSelecaoRec() {
    document.getElementById('crRecSelModal')?.remove();
    const opcs = [
      { rec:'nao_recorrente', icon:'fa-ban',           cls:'gray',  label:'Não recorrente',      desc:'Título único, sem repetição' },
      { rec:'parcelar',       icon:'fa-layer-group',   cls:'blue',  label:'Parcelar ou repetir', desc:'Defina parcelas e periodicidade' },
      { rec:'fixa_mensal',    icon:'fa-calendar-days', cls:'green', label:'Fixa mensal',         desc:'Receitas recorrentes independentes' }
    ];
    const sel = document.createElement('div');
    sel.id = 'crRecSelModal';
    sel.className = 'modal-overlay cp-rec-sel-overlay';
    sel.innerHTML = `
      <div class="cp-rec-sel-card">
        <div class="cp-rec-sel-header">
          <strong>Recorrência</strong>
          <button type="button" class="icon-button" id="crRecSelFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="cp-rec-sel-body">
          ${opcs.map(o => `
            <button type="button" class="cp-rec-sel-opt${recorrencia === o.rec ? ' cp-rec-sel-opt--active' : ''}" data-rec="${o.rec}">
              <span class="cr-nc-rec-icon cr-nc-rec-icon--${o.cls}"><i class="fa-solid ${o.icon}"></i></span>
              <span class="cp-rec-sel-info">
                <strong>${o.label}</strong>
                <small>${o.desc}</small>
              </span>
              <span class="cp-rec-radio${recorrencia === o.rec ? ' cp-rec-radio--sel' : ''}"></span>
            </button>`).join('')}
        </div>
      </div>`;
    document.body.appendChild(sel);
    document.getElementById('crRecSelFechar')?.addEventListener('click', () => sel.remove());
    sel.addEventListener('click', e => { if (e.target === sel) sel.remove(); });
    sel.querySelectorAll('.cp-rec-sel-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        const rec = btn.dataset.rec;
        sel.remove();
        recorrencia = rec;
        if (rec === 'fixa_mensal' && qtd < 2) qtd = 12;
        atualizarRecRow();
        if (rec === 'parcelar' || rec === 'fixa_mensal') abrirConfigRec();
      });
    });
  }

  function abrirConfigRec() {
    document.getElementById('crRecConfigModal')?.remove();
    const perOpts = [
      {v:'30',label:'Mensal'},{v:'15',label:'Quinzenal'},{v:'7',label:'Semanal'},
      {v:'60',label:'Bimestral'},{v:'90',label:'Trimestral'}
    ];
    const cfg = document.createElement('div');
    cfg.id = 'crRecConfigModal';
    cfg.className = 'modal-overlay cp-rec-cfg-overlay';
    cfg.innerHTML = `
      <div class="cp-rec-cfg-card">
        <div class="cp-rec-cfg-header">
          <button type="button" class="icon-button" id="crRecCfgFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
          <strong>${recorrencia === 'fixa_mensal' ? 'Configurar Repetição' : 'Configurar Parcelamento'}</strong>
          <button type="button" class="cp-rec-cfg-concluir" id="crRecCfgConcluir">Concluir</button>
        </div>
        <div class="cp-rec-cfg-body">
          ${recorrencia === 'parcelar' ? `
          <div class="cp-rec-cfg-row">
            <span class="cp-rec-cfg-icon"><i class="fa-solid fa-hashtag"></i></span>
            <span class="cp-rec-cfg-lbl">Parcela inicial</span>
            <div class="cp-rec-cfg-spin">
              <button type="button" class="cp-rec-cfg-dn" data-spin="parcIni" title="Diminuir" aria-label="Diminuir"><i class="fa-solid fa-chevron-down"></i></button>
              <span class="cp-rec-cfg-val" id="crCfgParcelaIniVal">${parcIni}</span>
              <button type="button" class="cp-rec-cfg-up" data-spin="parcIni" title="Aumentar" aria-label="Aumentar"><i class="fa-solid fa-chevron-up"></i></button>
            </div>
          </div>` : ''}
          <div class="cp-rec-cfg-row">
            <span class="cp-rec-cfg-icon"><i class="fa-solid fa-layer-group"></i></span>
            <span class="cp-rec-cfg-lbl">Quantidade</span>
            <div class="cp-rec-cfg-spin">
              <button type="button" class="cp-rec-cfg-dn" data-spin="qtd" title="Diminuir" aria-label="Diminuir"><i class="fa-solid fa-chevron-down"></i></button>
              <span class="cp-rec-cfg-val" id="crCfgQtdVal">${qtd}</span>
              <button type="button" class="cp-rec-cfg-up" data-spin="qtd" title="Aumentar" aria-label="Aumentar"><i class="fa-solid fa-chevron-up"></i></button>
            </div>
          </div>
          <div class="cp-rec-cfg-row">
            <span class="cp-rec-cfg-icon"><i class="fa-solid fa-calendar-days"></i></span>
            <span class="cp-rec-cfg-lbl">Periodicidade</span>
            <select class="cp-rec-cfg-sel" id="crCfgPeriodicidade">
              ${perOpts.map(o => `<option value="${o.v}"${String(periodicidade)===o.v?' selected':''}>${o.label}</option>`).join('')}
            </select>
          </div>
          ${recorrencia === 'parcelar' ? `
          <div class="cp-rec-cfg-tipo">
            <p class="cp-rec-cfg-tipo-lbl">O valor informado é:</p>
            <div class="cp-rec-cfg-tipo-row">
              <button type="button" class="cp-rec-cfg-tipo-btn${tipoValor==='parcela'?' cp-rec-cfg-tipo-btn--active':''}" data-tipo="parcela">
                <i class="fa-solid fa-equals"></i> Por parcela
              </button>
              <button type="button" class="cp-rec-cfg-tipo-btn${tipoValor==='total'?' cp-rec-cfg-tipo-btn--active':''}" data-tipo="total">
                <i class="fa-solid fa-sigma"></i> Total da dívida
              </button>
            </div>
          </div>` : ''}
          <div class="cp-rec-cfg-preview">
            <i class="fa-solid fa-circle-info"></i>
            <span id="crCfgPreviewTxt">—</span>
          </div>
        </div>
      </div>`;
    document.body.appendChild(cfg);
    enhanceSelect(cfg.querySelector('#crCfgPeriodicidade'));

    function atualizarCfgPreview() {
      const valorNum = parseFloat(document.getElementById('crManualValor')?.value || '') || 0;
      const perSel = cfg.querySelector('#crCfgPeriodicidade');
      const perLabel = perSel?.options?.[perSel?.selectedIndex]?.text || 'Mensal';
      const txt = document.getElementById('crCfgPreviewTxt');
      if (!txt) return;
      if (recorrencia === 'fixa_mensal') {
        const v = valorNum > 0 ? ` de ${fmtBRL(valorNum)} cada` : '';
        txt.textContent = `${qtd} título(s) ${perLabel.toLowerCase()}${v}.`;
      } else {
        const restantes = Math.max(1, qtd - parcIni + 1);
        if (tipoValor === 'total' && valorNum > 0 && qtd > 1) {
          txt.textContent = `${restantes} parcela(s) de ~${fmtBRL(Number((valorNum/qtd).toFixed(2)))} (total ${fmtBRL(valorNum)}).`;
        } else {
          txt.textContent = valorNum > 0
            ? `${restantes} parcela(s) de ${fmtBRL(valorNum)} — da ${parcIni} à ${qtd}.`
            : `${restantes} parcela(s) da ${parcIni} à ${qtd}.`;
        }
      }
    }

    cfg.querySelectorAll('[data-spin]').forEach(btn => {
      const isUp = btn.classList.contains('cp-rec-cfg-up');
      btn.addEventListener('click', () => {
        const id = btn.dataset.spin;
        if (id === 'parcIni') {
          parcIni = isUp ? Math.min(qtd, parcIni + 1) : Math.max(1, parcIni - 1);
          const el = document.getElementById('crCfgParcelaIniVal');
          if (el) el.textContent = parcIni;
        } else if (id === 'qtd') {
          const min = recorrencia === 'parcelar' ? Math.max(parcIni, 2) : 2;
          qtd = isUp ? Math.min(360, qtd + 1) : Math.max(min, qtd - 1);
          const el = document.getElementById('crCfgQtdVal');
          if (el) el.textContent = qtd;
        }
        atualizarCfgPreview();
      });
    });

    cfg.querySelector('#crCfgPeriodicidade')?.addEventListener('change', (e) => {
      periodicidade = parseInt(e.target.value, 10);
      atualizarCfgPreview();
    });

    cfg.querySelectorAll('.cp-rec-cfg-tipo-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        cfg.querySelectorAll('.cp-rec-cfg-tipo-btn').forEach(b => b.classList.remove('cp-rec-cfg-tipo-btn--active'));
        btn.classList.add('cp-rec-cfg-tipo-btn--active');
        tipoValor = btn.dataset.tipo;
        atualizarCfgPreview();
      });
    });

    const concluir = () => {
      periodicidade = parseInt(cfg.querySelector('#crCfgPeriodicidade')?.value || '30', 10);
      cfg.remove();
      atualizarRecRow();
    };
    document.getElementById('crRecCfgFechar')?.addEventListener('click', concluir);
    document.getElementById('crRecCfgConcluir')?.addEventListener('click', concluir);
    cfg.addEventListener('click', e => { if (e.target === cfg) concluir(); });

    atualizarCfgPreview();
  }

  // ── Recorrência row ───────────────────────────────────────────────────────
  document.getElementById('crNcRecRow')?.addEventListener('click', abrirSelecaoRec);

  // ── Fechar ────────────────────────────────────────────────────────────────
  document.getElementById('fecharContaManual')?.addEventListener('click', () => modal.remove());
  document.getElementById('cancelarContaManual')?.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  document.getElementById('salvarContaManual')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...';
    try {
      await salvarContaManual(modal, { recorrencia, tipoValor, parcIni, qtd, periodicidade });
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar conta';
    }
  });
}

async function salvarContaManual(modal, { recorrencia = 'nao_recorrente', tipoValor = 'parcela', parcIni = 1, qtd = 1, periodicidade = 30 } = {}) {
  try {
    const clienteId      = document.getElementById('crManualCliente')?.value || '';
    const nomeManual     = document.getElementById('crManualNome')?.value?.trim() || '';
    const valor          = document.getElementById('crManualValor')?.value || '';
    const vencimento     = document.getElementById('crManualVencimento')?.value || '';
    const formaRecebimento = document.getElementById('crManualForma')?.value || 'promissoria';
    const descricao      = document.getElementById('crManualDescricao')?.value?.trim() || '';
    const observacao     = document.getElementById('crManualObservacao')?.value?.trim() || '';

    const valorNum = Number(valor);
    if (!valor || !Number.isFinite(valorNum) || valorNum <= 0) {
      showMessage('Informe um valor válido.', 'error'); return;
    }
    if (!vencimento) {
      showMessage('Informe a data de vencimento.', 'error'); return;
    }
    if (!clienteId && !nomeManual) {
      showMessage('Selecione um cliente ou informe o nome manual.', 'error'); return;
    }

    // Calcular linhas a criar
    let nLinhas, totParcelas;
    if (recorrencia === 'nao_recorrente') {
      nLinhas = 1; totParcelas = 1;
    } else if (recorrencia === 'parcelar') {
      nLinhas = Math.max(1, qtd - parcIni + 1);
      totParcelas = qtd;
    } else { // fixa_mensal
      nLinhas = Math.max(1, qtd);
      totParcelas = 1; // cada título é independente
    }

    // Valor por linha
    let valorLinha;
    if (tipoValor === 'total' && recorrencia === 'parcelar' && qtd > 1) {
      valorLinha = Number((valorNum / qtd).toFixed(2));
    } else {
      valorLinha = valorNum;
    }
    const valorUlt = (tipoValor === 'total' && recorrencia === 'parcelar' && qtd > 1)
      ? Number((valorNum - valorLinha * (nLinhas - 1)).toFixed(2))
      : valorLinha;

    function addDias(iso, dias) {
      const d = new Date(`${iso}T12:00:00`);
      d.setDate(d.getDate() + dias);
      const pad = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
    }

    for (let i = 0; i < nLinhas; i++) {
      const numParcela = recorrencia === 'parcelar' ? parcIni + i : (recorrencia === 'fixa_mensal' ? null : null);
      const vencStr    = i === 0 ? vencimento : addDias(vencimento, i * periodicidade);
      const valorInsert = i === nLinhas - 1 ? valorUlt : valorLinha;

      await api.request('/contas-receber/manual', {
        method: 'POST',
        body: {
          empresa:       api.getEmpresaNome(),
          empresa_id:    api.getEmpresaId(),
          cliente_id:    clienteId || null,
          cliente_nome:  nomeManual,
          valor:         valorInsert,
          data_vencimento: vencStr,
          descricao,
          observacao,
          forma_pagamento: formaRecebimento,
          parcela:        recorrencia === 'parcelar' ? numParcela : null,
          total_parcelas: recorrencia === 'parcelar' ? totParcelas : null
        }
      });
    }

    const msg = nLinhas > 1
      ? `${nLinhas} título(s) cadastrado(s) com sucesso.`
      : 'Conta manual cadastrada com sucesso.';
    showMessage(msg, 'success');
    modal.remove();
    await recarregar();
  } catch (error) {
    console.error('Erro ao salvar conta manual:', error);
    showMessage(buildFriendlyError(error), 'error');
  }
}

async function abrirHistoricoCliente(clienteId) {
  try {
    const data = await api.getHistoricoFinanceiroCliente(clienteId);

    const modalExistente = document.getElementById('crHistoricoClienteModal');
    if (modalExistente) modalExistente.remove();

    const cliente = data?.cliente || {};
    const resumo = data?.resumo || {};
    const contas = Array.isArray(data?.contas) ? data.contas : [];

    const modal = document.createElement('div');
    modal.id = 'crHistoricoClienteModal';
    modal.className = 'modal-overlay cr-detail-overlay';

    modal.innerHTML = `
      <div class="modal-card cr-detail-card">
        <div class="cr-detail-header">
          <div>
            <span class="cr-detail-eyebrow">Histórico do cliente</span>
            <h3>${escapeHtml(cliente.nome || 'Cliente')}</h3>
            <p>${escapeHtml(cliente.telefone || 'Sem telefone informado')}</p>
          </div>

          <button class="icon-button" type="button" id="fecharHistoricoCliente" title="Fechar" aria-label="Fechar">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="cr-detail-body">
          <section class="cr-detail-summary">
            <article class="cr-detail-summary__main">
              <span>Saldo em aberto</span>
              <strong>${formatCurrency(Number(resumo.total_pendente || 0) + Number(resumo.total_atrasado || 0))}</strong>
              <small>${contas.length} título(s)</small>
            </article>

            <article>
              <span>Recebido parcial</span>
              <strong>${formatCurrency(resumo.total_recebido_parcial || 0)}</strong>
            </article>

            <article>
              <span>Em parcial</span>
              <strong>${formatCurrency(resumo.total_parcial || 0)}</strong>
            </article>

            <article>
              <span>Total histórico</span>
              <strong>${formatCurrency(resumo.total || 0)}</strong>
            </article>
          </section>

          <section class="cr-detail-section">
            <div class="cr-detail-section__header">
              <div>
                <h4>Últimos títulos</h4>
                <p>Contas vinculadas ao cliente</p>
              </div>
            </div>

            <div class="cr-detail-list">
              ${
                contas.length
                  ? contas
                      .slice(0, 10)
                      .map(
                        (conta) => `
                          <div class="cr-detail-row">
                            <div>
                              <strong>#${escapeHtml(conta.id)}</strong>
                              <small>${escapeHtml(conta.observacao || 'Conta a receber')}</small>
                            </div>

                            <div>
                              <span>Vencimento</span>
                              <strong>${formatDate(conta.data_vencimento)}</strong>
                            </div>

                            <div>
                              <span>Status</span>
                              <strong>${getStatusLabel(normalizarStatus(conta.status))}</strong>
                            </div>

                            <div>
                              <span>Saldo</span>
                              <strong>${formatCurrency(conta.valor || 0)}</strong>
                            </div>
                          </div>
                        `
                      )
                      .join('')
                  : `<div class="empty-detail-state">Nenhum título encontrado.</div>`
              }
            </div>
          </section>
        </div>

        <div class="cr-detail-footer">
          <button class="btn btn-light" type="button" id="fecharHistoricoClienteFooter">
            Fechar
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    document
      .getElementById('fecharHistoricoCliente')
      ?.addEventListener('click', () => modal.remove());
    document
      .getElementById('fecharHistoricoClienteFooter')
      ?.addEventListener('click', () => modal.remove());

    modal.addEventListener('click', (event) => {
      if (event.target === modal) modal.remove();
    });
  } catch (error) {
    console.error('Erro ao abrir histórico do cliente:', error);
    showMessage(buildFriendlyError(error), 'error');
  }
}
