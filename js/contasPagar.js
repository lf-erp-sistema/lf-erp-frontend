import api from './api.js';
import { getAuth } from './auth.js';
import { showToast } from './feedback.js';
import { todayFortaleza, escapeHtml, buildFriendlyError, calcPeriodoLocal, debounce, formatCurrency } from './utils.js';
import { enhanceSelect } from './premiumSelect.js';
let _cpFilterEscapeHandler = null;
let _cpLoadVersion = 0;
let _cpActionsHandler = null;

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
  fornecedores: [],
  fornecedoresCarregados: false,
  fornecedoresLoading: null,
  catalogoScope: '',
  filtros: {
    status: '',
    fornecedor_id: '',
    busca: ''
  },
  periodo: { preset: '30dias', dataInicial: '', dataFinal: '' },
  pagina: 1,
  totalPaginas: 1,
  totalRegistros: 0,
  loading: false,
  ordem: 'data_vencimento',
  ordemDir: 'desc',
  alertFocus: false
};

function salvarFiltrosCP() {
  try { sessionStorage.setItem('lf_filtros_cp', JSON.stringify(state.filtros)); } catch {}
}
function carregarFiltrosCP() {
  try {
    const s = JSON.parse(sessionStorage.getItem('lf_filtros_cp') || 'null');
    if (s) Object.assign(state.filtros, s);
  } catch {}
}

function showMessage(message, type = 'info') {
  const feedback = document.getElementById('contasPagarFeedback');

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
  document.getElementById('contasPagarContainer')?.setAttribute('aria-busy', String(value));

  const btnAtualizar = document.getElementById('btnAtualizarContasPagar');
  const btnFiltrar = document.getElementById('btnFiltrarContasPagar');
  const btnLimpar = document.getElementById('btnLimparFiltrosContasPagar');

  if (btnAtualizar) btnAtualizar.disabled = value;
  if (btnFiltrar) btnFiltrar.disabled = value;
  if (btnLimpar) btnLimpar.disabled = value;

  if (btnAtualizar) {
    btnAtualizar.innerHTML = value
      ? '<i class="fa-solid fa-spinner fa-spin"></i>'
      : '<i class="fa-solid fa-rotate"></i>';
  }
}


export async function initContasPagarModule() {
  const loadVersion = ++_cpLoadVersion;
  try {
    state.loading = true;
    garantirEscopoCatalogo();
    carregarFiltrosCP();
    if (!state.periodo.dataInicial) {
      const datas = calcPeriodoLocal(state.periodo.preset);
      state.periodo.dataInicial = datas.dataInicial;
      state.periodo.dataFinal = datas.dataFinal;
    }
    renderSkeleton();

    if (!await carregarContas(loadVersion)) return;

    _sortItems();
    render();
  } catch (error) {
    if (loadVersion !== _cpLoadVersion) return;
    console.error('Erro ao iniciar contas a pagar:', error);
    const message = buildFriendlyError(error);
    renderErro(message);
    showMessage(message, 'error');
  } finally {
    if (loadVersion === _cpLoadVersion) setLoading(false);
  }
}

function garantirEscopoCatalogo() {
  const auth = getAuth();
  const scope = `${auth?.user?.id || ''}:${api.getEmpresaId() || ''}`;
  if (state.catalogoScope && state.catalogoScope !== scope) {
    state.fornecedores = [];
    state.fornecedoresCarregados = false;
    state.fornecedoresLoading = null;
  }
  state.catalogoScope = scope;
}

async function carregarFornecedores({ force = false } = {}) {
  if (state.fornecedoresCarregados && !force) return;
  if (state.fornecedoresLoading && !force) return state.fornecedoresLoading;

  const request = api.getContasPagarFornecedores({ force })
    .then((response) => {
      state.fornecedores = Array.isArray(response) ? response : [];
      state.fornecedoresCarregados = true;
    })
    .finally(() => { state.fornecedoresLoading = null; });

  state.fornecedoresLoading = request;
  return request;
}

async function carregarContas(loadVersion) {
  const filtrosGlobais = getFiltrosGlobais();

  const response = await api.getContasPagar({
    ...filtrosGlobais,
    ...state.filtros,
    page: state.pagina,
    limit: 50
  });

  // Uma resposta de um filtro anterior nunca deve sobrescrever o mês atual.
  if (loadVersion !== _cpLoadVersion) return false;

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
  const container = document.getElementById('contasPagarContainer');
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
        ${[
          [3,1,1,1],
          [3,1,1,1],
          [3,1,1,1],
          [3,1,1,1],
          [3,1,1,1],
          [3,1,1,1]
        ].map(skRow).join('')}
      </div>
    </section>`;
}

function calcAlertasVencCP() {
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

function renderAlertasVencCP() {
  const { atrasadas, valAtrasadas, hoje, valHoje, prox7, valProx7 } = calcAlertasVencCP();
  if (!atrasadas && !hoje && !prox7) return '';
  const fmtC = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const insight = (label, qtd, val, tone, icon, action = '') => qtd ? `
    <article class="cp-alert-insight cp-alert-insight--${tone}">
      <span class="cp-alert-insight__icon"><i class="fa-solid ${icon}"></i></span>
      <div class="cp-alert-insight__content">
        <span class="cp-alert-insight__eyebrow">${label}</span>
        <strong>${qtd} título${qtd !== 1 ? 's' : ''} · ${fmtC(val)}</strong>
      </div>
      ${action}
    </article>` : '';
  return `
    <section class="cp-alertas-venc" aria-label="Alertas de vencimento">
      ${insight(
        'Atenção necessária', atrasadas, valAtrasadas, 'danger', 'fa-triangle-exclamation',
        state.alertFocus && state.filtros.status === 'atrasado'
          ? '<button type="button" class="cp-alert-insight__action" data-cp-alert-action="back"><i class="fa-solid fa-arrow-left"></i> Voltar à visão geral</button>'
          : '<button type="button" class="cp-alert-insight__action" data-cp-alert-filter="atrasado">Ver títulos <i class="fa-solid fa-arrow-right"></i></button>'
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
  return escaped.replace(new RegExp(`(${safe})`, 'gi'), '<mark class="cp-hl">$1</mark>');
}

function getDiasAtrasoCP(status, dataVencimento) {
  if (status !== 'atrasado' && status !== 'parcial_atrasado') return '';
  if (!dataVencimento) return '';
  const hoje = new Date(`${todayFortaleza()}T12:00:00`);
  const venc = new Date(`${String(dataVencimento).slice(0, 10)}T12:00:00`);
  if (isNaN(venc.getTime())) return '';
  const dias = Math.round((hoje.getTime() - venc.getTime()) / 86400000);
  if (dias <= 0) return '';
  return `<small class="cp-dias-atraso">${dias} dia(s)</small>`;
}

function render() {
  const container = document.getElementById('contasPagarContainer');
  if (!container) return;

  const si = col => state.ordem === col
    ? (state.ordemDir === 'asc' ? ' <span class="sort-icon sort-icon--asc">↑</span>' : ' <span class="sort-icon sort-icon--desc">↓</span>')
    : ' <span class="sort-icon sort-icon--idle">⇅</span>';
  const filtrosAtivos = [
    Boolean(state.filtros.status),
    Boolean(state.filtros.fornecedor_id),
    state.periodo.preset !== '30dias',
    state.ordem !== 'data_vencimento' || state.ordemDir !== 'desc'
  ].filter(Boolean).length;

  container.innerHTML = `
    <section class="module-card cp-module-card">
      <div id="contasPagarFeedback" class="module-feedback"></div>

      <div class="cp-explain-card">
        <div>
          <strong>Importante</strong>
          <span>Esta tela mostra títulos a pagar. Valores pagos só saem do Fluxo de Caixa após baixa/pagamento.</span>
        </div>
      </div>

      ${renderAlertasVencCP()}

      <div class="cl-tb-kpi-strip">
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Total de títulos</span>
          <span class="cl-tb-kpi-val">${formatCurrency(state.resumo.total)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${state.totalRegistros || state.contas.length} registro(s)</span>
        </div>
        <div class="cl-tb-kpi-sep"></div>
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Pendentes</span>
          <span class="cl-tb-kpi-val cl-tb-kpi-warn">${formatCurrency(state.resumo.total_pendente)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${Number(state.resumo.qtd_pendente || 0)} título(s)</span>
        </div>
        <div class="cl-tb-kpi-sep"></div>
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Atrasadas</span>
          <span class="cl-tb-kpi-val cl-tb-kpi-danger">${formatCurrency(state.resumo.total_atrasado)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${Number(state.resumo.qtd_atrasado || 0)} título(s)</span>
        </div>
        <div class="cl-tb-kpi-sep"></div>
        <div class="cl-tb-kpi-item">
          <span class="cl-tb-kpi-lbl">Pagas</span>
          <span class="cl-tb-kpi-val cl-tb-kpi-ok">${formatCurrency(state.resumo.total_pago)}</span>
          <span style="font-size:.7rem;color:var(--text-muted)">${Number(state.resumo.qtd_pago || 0)} título(s)</span>
        </div>
      </div>

      <div class="cl-tb-row">
        <div class="cl-tb-search">
          <i class="fa-solid fa-search"></i>
          <input type="text" id="cpBusca"
            placeholder="Buscar fornecedor, descrição, observação ou nº da compra..."
            value="${escapeHtml(state.filtros.busca || '')}" />
        </div>
        <div class="cl-tb-actions">
          <button type="button" class="cl-tb-btn${filtrosAtivos ? ' cp-filters-trigger--active' : ''}" id="btnFiltrosContasPagar" title="Filtros avançados">
            <i class="fa-solid fa-sliders"></i>
            <span class="cl-tb-btn-lbl">Filtros</span>
            ${filtrosAtivos ? `<span class="cp-filters-badge">${filtrosAtivos}</span>` : ''}
          </button>
          <button class="cl-tb-btn cl-tb-btn--primary" id="btnNovaContaPagar" type="button">
            <i class="fa-solid fa-plus"></i>
            <span class="cl-tb-btn-lbl">Nova Conta</span>
          </button>
          <button class="cl-tb-btn cl-tb-btn--icon" id="btnAtualizarContasPagar" type="button" title="Atualizar" aria-label="Atualizar">
            <i class="fa-solid fa-rotate"></i>
          </button>
        </div>
      </div>

      <div class="modal-overlay cp-filters-overlay hidden" id="cpFiltrosModal">
        <div class="modal-card modal-card--xl cp-filters-modal-card" role="dialog" aria-modal="true" aria-labelledby="cpFiltrosTitulo">
          <div class="modal-card__header">
            <div>
              <span class="cp-fi-panel-kicker"><i class="fa-solid fa-sliders"></i> Filtros avançados</span>
              <p id="cpFiltrosTitulo">Refine as contas por período, situação, fornecedor e vencimento.</p>
              <div class="cp-fi-draft"><i class="fa-solid fa-wand-magic-sparkles"></i><span id="cpDraftSummary">Ajuste os critérios antes de aplicar.</span></div>
            </div>
            <div class="cp-fi-head-actions">
              <span class="cp-fi-active-count${filtrosAtivos ? ' is-active' : ''}">${filtrosAtivos ? `${filtrosAtivos} filtro${filtrosAtivos > 1 ? 's' : ''}` : 'Padrão'}</span>
              <button type="button" class="modal-close" id="cpFecharFiltros" title="Fechar filtros" aria-label="Fechar filtros"><i class="fa-solid fa-xmark"></i></button>
            </div>
          </div>
          <div class="modal-card__body cp-filters-modal-body">
            <div class="cp-fi-sections">
              <section class="cp-fi-section">
                <div class="cp-filtros-lbl"><i class="fa-regular fa-calendar"></i> Período</div>
                <div class="cp-fpills">
                  ${[['hoje','Hoje'],['7dias','7 dias'],['30dias','Últ. 30 dias'],['mesAtual','Este mês'],['mesAnterior','Mês ant.'],['personalizado','Personalizado']].map(([value,label]) => `<button type="button" class="cp-fpill${state.periodo.preset === value ? ' cp-fpill--active' : ''}" data-cp-fp-period="${value}">${label}</button>`).join('')}
                </div>
                <div id="cpFpCustomDates" class="cp-fp-custom-dates${state.periodo.preset === 'personalizado' ? '' : ' hidden'}">
                  <input type="date" id="cpFpDataIni" class="input" value="${state.periodo.dataInicial}"><span>até</span><input type="date" id="cpFpDataFim" class="input" value="${state.periodo.dataFinal}">
                </div>
              </section>
              <section class="cp-fi-section">
                <div class="cp-filtros-lbl"><i class="fa-solid fa-circle-check"></i> Status</div>
                <div class="cp-fpills">
                  ${[['','Todos'],['pendente','Pendentes'],['atrasado','Atrasadas'],['pago','Pagas'],['parcial','Parciais'],['parcial_atrasado','Parcial atraso']].map(([value,label]) => `<button type="button" class="cp-fpill${state.filtros.status === value ? ' cp-fpill--active' : ''}" data-cp-fp-status="${value}">${label}</button>`).join('')}
                </div>
              </section>
              <section class="cp-fi-section">
                <div class="cp-filtros-lbl"><i class="fa-solid fa-building"></i> Fornecedor</div>
                <select id="cpFpFornecedor" class="cp-fi-select"><option value="">Todos os fornecedores</option>${state.fornecedores.map(f => `<option value="${f.id}" ${String(state.filtros.fornecedor_id) === String(f.id) ? 'selected' : ''}>${escapeHtml(f.nome)}</option>`).join('')}</select>
                <div class="cp-filtros-lbl cp-filtros-lbl--sub"><i class="fa-solid fa-arrow-down-wide-short"></i> Vencimento</div>
                <div class="cp-fpills"><button type="button" class="cp-fpill${state.ordemDir === 'asc' ? ' cp-fpill--active' : ''}" data-cp-fp-order="asc">↑ Mais antigo</button><button type="button" class="cp-fpill${state.ordemDir === 'desc' ? ' cp-fpill--active' : ''}" data-cp-fp-order="desc">↓ Mais recente</button></div>
              </section>
            </div>
          </div>
          <div class="modal-card__footer cp-fi-footer"><span class="cp-fi-footer-note"><i class="fa-solid fa-circle-info"></i> As alterações são aplicadas ao confirmar.</span><button type="button" class="btn btn-light btn-sm" id="cpLimparFiltrosModal"><i class="fa-solid fa-rotate-left"></i> Limpar filtros</button><button type="button" class="btn btn-primary btn-sm" id="cpAplicarFiltros">Aplicar filtros</button></div>
        </div>
      </div>

      <div class="table-wrapper lista-mobile lista-pagar">
        <label class="lista-completa"><input type="checkbox"> Todas as colunas</label>
        <table class="data-table cp-table">
          <thead>
            <tr>
              <th data-sort-col="id" style="cursor:pointer;user-select:none">Título${si('id')}</th>
              <th data-sort-col="fornecedor_nome" style="cursor:pointer;user-select:none">Fornecedor${si('fornecedor_nome')}</th>
              <th>Origem</th>
              <th data-sort-col="data_vencimento" style="cursor:pointer;user-select:none">Vencimento${si('data_vencimento')}</th>
              <th data-sort-col="status" style="cursor:pointer;user-select:none">Status${si('status')}</th>
              <th class="text-right" data-sort-col="valor" style="cursor:pointer;user-select:none">Valor${si('valor')}</th>
              <th class="text-right">Ações</th>
            </tr>
          </thead>

          <tbody>
            ${renderLinhas()}
          </tbody>
        </table>
      </div>

      ${state.totalPaginas > 1 ? `
      <div class="lf-pagination">
        <button class="lf-pagination__btn" type="button" data-action="cp-pagina" data-page="prev" ${state.pagina <= 1 ? 'disabled' : ''} aria-label="Página anterior">
          <i class="fa-solid fa-chevron-left"></i>
        </button>
        <span class="lf-pagination__info">Página ${state.pagina} de ${state.totalPaginas} <small>(${state.totalRegistros} registro(s))</small></span>
        <button class="lf-pagination__btn" type="button" data-action="cp-pagina" data-page="next" ${state.pagina >= state.totalPaginas ? 'disabled' : ''} aria-label="Próxima página">
          <i class="fa-solid fa-chevron-right"></i>
        </button>
      </div>` : ''}
    </section>
  `;

  bindEventos();
  injectContasPagarStyles();
}

function renderLinhas() {
  if (!state.contas.length) {
    const hasFilter = state.filtros.status || state.filtros.fornecedor_id || state.filtros.busca;
    const emptyMsg = hasFilter
      ? 'Nenhuma conta encontrada para o filtro aplicado.'
      : 'Use os filtros acima ou gere contas a pagar por compras parceladas.';
    return `
      <tr>
        <td colspan="7">
          <div class="empty-table-state">
            <i class="fa-solid fa-file-invoice" style="font-size:2rem;opacity:.22;margin-bottom:4px"></i>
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
      const statusLabel = getStatusLabel(status);
      const diasAtrasoHtml = getDiasAtrasoCP(status, conta.data_vencimento);

      return `
      <tr>
        <td>
          <div class="table-primary">
            <strong>#${escapeHtml(conta.id)}</strong>
            <small>Parcela ${Number(conta.parcela || 1)}/${Number(conta.total_parcelas || 1)}</small>
          </div>
        </td>

        <td>
          <div class="table-primary">
            <strong>${_highlight(conta.fornecedor_nome || 'Fornecedor não informado', termo)}</strong>
            <small class="lista-secundaria">Fornecedor</small>
            <small class="lista-resumo">Venc. ${formatDate(conta.data_vencimento)} · ${escapeHtml(statusLabel)}</small>
          </div>
        </td>

        <td>
          <div class="table-primary">
            <strong>${conta.compra_id ? `Compra #${escapeHtml(conta.compra_id)}` : 'Manual'}</strong>
            <small>${escapeHtml(conta.descricao || conta.forma_pagamento || 'Conta a pagar')}</small>
          </div>
        </td>

        <td>
          <div class="table-primary">
            <strong>${formatDate(conta.data_vencimento)}</strong>
            <small>${status === 'pago' ? `Pago em ${formatDate(conta.data_pagamento)}` : getVencimentoInfo(conta.data_vencimento)}</small>
          </div>
        </td>

        <td>
          <span class="${getStatusBadgeClass(status)}">
            ${statusLabel}
          </span>
          ${diasAtrasoHtml}
        </td>

        <td class="text-right">
          <strong>${formatCurrency(conta.valor)}</strong>
        </td>

        <td class="text-right">
          <button type="button" class="cr-act-toggle" data-action="cp-acoes"
            data-id="${conta.id}"
            data-compra-id="${conta.compra_id || ''}"
            data-status="${conta.status || 'pendente'}"
            data-forn="${escapeHtml(conta.fornecedor_nome || conta.descricao || 'Conta')}"
            title="Mais ações" aria-label="Mais ações">
            <i class="fa-solid fa-ellipsis-vertical"></i>
          </button>
        </td>
      </tr>
    `;
    })
    .join('');
}

function _abrirAcoesCPModal(btn) {
  const id       = btn.dataset.id;
  const compraId = btn.dataset.compraId;
  const status   = btn.dataset.status || 'pendente';
  const forn     = btn.dataset.forn   || 'Conta';
  const pago     = status === 'pago';

  document.getElementById('cpAcoesModal')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'cpAcoesModal';
  overlay.className = 'cr-mai-overlay';
  overlay.innerHTML = `
    <div class="cr-mai-card">
      <div class="cr-mai-header">
        <div>
          <div style="font-weight:900;font-size:.95rem">${escapeHtml(forn)}</div>
          <div style="font-size:.78rem;color:var(--text-muted)">Contas a Pagar #${id}</div>
        </div>
        <button type="button" class="cr-mai-fechar" id="cpAcoesFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="cr-mai-actions">
        <button type="button" class="cr-mai-item" id="cpAcaoDetalhe">
          <span class="cr-mai-ico cr-mai-ico--success"><i class="fa-solid fa-eye"></i></span>
          <span class="cr-mai-texts"><span class="cr-mai-lbl">Detalhes</span><span class="cr-mai-desc">Ver informações da conta</span></span>
        </button>
        ${compraId ? `
        <button type="button" class="cr-mai-item" id="cpAcaoCompra">
          <span class="cr-mai-ico cr-mai-ico--pix"><i class="fa-solid fa-receipt"></i></span>
          <span class="cr-mai-texts"><span class="cr-mai-lbl">Ver Compra</span><span class="cr-mai-desc">Abrir compra de origem</span></span>
        </button>` : ''}
        ${!pago ? `
        <button type="button" class="cr-mai-item cr-mai-item--success" id="cpAcaoPagar">
          <span class="cr-mai-ico cr-mai-ico--success"><i class="fa-solid fa-check"></i></span>
          <span class="cr-mai-texts"><span class="cr-mai-lbl">Registrar Pagamento</span><span class="cr-mai-desc">Marcar conta como paga</span></span>
        </button>` : ''}
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  document.getElementById('cpAcoesFechar').onclick = fechar;
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  document.getElementById('cpAcaoDetalhe').onclick = async () => { fechar(); await abrirDetalheConta(id); };
  if (compraId) document.getElementById('cpAcaoCompra').onclick = async () => { fechar(); await abrirOrigemCompra(id); };
  if (!pago) document.getElementById('cpAcaoPagar').onclick = async () => { fechar(); await pagarConta(id); };
}

function bindEventos() {
  const btnAtualizar = document.getElementById('btnAtualizarContasPagar');
  const btnLimpar = document.getElementById('btnLimparFiltrosContasPagar');
  const busca = document.getElementById('cpBusca');

  document.getElementById('btnNovaContaPagar')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await carregarFornecedores();
      abrirModalNovaContaPagar();
    } catch (error) {
      showToast('Não foi possível carregar os fornecedores agora.', 'error');
    } finally {
      button.disabled = false;
    }
  });

  if (_cpActionsHandler) document.removeEventListener('click', _cpActionsHandler);
  _cpActionsHandler = (e) => {
    const btn = e.target.closest('[data-action="cp-acoes"]');
    if (btn) _abrirAcoesCPModal(btn);
  };
  document.addEventListener('click', _cpActionsHandler);

  btnAtualizar?.addEventListener('click', async () => {
    await recarregar({ atualizarFornecedores: true });
  });

  // ── Modal de filtros: alterações só entram em vigor ao confirmar. ──────
  const filtersModal = document.getElementById('cpFiltrosModal');
  const closeFilters = () => {
    filtersModal?.classList.add('hidden');
    if (_cpFilterEscapeHandler) document.removeEventListener('keydown', _cpFilterEscapeHandler);
    _cpFilterEscapeHandler = null;
  };
  const syncDraftSummary = () => {
    if (!filtersModal) return;
    const periodo = filtersModal.querySelector('[data-cp-fp-period].cp-fpill--active')?.textContent.trim() || 'Período';
    const status = filtersModal.querySelector('[data-cp-fp-status].cp-fpill--active')?.textContent.trim() || 'Todos';
    const fornecedor = filtersModal.querySelector('#cpFpFornecedor')?.selectedOptions?.[0]?.textContent.trim() || 'Todos os fornecedores';
    const ordem = filtersModal.querySelector('[data-cp-fp-order].cp-fpill--active')?.textContent.trim() || 'Vencimento';
    const summary = filtersModal.querySelector('#cpDraftSummary');
    if (summary) summary.textContent = `${periodo} · ${status} · ${fornecedor} · ${ordem}`;
  };
  document.getElementById('btnFiltrosContasPagar')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const precisaPreencherCatalogo = !state.fornecedoresCarregados;
    button.disabled = true;
    try {
      await carregarFornecedores();
      if (precisaPreencherCatalogo) {
        // A primeira abertura preenche o select com o catálogo recém-carregado.
        // A tela é recriada antes de exibir o modal para não manipular dados no DOM.
        render();
        document.getElementById('cpFiltrosModal')?.classList.remove('hidden');
      } else {
        filtersModal?.classList.remove('hidden');
        syncDraftSummary();
      }
      if (_cpFilterEscapeHandler) document.removeEventListener('keydown', _cpFilterEscapeHandler);
      _cpFilterEscapeHandler = (keyEvent) => {
        if (keyEvent.key === 'Escape') document.getElementById('cpFiltrosModal')?.classList.add('hidden');
      };
      document.addEventListener('keydown', _cpFilterEscapeHandler);
    } catch (error) {
      showToast('Não foi possível carregar os fornecedores agora.', 'error');
    } finally {
      button.disabled = false;
    }
  });
  filtersModal?.addEventListener('click', async (event) => {
    if (event.target === filtersModal || event.target.closest('#cpFecharFiltros')) { closeFilters(); return; }
    const period = event.target.closest('[data-cp-fp-period]');
    const status = event.target.closest('[data-cp-fp-status]');
    const order = event.target.closest('[data-cp-fp-order]');
    if (period) {
      filtersModal.querySelectorAll('[data-cp-fp-period]').forEach(button => button.classList.remove('cp-fpill--active'));
      period.classList.add('cp-fpill--active');
      filtersModal.querySelector('#cpFpCustomDates')?.classList.toggle('hidden', period.dataset.cpFpPeriod !== 'personalizado');
    }
    if (status) {
      filtersModal.querySelectorAll('[data-cp-fp-status]').forEach(button => button.classList.remove('cp-fpill--active'));
      status.classList.add('cp-fpill--active');
    }
    if (order) {
      filtersModal.querySelectorAll('[data-cp-fp-order]').forEach(button => button.classList.remove('cp-fpill--active'));
      order.classList.add('cp-fpill--active');
    }
    if (period || status || order) syncDraftSummary();
    if (event.target.closest('#cpAplicarFiltros')) {
      const selectedPeriod = filtersModal.querySelector('[data-cp-fp-period].cp-fpill--active')?.dataset.cpFpPeriod || '30dias';
      const selectedStatus = filtersModal.querySelector('[data-cp-fp-status].cp-fpill--active')?.dataset.cpFpStatus || '';
      const selectedOrder = filtersModal.querySelector('[data-cp-fp-order].cp-fpill--active')?.dataset.cpFpOrder || 'desc';
      state.periodo.preset = selectedPeriod;
      if (selectedPeriod === 'personalizado') {
        state.periodo.dataInicial = filtersModal.querySelector('#cpFpDataIni')?.value || '';
        state.periodo.dataFinal = filtersModal.querySelector('#cpFpDataFim')?.value || '';
      } else {
        const { dataInicial, dataFinal } = calcPeriodoLocal(selectedPeriod);
        state.periodo.dataInicial = dataInicial;
        state.periodo.dataFinal = dataFinal;
      }
      state.filtros.status = selectedStatus;
      state.filtros.fornecedor_id = filtersModal.querySelector('#cpFpFornecedor')?.value || '';
      state.ordem = 'data_vencimento';
      state.ordemDir = selectedOrder;
      state.alertFocus = false;
      state.pagina = 1;
      salvarFiltrosCP();
      closeFilters();
      await recarregar();
    }
    if (event.target.closest('#cpLimparFiltrosModal')) {
      state.filtros = { status: '', fornecedor_id: '', busca: '' };
      state.periodo.preset = '30dias';
      const { dataInicial, dataFinal } = calcPeriodoLocal('30dias');
      state.periodo.dataInicial = dataInicial;
      state.periodo.dataFinal = dataFinal;
      state.ordem = 'data_vencimento';
      state.ordemDir = 'desc';
      state.alertFocus = false;
      state.pagina = 1;
      salvarFiltrosCP();
      closeFilters();
      await recarregar();
    }
  });
  filtersModal?.querySelector('#cpFpFornecedor')?.addEventListener('change', syncDraftSummary);

  document.querySelectorAll('[data-cp-alert-filter], [data-cp-alert-action="back"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const voltarVisaoGeral = btn.dataset.cpAlertAction === 'back';
      state.filtros.status = voltarVisaoGeral ? '' : (btn.dataset.cpAlertFilter || '');
      state.alertFocus = !voltarVisaoGeral;
      state.pagina = 1;
      salvarFiltrosCP();
      await recarregar();
    });
  });

  btnLimpar?.addEventListener('click', async () => {
    state.filtros = { status: '', fornecedor_id: '', busca: '' };
    state.alertFocus = false;
    state.pagina = 1;
    salvarFiltrosCP();
    await recarregar();
  });

  busca?.addEventListener('keydown', async (event) => {
    if (event.key === 'Enter') {
      state.filtros.busca = busca.value.trim();
      state.pagina = 1;
      salvarFiltrosCP();
      await recarregar();
    }
  });

  const debouncedBusca = debounce(async () => {
    const inp = document.getElementById('cpBusca');
    const curval = inp?.value || '';
    state.filtros.busca = curval.trim();
    state.pagina = 1;
    salvarFiltrosCP();
    await recarregar();
    const restored = document.getElementById('cpBusca');
    if (restored) { restored.focus(); restored.setSelectionRange(curval.length, curval.length); }
  }, 250);
  busca?.addEventListener('input', debouncedBusca);

  document.querySelectorAll('th[data-sort-col]').forEach(th => {
    th.addEventListener('click', () => {
      const col = th.dataset.sortCol;
      if (state.ordem === col) {
        state.ordemDir = state.ordemDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.ordem = col;
        state.ordemDir = 'asc';
      }
      _sortItems();
      render();
    });
  });

  document.querySelectorAll("[data-action='cp-pagina']").forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (state.loading) return;
      const page = btn.dataset.page;
      if (page === 'prev' && state.pagina > 1) state.pagina--;
      else if (page === 'next' && state.pagina < state.totalPaginas) state.pagina++;
      await recarregar();
    });
  });

  document.querySelectorAll("[data-action='pagar-cp']").forEach((button) => {
    button.addEventListener('click', async () => {
      if (button.disabled || state.loading) return;
      button.disabled = true;
      try { await pagarConta(button.dataset.id); }
      finally { button.disabled = false; }
    });
  });

  document.querySelectorAll("[data-action='detalhe-cp']").forEach((button) => {
    button.addEventListener('click', async () => {
      await abrirDetalheConta(button.dataset.id);
    });
  });

  document.querySelectorAll("[data-action='origem-compra-cp']").forEach((button) => {
    button.addEventListener('click', async () => {
      await abrirOrigemCompra(button.dataset.id);
    });
  });
}

async function recarregar({ atualizarFornecedores = false } = {}) {
  const loadVersion = ++_cpLoadVersion;
  setLoading(true);
  const feedback = document.getElementById('contasPagarFeedback');
  if (feedback) {
    feedback.className = 'module-feedback module-feedback--info';
    feedback.textContent = 'Atualizando contas a pagar...';
  }

  try {
    const [atual] = await Promise.all([
      carregarContas(loadVersion),
      atualizarFornecedores ? carregarFornecedores({ force: true }) : Promise.resolve()
    ]);
    if (!atual || loadVersion !== _cpLoadVersion) return;

    _sortItems();
    render();
  } catch (error) {
    if (loadVersion !== _cpLoadVersion) return;
    console.error('Erro ao recarregar contas a pagar:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  } finally {
    if (loadVersion === _cpLoadVersion) setLoading(false);
  }
}

async function pagarConta(id) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay modal-overlay--prompt';

    const hoje = todayFortaleza();
    const contaRef = state.contas.find(c => String(c.id) === String(id));
    const valorMax = contaRef ? Number(contaRef.valor_atualizado || contaRef.valor || 0) : 0;
    overlay.innerHTML = `
      <div class="modal-card modal-card--compact">
        <div class="modal-card__header"><div><h3>Confirmar pagamento</h3><p>Registre os dados da quitação desta conta.</p></div></div>
        <div class="modal-card__body" style="padding:0">
        <div class="cp-pg-body">
          <div class="cp-pg-section">
            <div class="cp-pg-card-group">
              <div class="cp-pg-cells-2col">
                <div class="cp-pg-cell">
                  <span class="cp-pg-cell-ico cp-pg-cell-ico--green"><i class="fa-solid fa-brazilian-real-sign"></i></span>
                  <div class="cp-pg-cell-content">
                    <label class="cp-pg-lbl" for="_pagarValorInput">Valor pago</label>
                    <input id="_pagarValorInput" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="Total" ${valorMax > 0 ? `max="${valorMax}"` : ''} class="cp-pg-cell-input cp-pg-valor" />
                  </div>
                </div>
                <div class="cp-pg-cell">
                  <span class="cp-pg-cell-ico cp-pg-cell-ico--blue"><i class="fa-solid fa-calendar-days"></i></span>
                  <div class="cp-pg-cell-content">
                    <label class="cp-pg-lbl" for="_pagarDataInput">Data</label>
                    <input id="_pagarDataInput" type="date" value="${hoje}" class="cp-pg-cell-input" />
                  </div>
                </div>
              </div>
              <div class="cp-pg-cell">
                <span class="cp-pg-cell-ico"><i class="fa-solid fa-credit-card"></i></span>
                <div class="cp-pg-cell-content">
                  <label class="cp-pg-lbl" for="_pagarFormaInput">Forma de pagamento</label>
                  <select id="_pagarFormaInput" class="cp-pg-cell-input">
                    <option value="">Não informado</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="pix">PIX</option>
                    <option value="cartao_credito">Cartão de Crédito</option>
                    <option value="cartao_debito">Cartão de Débito</option>
                    <option value="boleto">Boleto</option>
                    <option value="transferencia">Transferência</option>
                    <option value="cheque">Cheque</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>
        <div class="modal-card__footer modal-prompt__actions">
          <button id="_pagarCancelarBtn" class="btn-cancel">Cancelar</button>
          <button id="_pagarConfirmarBtn" class="btn-confirm btn-confirm--success">Confirmar pagamento</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    enhanceSelect(overlay.querySelector('#_pagarFormaInput'));

    overlay.querySelector('#_pagarCancelarBtn').onclick = () => { document.body.removeChild(overlay); resolve(null); };
    overlay.querySelector('#_pagarConfirmarBtn').onclick = async () => {
      const btn = overlay.querySelector('#_pagarConfirmarBtn');
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Confirmando...';
      const data = overlay.querySelector('#_pagarDataInput').value;
      if (!data) {
        btn.disabled = false;
        btn.innerHTML = 'Confirmar pagamento';
        showMessage('Informe a data do pagamento.', 'error');
        return;
      }
      const valorStr = overlay.querySelector('#_pagarValorInput').value;
      const valor_pago = valorStr ? Number(valorStr) : undefined;
      const forma_pagamento = overlay.querySelector('#_pagarFormaInput')?.value || undefined;
      if (valor_pago !== undefined && (!Number.isFinite(valor_pago) || valor_pago <= 0)) {
        btn.disabled = false;
        btn.innerHTML = 'Confirmar pagamento';
        showMessage('Valor pago deve ser maior que zero.', 'error');
        return;
      }
      if (valor_pago !== undefined && valorMax > 0 && valor_pago > valorMax) {
        btn.disabled = false;
        btn.innerHTML = 'Confirmar pagamento';
        showMessage(`Valor pago não pode ser maior que o saldo da conta (R$ ${valorMax.toFixed(2).replace('.', ',')}).`, 'error');
        return;
      }
      try {
        await api.pagarContaPagar(id, { data_pagamento: data, valor_pago, ...(forma_pagamento ? { forma_pagamento } : {}) });
        document.body.removeChild(overlay);
        showMessage('Pagamento registrado com sucesso.', 'success');
        await recarregar();
        resolve();
      } catch (error) {
        console.error('Erro ao pagar conta:', error);
        btn.disabled = false;
        btn.innerHTML = 'Confirmar pagamento';
        showMessage(buildFriendlyError(error), 'error');
      }
    };
  });
}

async function abrirDetalheConta(id) {
  try {
    const conta = await api.getContaPagarDetalhe(id);
    renderDetalheConta(conta);
  } catch (error) {
    console.error('Erro ao abrir detalhe da conta:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  }
}

function renderDetalheConta(conta) {
  const modalExistente = document.getElementById('cpDetalheModal');
  if (modalExistente) modalExistente.remove();

  const status = normalizarStatus(conta.status);

  const modal = document.createElement('div');
  modal.id = 'cpDetalheModal';
  modal.className = 'modal-overlay cp-detail-overlay';

  modal.innerHTML = `
    <div class="modal-card cp-detail-card">
      <div class="cp-detail-header">
        <div>
          <span class="cp-detail-eyebrow">Conta #${escapeHtml(conta.id || '-')}</span>
          <h3>Detalhe da conta a pagar</h3>
          <p>${escapeHtml(conta.fornecedor_nome || 'Fornecedor não informado')}</p>
        </div>

        <button class="icon-button" type="button" id="fecharCpDetalhe" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="cp-detail-body">
        <section class="cp-detail-summary">
          <article class="cp-detail-summary__main">
            <span>Valor do título</span>
            <strong>${formatCurrency(conta.valor)}</strong>
            <small>${getStatusLabel(status)}</small>
          </article>

          <article>
            <span>Vencimento</span>
            <strong>${formatDate(conta.data_vencimento)}</strong>
          </article>

          <article>
            <span>Pagamento</span>
            <strong>${formatDate(conta.data_pagamento)}</strong>
          </article>

          <article>
            <span>Parcela</span>
            <strong>${Number(conta.parcela || 1)}/${Number(conta.total_parcelas || 1)}</strong>
          </article>
        </section>

        <section class="cp-detail-section">
          <div class="cp-detail-section__header">
            <div>
              <h4>Informações financeiras</h4>
              <p>Regra: só sai no Fluxo de Caixa após baixa como pago.</p>
            </div>
            <span class="${getStatusBadgeClass(status)}">${getStatusLabel(status)}</span>
          </div>

          <div class="cp-detail-grid">
            <div>
              <span>Origem</span>
              <strong>${conta.compra_id ? `Compra #${escapeHtml(conta.compra_id)}` : 'Manual'}</strong>
            </div>

            <div>
              <span>Descrição</span>
              <strong>${escapeHtml(conta.descricao || '-')}</strong>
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

        <section class="cp-detail-note">
          <span>Observação</span>
          <p>${escapeHtml(conta.observacao || 'Nenhuma observação registrada.')}</p>
        </section>
      </div>

      <div class="cp-detail-footer">
        ${
          status !== 'pago'
            ? `
              <button class="btn btn-primary" type="button" id="pagarCpDetalhe" data-id="${conta.id}">
                <i class="fa-solid fa-check"></i>
                Marcar como pago
              </button>
            `
            : ''
        }

        <button class="btn btn-light" type="button" id="fecharCpDetalheFooter">
          Fechar
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  document.getElementById('fecharCpDetalhe')?.addEventListener('click', () => modal.remove());
  document.getElementById('fecharCpDetalheFooter')?.addEventListener('click', () => modal.remove());

  document.getElementById('pagarCpDetalhe')?.addEventListener('click', async (event) => {
    const contaId = event.currentTarget.dataset.id;
    modal.remove();
    await pagarConta(contaId);
  });

  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.remove();
  });
}

async function abrirOrigemCompra(id) {
  try {
    const origem = await api.getOrigemCompraContaPagar(id);
    renderOrigemCompra(origem);
  } catch (error) {
    console.error('Erro ao abrir origem da compra:', error);
    const message = buildFriendlyError(error);
    showMessage(message, 'error');
  }
}

function renderOrigemCompra(data) {
  const modalExistente = document.getElementById('cpOrigemCompraModal');
  if (modalExistente) modalExistente.remove();

  const compra = data?.compra || {};
  const conta = data?.conta || {};
  const itens = Array.isArray(data?.itens) ? data.itens : [];
  const parcelas = Array.isArray(data?.parcelas) ? data.parcelas : [];

  const modal = document.createElement('div');
  modal.id = 'cpOrigemCompraModal';
  modal.className = 'modal-overlay cp-origin-overlay';

  modal.innerHTML = `
    <div class="modal-card cp-origin-card">
      <div class="cp-detail-header">
        <div>
          <span class="cp-detail-eyebrow">Compra #${escapeHtml(compra.id || '-')}</span>
          <h3>Origem da conta a pagar</h3>
          <p>${escapeHtml(compra.fornecedor_nome_origem || conta.fornecedor_nome || 'Fornecedor não informado')}</p>
        </div>

        <button class="icon-button" type="button" id="fecharCpOrigem" aria-label="Fechar">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>

      <div class="cp-detail-body">
        <section class="cp-detail-summary">
          <article class="cp-detail-summary__main">
            <span>Total da compra</span>
            <strong>${formatCurrency(compra.total)}</strong>
            <small>${formatDate(compra.data)}</small>
          </article>

          <article>
            <span>Pagamento</span>
            <strong>${escapeHtml(compra.pagamento || compra.forma_pagamento || '-')}</strong>
          </article>

          <article>
            <span>Parcelas</span>
            <strong>${Number(compra.parcelas || 1)}x</strong>
          </article>

          <article>
            <span>Status</span>
            <strong>${escapeHtml(capitalize(compra.status || 'finalizada'))}</strong>
          </article>
        </section>

        <section class="cp-detail-section">
          <div class="cp-detail-section__header">
            <div>
              <h4>Itens comprados</h4>
              <p>Produtos que deram origem à conta</p>
            </div>
            <span>${itens.length} item(ns)</span>
          </div>

          <div class="cp-detail-list">
            ${
              itens.length
                ? itens
                    .map(
                      (item) => `
                  <div class="cp-detail-row">
                    <div>
                      <strong>${escapeHtml(item.produto_nome || 'Produto')}</strong>
                      <small>Qtd. ${Number(item.quantidade || 0)}</small>
                    </div>

                    <div>
                      <span>Custo unit.</span>
                      <strong>${formatCurrency(item.custo_unitario || 0)}</strong>
                    </div>

                    <div>
                      <span>Subtotal</span>
                      <strong>${formatCurrency(item.subtotal || 0)}</strong>
                    </div>
                  </div>
                `
                    )
                    .join('')
                : `<div class="empty-detail-state">Nenhum item vinculado.</div>`
            }
          </div>
        </section>

        <section class="cp-detail-section">
          <div class="cp-detail-section__header">
            <div>
              <h4>Parcelas geradas</h4>
              <p>Títulos financeiros vinculados à compra</p>
            </div>
            <span>${parcelas.length} parcela(s)</span>
          </div>

          <div class="cp-detail-list">
            ${
              parcelas.length
                ? parcelas
                    .map(
                      (parcela) => `
                  <div class="cp-detail-row">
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

      <div class="cp-detail-footer">
        <button class="btn btn-light" type="button" id="fecharCpOrigemFooter">
          Fechar
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  document.getElementById('fecharCpOrigem')?.addEventListener('click', () => modal.remove());
  document.getElementById('fecharCpOrigemFooter')?.addEventListener('click', () => modal.remove());

  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.remove();
  });
}

// ─── Modal Nova Conta a Pagar ────────────────────────────────────────────────

function _ncSpinner(id, label, min, max, ini) {
  return `
    <div class="cp-nc-field">
      <span class="cp-nc-field__label">${label}</span>
      <div class="cp-nc-spinner">
        <button type="button" class="cp-nc-spin-up" data-spin="${id}" data-dir="up" title="Aumentar" aria-label="Aumentar"><i class="fa-solid fa-chevron-up"></i></button>
        <span class="cp-nc-spin-val" id="${id}Val">${ini}</span>
        <button type="button" class="cp-nc-spin-down" data-spin="${id}" data-dir="down" title="Diminuir" aria-label="Diminuir"><i class="fa-solid fa-chevron-down"></i></button>
      </div>
    </div>`;
}

function abrirModalNovaContaPagar() {
  const modalExistente = document.getElementById('cpNovaContaModal');
  if (modalExistente) modalExistente.remove();

  const hoje = todayFortaleza();

  const modal = document.createElement('div');
  modal.id = 'cpNovaContaModal';
  modal.className = 'modal-overlay cp-detail-overlay';
  modal.innerHTML = `
    <div class="modal-card cp-detail-card cp-nc-card">
      <div class="cp-detail-header">
        <div>
          <span class="cp-detail-eyebrow">Conta a pagar</span>
          <h3>Nova conta manual</h3>
          <p>Sem gerar compra ou movimentar estoque.</p>
        </div>
        <button class="icon-button" type="button" id="cpNovaContaFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
      </div>

      <div class="cp-detail-body cp-nc-body">

        <!-- Seção: Detalhes -->
        <div class="cp-nc-section">
          <p class="cp-nc-section-title">Detalhes</p>
          <div class="cp-nc-card-group">
            <div class="cp-nc-cell">
              <span class="cp-nc-cell-ico"><i class="fa-solid fa-file-lines"></i></span>
              <div class="cp-nc-cell-content">
                <label class="cp-nc-lbl" for="cpNcDescricao">Descrição <span class="cp-nc-req">*</span></label>
                <input type="text" id="cpNcDescricao" class="cp-nc-cell-input" placeholder="Ex: Aluguel, energia, material..." autocomplete="off" />
              </div>
            </div>
            <div class="cp-nc-cells-2col">
              <div class="cp-nc-cell">
                <span class="cp-nc-cell-ico cp-nc-cell-ico--green"><i class="fa-solid fa-brazilian-real-sign"></i></span>
                <div class="cp-nc-cell-content">
                  <label class="cp-nc-lbl" for="cpNcValor">Valor <span class="cp-nc-req">*</span></label>
                  <input type="number" id="cpNcValor" class="cp-nc-cell-input cp-nc-valor" step="0.01" min="0.01" inputmode="decimal" placeholder="0,00" />
                </div>
              </div>
              <div class="cp-nc-cell">
                <span class="cp-nc-cell-ico cp-nc-cell-ico--blue"><i class="fa-solid fa-calendar-days"></i></span>
                <div class="cp-nc-cell-content">
                  <label class="cp-nc-lbl" for="cpNcVencimento">1º Vencimento <span class="cp-nc-req">*</span></label>
                  <input type="date" id="cpNcVencimento" class="cp-nc-cell-input" value="${hoje}" />
                </div>
              </div>
            </div>
            <div class="cp-nc-cell">
              <span class="cp-nc-cell-ico"><i class="fa-solid fa-credit-card"></i></span>
              <div class="cp-nc-cell-content">
                <label class="cp-nc-lbl" for="cpNcForma">Forma de pagamento</label>
                <select id="cpNcForma" class="cp-nc-cell-input">
                  <option value="">Não informado</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="pix">PIX</option>
                  <option value="boleto">Boleto</option>
                  <option value="cartao_credito">Cartão de Crédito</option>
                  <option value="cartao_debito">Cartão de Débito</option>
                  <option value="transferencia">Transferência</option>
                  <option value="cheque">Cheque</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        <!-- Seção: Fornecedor -->
        <div class="cp-nc-section">
          <p class="cp-nc-section-title">Fornecedor</p>
          <div class="cp-nc-card-group">
            <div class="cp-nc-cells-2col cp-nc-cells-2col--last">
              <div class="cp-nc-cell">
                <span class="cp-nc-cell-ico"><i class="fa-solid fa-building"></i></span>
                <div class="cp-nc-cell-content">
                  <label class="cp-nc-lbl" for="cpNcFornecedorSearch">Cadastrado</label>
                  <input type="text" id="cpNcFornecedorSearch" class="cp-nc-cell-input" placeholder="Buscar fornecedor..." autocomplete="off" />
                  <input type="hidden" id="cpNcFornecedor" value="" />
                </div>
              </div>
              <div class="cp-nc-cell">
                <span class="cp-nc-cell-ico"><i class="fa-solid fa-pen-to-square"></i></span>
                <div class="cp-nc-cell-content">
                  <label class="cp-nc-lbl" for="cpNcNome">Nome manual</label>
                  <input type="text" id="cpNcNome" class="cp-nc-cell-input" placeholder="Fornecedor avulso" autocomplete="off" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Recorrência -->
        <div class="cp-nc-section cp-nc-section--rec">
          <p class="cp-nc-section-title">Recorrência</p>
          <button type="button" class="cp-nc-rec-single" id="cpNcRecRow">
            <span class="cp-nc-rec-icon cp-nc-rec-icon--gray" id="cpNcRecIcon"><i class="fa-solid fa-ban"></i></span>
            <span class="cp-nc-rec-texts">
              <span class="cp-nc-rec-label" id="cpNcRecLabel">Não recorrente</span>
              <span class="cp-nc-rec-summary-txt" id="cpNcRecSummary"></span>
            </span>
            <i class="fa-solid fa-chevron-right cp-nc-rec-chev"></i>
          </button>
        </div>

        <!-- Observação -->
        <div class="cp-nc-section">
          <p class="cp-nc-section-title">Observação</p>
          <textarea id="cpNcObservacao" class="cp-nc-obs" rows="2" placeholder="Observações sobre esta conta..."></textarea>
        </div>

      </div>

      <div class="cp-detail-footer">
        <button class="btn btn-primary" type="button" id="cpNcSalvar">
          <i class="fa-solid fa-floppy-disk"></i> Salvar
        </button>
        <button class="btn btn-light" type="button" id="cpNcCancelar">Cancelar</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  enhanceSelect(modal.querySelector('#cpNcForma'));

  // ── Combobox fornecedor ───────────────────────────────────────────────────
  {
    const srch = document.getElementById('cpNcFornecedorSearch');
    const hid  = document.getElementById('cpNcFornecedor');
    const drop = document.createElement('div');
    drop.className = 'cp-nc-combo-drop';
    drop.innerHTML =
      `<div class="cp-nc-combo-opt cp-nc-combo-opt--sel" data-val="" data-lbl="">Avulso / sem fornecedor</div>` +
      state.fornecedores.map(f => `<div class="cp-nc-combo-opt" data-val="${f.id}" data-lbl="${escapeHtml(f.nome)}">${escapeHtml(f.nome)}</div>`).join('');
    document.body.appendChild(drop);
    const _pos = () => {
      const r = srch.getBoundingClientRect();
      drop.style.left  = r.left + 'px';
      drop.style.top   = (r.bottom + 4) + 'px';
      drop.style.width = r.width + 'px';
    };
    srch.addEventListener('focus', () => { _pos(); drop.style.display = 'block'; });
    srch.addEventListener('input', () => {
      const q = srch.value.toLowerCase();
      drop.querySelectorAll('.cp-nc-combo-opt').forEach(o => {
        o.style.display = !q || o.dataset.lbl.toLowerCase().includes(q) ? '' : 'none';
      });
      _pos(); drop.style.display = 'block';
    });
    drop.addEventListener('mousedown', e => {
      const opt = e.target.closest('.cp-nc-combo-opt');
      if (!opt) return;
      e.preventDefault();
      hid.value  = opt.dataset.val;
      srch.value = opt.dataset.val ? opt.dataset.lbl : '';
      drop.querySelectorAll('.cp-nc-combo-opt').forEach(o => { o.style.display = ''; o.classList.remove('cp-nc-combo-opt--sel'); });
      opt.classList.add('cp-nc-combo-opt--sel');
      drop.style.display = 'none';
    });
    srch.addEventListener('blur', () => setTimeout(() => { drop.style.display = 'none'; }, 150));
    const _cpFornObs = new MutationObserver(() => {
      if (!document.getElementById('cpNovaContaModal')) { drop.remove(); _cpFornObs.disconnect(); }
    });
    _cpFornObs.observe(document.body, { childList: true });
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
    const iconEl    = document.getElementById('cpNcRecIcon');
    const labelEl   = document.getElementById('cpNcRecLabel');
    const summaryEl = document.getElementById('cpNcRecSummary');
    if (iconEl) {
      iconEl.className = `cp-nc-rec-icon cp-nc-rec-icon--${cls[recorrencia]}`;
      iconEl.innerHTML = `<i class="fa-solid ${icons[recorrencia]}"></i>`;
    }
    if (labelEl) labelEl.textContent = lbls[recorrencia];
    if (summaryEl) {
      const valorNum = parseFloat(document.getElementById('cpNcValor')?.value || '') || 0;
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
    document.getElementById('cpRecSelModal')?.remove();
    const opcs = [
      { rec:'nao_recorrente', icon:'fa-ban',           cls:'gray',  label:'Não recorrente',      desc:'Título único, sem repetição' },
      { rec:'parcelar',       icon:'fa-layer-group',   cls:'blue',  label:'Parcelar ou repetir', desc:'Defina parcelas e periodicidade' },
      { rec:'fixa_mensal',    icon:'fa-calendar-days', cls:'green', label:'Fixa mensal',         desc:'Despesas recorrentes independentes' }
    ];
    const sel = document.createElement('div');
    sel.id = 'cpRecSelModal';
    sel.className = 'modal-overlay cp-rec-sel-overlay';
    sel.innerHTML = `
      <div class="cp-rec-sel-card">
        <div class="cp-rec-sel-header">
          <strong>Recorrência</strong>
          <button type="button" class="icon-button" id="cpRecSelFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="cp-rec-sel-body">
          ${opcs.map(o => `
            <button type="button" class="cp-rec-sel-opt${recorrencia === o.rec ? ' cp-rec-sel-opt--active' : ''}" data-rec="${o.rec}">
              <span class="cp-nc-rec-icon cp-nc-rec-icon--${o.cls}"><i class="fa-solid ${o.icon}"></i></span>
              <span class="cp-rec-sel-info">
                <strong>${o.label}</strong>
                <small>${o.desc}</small>
              </span>
              <span class="cp-rec-radio${recorrencia === o.rec ? ' cp-rec-radio--sel' : ''}"></span>
            </button>`).join('')}
        </div>
      </div>`;
    document.body.appendChild(sel);
    document.getElementById('cpRecSelFechar')?.addEventListener('click', () => sel.remove());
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
    document.getElementById('cpRecConfigModal')?.remove();
    const perOpts = [
      {v:'30',label:'Mensal'},{v:'15',label:'Quinzenal'},{v:'7',label:'Semanal'},
      {v:'60',label:'Bimestral'},{v:'90',label:'Trimestral'}
    ];
    const cfg = document.createElement('div');
    cfg.id = 'cpRecConfigModal';
    cfg.className = 'modal-overlay cp-rec-cfg-overlay';
    cfg.innerHTML = `
      <div class="cp-rec-cfg-card">
        <div class="cp-rec-cfg-header">
          <button type="button" class="icon-button" id="cpRecCfgFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
          <strong>${recorrencia === 'fixa_mensal' ? 'Configurar Repetição' : 'Configurar Parcelamento'}</strong>
          <button type="button" class="cp-rec-cfg-concluir" id="cpRecCfgConcluir">Concluir</button>
        </div>
        <div class="cp-rec-cfg-body">
          ${recorrencia === 'parcelar' ? `
          <div class="cp-rec-cfg-row">
            <span class="cp-rec-cfg-icon"><i class="fa-solid fa-hashtag"></i></span>
            <span class="cp-rec-cfg-lbl">Parcela inicial</span>
            <div class="cp-rec-cfg-spin">
              <button type="button" class="cp-rec-cfg-dn" data-spin="parcIni" title="Diminuir" aria-label="Diminuir"><i class="fa-solid fa-chevron-down"></i></button>
              <span class="cp-rec-cfg-val" id="cpCfgParcelaIniVal">${parcIni}</span>
              <button type="button" class="cp-rec-cfg-up" data-spin="parcIni" title="Aumentar" aria-label="Aumentar"><i class="fa-solid fa-chevron-up"></i></button>
            </div>
          </div>` : ''}
          <div class="cp-rec-cfg-row">
            <span class="cp-rec-cfg-icon"><i class="fa-solid fa-layer-group"></i></span>
            <span class="cp-rec-cfg-lbl">Quantidade</span>
            <div class="cp-rec-cfg-spin">
              <button type="button" class="cp-rec-cfg-dn" data-spin="qtd" title="Diminuir" aria-label="Diminuir"><i class="fa-solid fa-chevron-down"></i></button>
              <span class="cp-rec-cfg-val" id="cpCfgQtdVal">${qtd}</span>
              <button type="button" class="cp-rec-cfg-up" data-spin="qtd" title="Aumentar" aria-label="Aumentar"><i class="fa-solid fa-chevron-up"></i></button>
            </div>
          </div>
          <div class="cp-rec-cfg-row">
            <span class="cp-rec-cfg-icon"><i class="fa-solid fa-calendar-days"></i></span>
            <span class="cp-rec-cfg-lbl">Periodicidade</span>
            <select class="cp-rec-cfg-sel" id="cpCfgPeriodicidade">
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
            <span id="cpCfgPreviewTxt">—</span>
          </div>
        </div>
      </div>`;
    document.body.appendChild(cfg);
    enhanceSelect(cfg.querySelector('#cpCfgPeriodicidade'));

    function atualizarCfgPreview() {
      const valorNum = parseFloat(document.getElementById('cpNcValor')?.value || '') || 0;
      const perSel = cfg.querySelector('#cpCfgPeriodicidade');
      const perLabel = perSel?.options?.[perSel?.selectedIndex]?.text || 'Mensal';
      const txt = document.getElementById('cpCfgPreviewTxt');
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
          const el = document.getElementById('cpCfgParcelaIniVal');
          if (el) el.textContent = parcIni;
        } else if (id === 'qtd') {
          const min = recorrencia === 'parcelar' ? Math.max(parcIni, 2) : 2;
          qtd = isUp ? Math.min(360, qtd + 1) : Math.max(min, qtd - 1);
          const el = document.getElementById('cpCfgQtdVal');
          if (el) el.textContent = qtd;
        }
        atualizarCfgPreview();
      });
    });

    cfg.querySelector('#cpCfgPeriodicidade')?.addEventListener('change', (e) => {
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
      periodicidade = parseInt(cfg.querySelector('#cpCfgPeriodicidade')?.value || '30', 10);
      cfg.remove();
      atualizarRecRow();
    };
    document.getElementById('cpRecCfgFechar')?.addEventListener('click', concluir);
    document.getElementById('cpRecCfgConcluir')?.addEventListener('click', concluir);
    cfg.addEventListener('click', e => { if (e.target === cfg) concluir(); });

    atualizarCfgPreview();
  }

  // ── Recorrência row ───────────────────────────────────────────────────────
  document.getElementById('cpNcRecRow')?.addEventListener('click', abrirSelecaoRec);

  // ── Fechar ────────────────────────────────────────────────────────────────
  document.getElementById('cpNovaContaFechar')?.addEventListener('click', () => modal.remove());
  document.getElementById('cpNcCancelar')?.addEventListener('click', () => modal.remove());
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  // ── Salvar ────────────────────────────────────────────────────────────────
  document.getElementById('cpNcSalvar')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...';
    try {
      await salvarNovaContaPagar(modal, { recorrencia, tipoValor, parcIni, qtd, periodicidade });
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar';
    }
  });
}

async function salvarNovaContaPagar(modal, { recorrencia, tipoValor, parcIni, qtd, periodicidade = 30 }) {
  const fornecedorId  = document.getElementById('cpNcFornecedor')?.value || '';
  const nomeManual    = document.getElementById('cpNcNome')?.value?.trim() || '';
  const descricao     = document.getElementById('cpNcDescricao')?.value?.trim() || '';
  const valorStr      = document.getElementById('cpNcValor')?.value || '';
  const vencimento    = document.getElementById('cpNcVencimento')?.value || '';
  const forma         = document.getElementById('cpNcForma')?.value || '';
  const observacao    = document.getElementById('cpNcObservacao')?.value?.trim() || '';

  const valorNum = parseFloat(valorStr);
  if (!valorStr || !Number.isFinite(valorNum) || valorNum <= 0) {
    showMessage('Informe um valor válido.', 'error'); return;
  }
  if (!vencimento) {
    showMessage('Informe a data do 1º vencimento.', 'error'); return;
  }
  if (!descricao) {
    showMessage('Informe uma descrição.', 'error'); return;
  }

  try {
    const resp = await api.criarContaPagarManual({
      fornecedor_id:   fornecedorId || null,
      fornecedor_nome: nomeManual || undefined,
      descricao,
      observacao,
      forma_pagamento: forma || undefined,
      valor:           valorNum,
      data_vencimento: vencimento,
      recorrencia,
      tipo_valor:      tipoValor,
      parcela_inicial: parcIni,
      quantidade:      recorrencia === 'nao_recorrente' ? 1 : qtd,
      periodicidade
    });

    const n = resp?.ids?.length || 1;
    showMessage(`${n} título(s) criado(s) com sucesso.`, 'success');
    modal.remove();
    await recarregar();
  } catch (err) {
    console.error('[cp-nova-conta] Erro:', err);
    showMessage(buildFriendlyError(err), 'error');
  }
}

// ────────────────────────────────────────────────────────────────────────────

function renderErro(message) {
  const container = document.getElementById('contasPagarContainer');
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

  if (normalized === 'pago') return 'Pago';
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
  if (normalized === 'parcial') return 'badge badge--info';
  if (normalized === 'parcial_atrasado') return 'badge badge--danger';

  return 'badge badge--info';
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

  if (diffDias < 0) return `${Math.abs(diffDias)} dia(s) em atraso`;
  if (diffDias === 0) return 'Vence hoje';
  if (diffDias === 1) return 'Vence amanhã';

  return `Vence em ${diffDias} dia(s)`;
}


function formatDate(value) {
  if (!value) return '-';
  const dateStr = String(value).slice(0, 10);
  const date = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza' });
}


function capitalize(value) {
  const text = String(value || '').trim();
  if (!text) return '';

  return text.charAt(0).toUpperCase() + text.slice(1);
}

function injectContasPagarStyles() {
  if (document.getElementById('contasPagarProfessionalStyles')) return;

  const style = document.createElement('style');
  style.id = 'contasPagarProfessionalStyles';
  style.textContent = `
    .cp-toolbar-grid {
      display: grid;
      grid-template-columns: 1fr auto auto auto;
      gap: 10px;
      align-items: start;
      margin-bottom: 18px;
    }

    .cp-search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 0 14px;
      background: var(--surface);
      min-height: 44px;
    }

    .cp-search-box input {
      border: none;
      outline: none;
      background: transparent;
      color: var(--text);
      font-size: 0.94rem;
      width: 100%;
    }

    .cp-search-box i {
      color: var(--text-muted);
      font-size: 0.82rem;
    }

    .cp-filter-box select {
      min-height: 44px;
      min-width: 160px;
    }

    .cp-action-box {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }

    .cp-stats-grid {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }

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

    mark.cp-hl {
      background: rgba(234, 179, 8, 0.28);
      color: inherit;
      border-radius: 3px;
      padding: 0 1px;
    }

    .cp-dias-atraso {
      display: block;
      color: #dc2626;
      font-weight: 800;
      font-size: 11px;
      margin-top: 3px;
    }

    .cp-stat-card--parcial {
      border-color: rgba(8, 145, 178, 0.24);
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) .cp-explain-card {
        border-color: rgba(96, 165, 250, 0.18);
        background: linear-gradient(135deg, rgba(37, 99, 235, 0.13), rgba(8, 145, 178, 0.1));
      }
      :root:not([data-theme="light"]) .cp-dias-atraso {
        color: #f87171;
      }
      :root:not([data-theme="light"]) mark.cp-hl {
        background: rgba(234, 179, 8, 0.38);
      }
    }

    :root[data-theme="dark"] .cp-explain-card {
      border-color: rgba(96, 165, 250, 0.18);
      background: linear-gradient(135deg, rgba(37, 99, 235, 0.13), rgba(8, 145, 178, 0.1));
    }
    :root[data-theme="dark"] .cp-dias-atraso { color: #f87171; }
    :root[data-theme="dark"] mark.cp-hl { background: rgba(234, 179, 8, 0.38); }

    .cp-module-card {
      position: relative;
    }

    .cp-explain-card {
      border: 1px solid rgba(37, 99, 235, 0.14);
      background: linear-gradient(135deg, rgba(37, 99, 235, 0.08), rgba(8, 145, 178, 0.06));
      border-radius: 18px;
      padding: 14px 16px;
      margin-bottom: 18px;
    }

    .cp-explain-card strong {
      display: block;
      color: var(--primary-hover);
      font-weight: 800;
      margin-bottom: 4px;
    }

    .cp-explain-card span {
      color: var(--text-soft);
      font-weight: 600;
      line-height: 1.45;
    }

    .cp-stat-card {
      min-width: 170px;
      position: relative;
      overflow: hidden;
    }

    .cp-stat-card small {
      color: var(--text-muted);
      font-weight: 700;
      font-size: 0.78rem;
    }

    .cp-stat-card--pendente {
      border-color: rgba(217, 119, 6, 0.2);
    }

    .cp-stat-card--atrasado {
      border-color: rgba(220, 38, 38, 0.2);
    }

    .cp-stat-card--pago {
      border-color: rgba(22, 163, 74, 0.2);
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

    .cp-detail-overlay,
    .cp-origin-overlay {
      padding: 18px;
      align-items: center;
    }

    .cp-detail-card,
    .cp-origin-card {
      width: min(100%, 820px);
      max-height: calc(100vh - 36px);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      border-radius: 26px;
      padding: 0;
    }

    .cp-detail-header {
      padding: 20px 22px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 16px;
      background:
        radial-gradient(circle at top right, rgba(37, 99, 235, 0.08), transparent 32%),
        var(--surface);
    }

    .cp-detail-eyebrow {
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

    .cp-detail-header h3 {
      font-size: 1.28rem;
      font-weight: 800;
      letter-spacing: -0.04em;
      color: var(--text);
      margin-bottom: 4px;
    }

    .cp-detail-header p {
      color: var(--text-muted);
      font-size: 0.9rem;
      font-weight: 600;
    }

    .cp-detail-body {
      padding: 18px 22px;
      display: grid;
      gap: 14px;
      overflow-y: auto;
    }

    .cp-detail-summary {
      display: grid;
      grid-template-columns: 1.25fr repeat(3, minmax(0, 1fr));
      gap: 10px;
    }

    .cp-detail-summary article,
    .cp-detail-note {
      border: 1px solid var(--border);
      background: var(--surface-2);
      border-radius: 18px;
      padding: 14px 16px;
      min-width: 0;
    }

    .cp-detail-summary article span,
    .cp-detail-note span,
    .cp-detail-grid span {
      display: block;
      color: var(--text-muted);
      font-size: 0.76rem;
      font-weight: 800;
      margin-bottom: 6px;
    }

    .cp-detail-summary article strong,
    .cp-detail-grid strong {
      display: block;
      color: var(--text);
      font-size: 0.98rem;
      font-weight: 800;
      line-height: 1.25;
      word-break: break-word;
    }

    .cp-detail-summary__main strong {
      font-size: 1.35rem !important;
      letter-spacing: -0.04em;
    }

    .cp-detail-summary article small {
      display: block;
      margin-top: 6px;
      color: var(--text-muted);
      font-weight: 700;
    }

    .cp-detail-note {
      padding: 12px 16px;
    }

    .cp-detail-note p {
      color: var(--text);
      font-weight: 700;
      line-height: 1.45;
    }

    .cp-detail-section {
      border: 1px solid var(--border);
      border-radius: 20px;
      background: var(--surface);
      overflow: hidden;
    }

    .cp-detail-section__header {
      padding: 13px 16px;
      background: var(--surface-2);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
    }

    .cp-detail-section__header h4 {
      color: var(--text);
      font-size: 0.98rem;
      font-weight: 800;
      margin-bottom: 3px;
    }

    .cp-detail-section__header p {
      color: var(--text-muted);
      font-size: 0.82rem;
      font-weight: 600;
    }

    .cp-detail-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      padding: 14px 16px;
    }

    .cp-detail-grid > div {
      border: 1px solid var(--border);
      background: var(--surface-2);
      border-radius: 16px;
      padding: 12px;
    }

    .cp-detail-list {
      display: grid;
    }

    .cp-detail-row {
      display: grid;
      grid-template-columns: 1.4fr 0.8fr 0.8fr;
      gap: 14px;
      align-items: center;
      padding: 13px 16px;
      border-bottom: 1px solid var(--border);
    }

    .cp-detail-row:last-child {
      border-bottom: none;
    }

    .cp-detail-row strong {
      color: var(--text);
      font-size: 0.92rem;
      font-weight: 800;
    }

    .cp-detail-row small,
    .cp-detail-row span {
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

    .cp-detail-footer {
      padding: 14px 22px 18px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      background: var(--surface);
    }

    @media (max-width: 980px) {
      .cp-toolbar-grid {
        grid-template-columns: 1fr;
      }

      .cp-action-box {
        display: grid;
        grid-template-columns: 1fr 1fr;
      }

      .cp-detail-summary,
      .cp-detail-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .cp-detail-row {
        grid-template-columns: 1fr;
        gap: 8px;
      }
    }

    @media (max-width: 560px) {
      .cp-detail-overlay,
      .cp-origin-overlay {
        padding: 10px;
        align-items: flex-start;
      }

      .cp-detail-card,
      .cp-origin-card {
        max-height: calc(100vh - 20px);
        border-radius: 20px;
      }

      .cp-detail-summary,
      .cp-detail-grid {
        grid-template-columns: 1fr;
      }

      .cp-detail-body {
        padding: 14px;
      }

      .cp-action-box {
        grid-template-columns: 1fr;
      }
    }

    /* ── Nova Conta a Pagar ── */
    .cp-nc-card {
      width: min(96vw, 640px) !important;
      max-height: 92vh;
    }

    .cp-nc-body { gap: 0; padding: 0; overflow-y: auto; }

    .cp-nc-field { display: flex; flex-direction: column; gap: 6px; }
    .cp-nc-field__label { font-size: .8rem; font-weight: 600; color: var(--text-muted); }
    .cp-nc-spinner {
      display: flex; flex-direction: column; align-items: stretch;
      border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
      width: fit-content;
    }
    .cp-nc-spin-up, .cp-nc-spin-down {
      border: none; background: var(--surface-2); color: var(--text-muted);
      padding: 6px 16px; cursor: pointer; font-size: .75rem;
      transition: background .1s, color .1s;
    }
    .cp-nc-spin-up:hover, .cp-nc-spin-down:hover { background: var(--primary-soft); color: var(--primary); }
    .cp-nc-spin-val {
      font-size: 1rem; font-weight: 900; font-variant-numeric: tabular-nums;
      color: var(--text); padding: 4px 16px; min-width: 44px; text-align: center;
    }

    .cp-nc-section {
      padding: 18px 22px;
      border-bottom: 1px solid var(--border);
    }
    .cp-nc-section:last-child { border-bottom: none; }

    .cp-nc-section-title {
      font-size: 0.68rem;
      font-weight: 900;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: .08em;
      margin-bottom: 10px;
    }

    /* Agrupador de cells */
    .cp-nc-card-group {
      border: 1px solid var(--border);
      border-radius: 18px;
      overflow: hidden;
      background: var(--surface);
    }

    /* Cell individual */
    .cp-nc-cell {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 13px 16px;
      border-bottom: 1px solid var(--border);
      background: var(--surface);
      transition: background .1s;
    }
    .cp-nc-cell:last-child { border-bottom: none; }
    .cp-nc-cell:focus-within { background: var(--surface-2, rgba(0,0,0,.025)); }

    /* Duas cells em linha */
    .cp-nc-cells-2col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      border-bottom: 1px solid var(--border);
    }
    .cp-nc-cells-2col .cp-nc-cell { border-bottom: none; }
    .cp-nc-cells-2col .cp-nc-cell:first-child { border-right: 1px solid var(--border); }
    .cp-nc-cells-2col--last { border-bottom: none; }

    /* Ícone da cell */
    .cp-nc-cell-ico {
      width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      font-size: 0.88rem;
      background: var(--surface-2); color: var(--text-muted);
    }
    .cp-nc-cell-ico--green { background: rgba(22,163,74,.1); color: #16a34a; }
    .cp-nc-cell-ico--blue  { background: rgba(37,99,235,.1); color: #2563eb; }
    .cp-nc-cell-ico--orange{ background: rgba(217,119,6,.12); color: #c2410c; }

    /* Conteúdo da cell */
    .cp-nc-cell-content {
      flex: 1; min-width: 0;
      display: flex; flex-direction: column; gap: 1px;
    }

    .cp-nc-lbl {
      display: block;
      font-size: 0.67rem;
      font-weight: 900;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: .06em;
    }
    .cp-nc-req { color: var(--danger, #dc2626); }

    /* Input dentro da cell — sem borda, fundo transparente */
    .cp-nc-cell-input {
      border: none !important;
      outline: none !important;
      background: transparent !important;
      padding: 0 !important;
      margin: 0 !important;
      min-height: unset !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      font-size: 0.93rem;
      font-weight: 600;
      color: var(--text);
      width: 100%;
      font-family: inherit;
      -webkit-appearance: none;
      appearance: none;
    }
    .cp-nc-cell-input::placeholder { color: var(--text-muted); font-weight: 500; }
    .cp-nc-cell-input:focus { box-shadow: none !important; border: none !important; outline: none !important; }

    /* Seta customizada no select */
    select.cp-nc-cell-input {
      cursor: pointer;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E") !important;
      background-repeat: no-repeat !important;
      background-position: right 0 center !important;
      padding-right: 16px !important;
    }

    .cp-nc-valor { font-size: 1.2rem !important; font-weight: 800 !important; letter-spacing: -.02em; }

    /* Textarea observação */
    .cp-nc-obs {
      width: 100%; resize: none; font-size: 0.9rem; font-weight: 500;
      color: var(--text); line-height: 1.5;
      background: var(--surface-2); border: 1px solid var(--border);
      border-radius: 14px; padding: 12px 14px; font-family: inherit;
      box-sizing: border-box;
    }
    .cp-nc-obs::placeholder { color: var(--text-muted); }
    .cp-nc-obs:focus { outline: none; border-color: var(--primary); background: var(--surface); }

    /* Recorrência — row único */
    .cp-nc-rec-single {
      display: flex; align-items: center; gap: 14px;
      padding: 14px 16px; width: 100%;
      border: 1px solid var(--border); border-radius: 16px;
      background: var(--surface); cursor: pointer; text-align: left;
      transition: background .12s;
    }
    .cp-nc-rec-single:hover { background: var(--surface-2); }
    .cp-nc-rec-texts { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .cp-nc-rec-label { font-size: .92rem; font-weight: 800; color: var(--text); }
    .cp-nc-rec-summary-txt { font-size: .78rem; color: var(--text-muted); font-weight: 600; }
    .cp-nc-rec-chev { color: var(--text-muted); font-size: .78rem; flex-shrink: 0; }

    .cp-nc-rec-icon {
      width: 36px; height: 36px; border-radius: 10px;
      display: flex; align-items: center; justify-content: center;
      font-size: 0.95rem; flex-shrink: 0;
    }
    .cp-nc-rec-icon--gray  { background: var(--surface-2); color: var(--text-muted); }
    .cp-nc-rec-icon--blue  { background: rgba(37,99,235,.1); color: #2563eb; }
    .cp-nc-rec-icon--green { background: rgba(22,163,74,.1); color: #16a34a; }

    /* Modal de seleção de recorrência */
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

    /* Modal de configuração de parcelamento */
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

    @media (max-width: 600px) {
      .cp-nc-section { padding: 14px 16px; }
      .cp-nc-cells-2col { grid-template-columns: 1fr; }
      .cp-nc-cells-2col .cp-nc-cell:first-child { border-right: none; border-bottom: 1px solid var(--border); }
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
    .lf-pagination__btn:hover:not(:disabled) { background: var(--surface-2); }
    .lf-pagination__btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .lf-pagination__info { font-size: 0.88rem; font-weight: 700; color: var(--text-muted); }
    .lf-pagination__info small { font-weight: 600; font-size: 0.8rem; }

    /* ── Filtros avançados ─────────────────────────────────────────────── */
    .cp-filters-overlay { padding: 20px; background: rgba(15,23,42,.46); backdrop-filter: blur(5px); }
    .cp-filters-modal-card { width: min(980px, 100%); max-height: min(760px, calc(100dvh - 40px)); }
    .cp-filters-modal-body { overflow-y: auto; padding: 22px 24px; }
    .cp-fi-panel-kicker { display:flex; align-items:center; gap:8px; color:var(--text); font-size:.98rem; font-weight:800; }
    .cp-fi-panel-kicker i, .cp-filtros-lbl i { color:var(--primary); }
    .cp-filters-modal-card .modal-card__header p { margin:4px 0 0; color:var(--text-muted); font-size:.84rem; }
    .cp-fi-draft { display:inline-flex; align-items:center; gap:7px; max-width:100%; margin-top:12px; padding:6px 10px; border:1px solid var(--border); border-radius:999px; background:var(--surface-2); color:var(--text-muted); font-size:.75rem; font-weight:700; }
    .cp-fi-draft span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .cp-fi-head-actions { display:flex; align-items:center; gap:10px; }
    .cp-fi-active-count { flex-shrink:0; padding:6px 10px; border:1px solid var(--border); border-radius:999px; background:var(--surface); color:var(--text-muted); font-size:.74rem; font-weight:800; }
    .cp-fi-active-count.is-active { border-color:color-mix(in srgb,var(--primary) 32%,var(--border)); background:var(--primary-soft); color:var(--primary); }
    .cp-fi-sections { display:grid; grid-template-columns:1.25fr 1fr 1fr; gap:12px; }
    .cp-fi-section { display:flex; flex-direction:column; gap:10px; min-width:0; padding:14px; border:1px solid var(--border); border-radius:14px; background:color-mix(in srgb,var(--surface) 86%,var(--surface-2)); }
    .cp-filtros-lbl { display:flex; align-items:center; gap:7px; color:var(--text-muted); font-size:.71rem; font-weight:800; letter-spacing:.06em; text-transform:uppercase; }
    .cp-filtros-lbl--sub { margin-top:4px; }
    .cp-fpills { display:flex; flex-wrap:wrap; gap:7px; }
    .cp-fpill { min-height:36px; padding:6px 12px; border:1px solid var(--border); border-radius:10px; background:var(--surface); color:var(--text); cursor:pointer; font-size:.82rem; font-weight:650; transition:background .15s,border-color .15s,color .15s,box-shadow .15s; }
    .cp-fpill:hover { border-color:var(--primary); background:var(--primary-soft); color:var(--primary); }
    .cp-fpill--active { border-color:var(--primary)!important; background:var(--primary)!important; color:#fff!important; box-shadow:0 5px 12px color-mix(in srgb,var(--primary) 22%,transparent); }
    .cp-fp-custom-dates { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .cp-fp-custom-dates .input, .cp-fi-select { min-height:38px; padding:0 10px; border:1px solid var(--border); border-radius:9px; background:var(--surface); color:var(--text); font:inherit; font-size:.82rem; }
    .cp-fp-custom-dates .input { flex:1; min-width:110px; }
    .cp-fp-custom-dates span { color:var(--text-muted); font-size:.8rem; }
    .cp-fp-custom-dates.hidden { display:none; }
    .cp-fi-select { width:100%; }
    .cp-fi-footer { display:flex; align-items:center; justify-content:flex-end; gap:8px; }
    .cp-fi-footer-note { margin-right:auto; color:var(--text-muted); font-size:.76rem; }
    .cp-fi-footer-note i { margin-right:5px; color:var(--primary); }
    .cp-filters-trigger--active { border-color:color-mix(in srgb,var(--primary) 36%,var(--border))!important; background:var(--primary-soft)!important; color:var(--primary)!important; }
    .cp-filters-badge { display:inline-grid; min-width:18px; height:18px; place-items:center; border-radius:999px; background:var(--primary); color:#fff; font-size:.68rem; font-weight:800; }
    @media (max-width:760px) { .cp-filters-overlay { padding:12px; } .cp-fi-sections { grid-template-columns:1fr; } .cp-fi-footer { flex-wrap:wrap; } .cp-fi-footer-note { width:100%; margin:0 0 4px; } }
    @media (max-width:520px) { .cp-filters-modal-body { padding:16px; } .cp-filters-modal-card .modal-card__header { padding:18px; } .cp-fi-draft { max-width:230px; } .cp-fi-footer .btn { flex:1; justify-content:center; } }

    .cp-alertas-venc {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
      gap: 10px;
      margin-bottom: 16px;
    }
    .cp-alert-insight {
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
    .cp-alert-insight__icon { display:grid; flex:0 0 34px; width:34px; height:34px; place-items:center; border-radius:10px; font-size:.86rem; }
    .cp-alert-insight__content { display:flex; min-width:0; flex:1; flex-direction:column; gap:2px; }
    .cp-alert-insight__eyebrow { color:var(--text-muted); font-size:.72rem; font-weight:800; letter-spacing:.03em; text-transform:uppercase; }
    .cp-alert-insight__content strong { overflow:hidden; color:var(--text); font-size:.93rem; font-variant-numeric:tabular-nums; text-overflow:ellipsis; white-space:nowrap; }
    .cp-alert-insight--danger { border-color:rgba(220,38,38,.18); background:linear-gradient(110deg,var(--danger-soft,rgba(220,38,38,.08)),var(--surface) 68%); }
    .cp-alert-insight--danger .cp-alert-insight__icon { background:rgba(220,38,38,.12); color:#c62828; }
    .cp-alert-insight--danger .cp-alert-insight__content strong { color:#c62828; }
    .cp-alert-insight--warning { border-color:rgba(217,119,6,.18); background:linear-gradient(110deg,var(--warning-soft,rgba(217,119,6,.08)),var(--surface) 68%); }
    .cp-alert-insight--warning .cp-alert-insight__icon { background:rgba(217,119,6,.12); color:#a16207; }
    .cp-alert-insight--info { border-color:rgba(8,145,178,.18); background:linear-gradient(110deg,var(--info-soft,rgba(8,145,178,.08)),var(--surface) 68%); }
    .cp-alert-insight--info .cp-alert-insight__icon { background:rgba(8,145,178,.12); color:#0e7490; }
    .cp-alert-insight__action { display:inline-flex; flex:0 0 auto; align-items:center; gap:6px; padding:7px 9px; border:0; border-radius:8px; background:transparent; color:#b91c1c; cursor:pointer; font:inherit; font-size:.76rem; font-weight:800; }
    .cp-alert-insight__action:hover { background:rgba(220,38,38,.10); }
    .cp-alert-insight__action:focus-visible { outline:2px solid var(--primary); outline-offset:2px; }
    @media (max-width:620px) { .cp-alertas-venc { grid-template-columns:1fr; } .cp-alert-insight { min-height:66px; } }

    /* ── Pagar conta modal (cp-pg-*) ── */
    .cp-pg-body { overflow-y: auto; }
    .cp-pg-section { padding: 16px 20px; }
    .cp-pg-card-group { border: 1px solid var(--border); border-radius: 18px; overflow: hidden; background: var(--surface); }
    .cp-pg-cell { display: flex; align-items: center; gap: 14px; padding: 13px 16px; border-bottom: 1px solid var(--border); background: var(--surface); transition: background .1s; }
    .cp-pg-cell:last-child { border-bottom: none; }
    .cp-pg-cell:focus-within { background: var(--surface-2, rgba(0,0,0,.025)); }
    .cp-pg-cells-2col { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid var(--border); }
    .cp-pg-cells-2col:last-child { border-bottom: none; }
    .cp-pg-cells-2col .cp-pg-cell { border-bottom: none; }
    .cp-pg-cells-2col .cp-pg-cell:first-child { border-right: 1px solid var(--border); }
    .cp-pg-cell-ico { width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 0.88rem; background: var(--surface-2); color: var(--text-muted); }
    .cp-pg-cell-ico--green { background: rgba(22,163,74,.1); color: #16a34a; }
    .cp-pg-cell-ico--blue { background: rgba(37,99,235,.1); color: #2563eb; }
    .cp-pg-cell-content { flex: 1; min-width: 0; }
    .cp-pg-lbl { display: block; font-size: 0.67rem; font-weight: 900; color: var(--text-muted); text-transform: uppercase; letter-spacing: .06em; margin-bottom: 2px; }
    .cp-pg-cell-input { border: none !important; outline: none !important; background: transparent !important; padding: 0 !important; font-size: 0.93rem; font-weight: 600; color: var(--text); width: 100%; font-family: inherit; -webkit-appearance: none; appearance: none; }
    select.cp-pg-cell-input { cursor: pointer; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%23888' d='M6 8L1 3h10z'/%3E%3C/svg%3E"); background-repeat: no-repeat !important; background-position: right 0 center !important; padding-right: 16px !important; }
    .cp-pg-valor { font-size: 1.2rem !important; font-weight: 800 !important; }
    /* ── Autocomplete fornecedor (modal nova conta) ── */
    .cp-nc-combo-drop { display: none; position: fixed; z-index: 10001; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,.12); max-height: 220px; overflow-y: auto; }
    .cp-nc-combo-opt { padding: 10px 16px; cursor: pointer; font-size: .88rem; font-weight: 600; color: var(--text); border-bottom: 1px solid var(--border); transition: background .1s; }
    .cp-nc-combo-opt:last-child { border-bottom: none; }
    .cp-nc-combo-opt:hover, .cp-nc-combo-opt--sel { background: var(--surface-2); }
    .cp-nc-combo-opt--sel { color: var(--primary, #2563eb); }
    @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .cp-nc-combo-drop { box-shadow: 0 8px 32px rgba(0,0,0,.45); } }
    :root[data-theme="dark"] .cp-nc-combo-drop { box-shadow: 0 8px 32px rgba(0,0,0,.45); }
  `;

  document.head.appendChild(style);
}
