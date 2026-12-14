import api from './api.js';
import { novoIdOperacao } from './utils.js';
import { getAuth } from './auth.js';
import { showToast, confirmarAcao } from './feedback.js';
import * as PdvOffline from './pdvOffline.js';

const PDVModule = {
  state: {
    initialized: false,
    empresa: null,
    clientes: [],
    clientesCarregados: false,
    clientesLoading: null,
    produtos: [],
    produtosFiltrados: [],
    _categoriaAtiva: '',
    carrinho: [],
    clienteId: '',
    clienteNome: '',
    desconto: 0,
    acrescimo: 0,
    observacao: '',
    salvando: false,
    pagamentos: [{ forma: 'Dinheiro', valor: 0, parcelas: 1, vencimento: '' }],
    activeTab: 'produtos',
    gradeModalProduto: null,
    gradesDisponiveis: [],
    _gradeReqId: 0,
    _recalcReqId: 0,
    _pixCleanup: null,
    _salOrc: false,
    _vendasEmEspera: [],
    _fidelidade: { pontosDisponiveis: 0, valorPorPonto: 0, minimoResgate: 0, pontosAplicados: 0, _reqId: 0 },
    _ultimoRecibo: null
  },

  init() {
    this._eventsBound = false;
    // _keyboardBound e _offlineBound NÃO são resetados: listeners no document são registrados uma única vez
    this.state.carrinho = [];
    this.state._categoriaAtiva = '';
    this.state.clientes = [];
    this.state.clientesCarregados = false;
    this.state.clientesLoading = null;
    this.state.produtos = [];
    this.state.produtosFiltrados = [];
    this.state.pagamentos = [{ forma: 'Dinheiro', valor: 0, parcelas: 1, vencimento: '' }];
    this.state.salvando = false;
    this.state.activeTab = 'produtos';
    this.state.gradeModalProduto = null;
    this.state.gradesDisponiveis = [];
    this.state.clienteId = '';
    this.state.clienteNome = '';
    this.state.desconto = 0;
    this.state.acrescimo = 0;
    this.state.observacao = '';
    this.resolveEmpresa();
    this._caixaOffline = null;
    this._chavePendencia = `lf_pdv_confirmacao:${api.getEmpresaId()}:${getAuth()?.user?.id || getAuth()?.user?.usuario}`;
    this._pendencia = JSON.parse(sessionStorage.getItem(this._chavePendencia) || 'null');
    if (this._pendencia) Object.assign(this.state, this._pendencia.carrinhoOriginal);
    this._carregarVendasEmEspera();
    this.initClienteChannel();
    this.render();
    this.cache();
    this.renderEsperaBadge();
    this.bindLocalEvents();
    document.getElementById('pdvConferirVenda')?.addEventListener('click', () => this.finalizarVenda());
    this.bindOfflineEvents();
    this.exibirPendencia();
  },

  resolveEmpresa() {
    const auth = getAuth();
    this.state.empresa = auth?.empresa?.nome || auth?.user?.empresa || 'LF ERP';
    PdvOffline.setEmpresaId(api.getEmpresaId());
  },

  cache() {
    this.el = {
      container: document.getElementById('pdvContainer'),
      clienteSelect: document.getElementById('pdvCliente'),
      clienteBusca: document.getElementById('pdvClienteBusca'),
      clienteDropdown: document.getElementById('pdvClienteDropdown'),
      clienteNomeInfo: document.getElementById('pdvClienteNomeInfo'),
      buscaProduto: document.getElementById('pdvBuscaProduto'),
      listaProdutos: document.getElementById('pdvListaProdutos'),
      carrinhoBody: document.getElementById('pdvCarrinhoBody'),
      emptyCarrinho: document.getElementById('pdvCarrinhoEmpty'),
      pagamentosLista: document.getElementById('pdvPagamentosLista'),
      splitRestante: document.getElementById('pdvSplitRestante'),
      addPagamentoBtn: document.getElementById('pdvAddPagamentoBtn'),
      desconto: document.getElementById('pdvDesconto'),
      acrescimo: document.getElementById('pdvAcrescimo'),
      observacao: document.getElementById('pdvObservacao'),
      subtotal: document.getElementById('pdvSubtotal'),
      total: document.getElementById('pdvTotal'),
      totalItens: document.getElementById('pdvTotalItens'),
      formFeedback: document.getElementById('pdvFormFeedback'),
      finalizarBtn: document.getElementById('pdvFinalizarBtn'),
      limparBtn: document.getElementById('pdvLimparBtn'),
      atualizarBtn: document.getElementById('pdvAtualizarBtn')
    };
  },

  bindLocalEvents() {
    if (this._eventsBound) return;
    this._eventsBound = true;
    this.cache();

    this.el.buscaProduto?.addEventListener('input', (event) => {
      clearTimeout(this._buscaTimer);
      this._buscaTimer = setTimeout(() => this.filterProdutos(event.target.value), 250);
    });

    this.el.desconto?.addEventListener('input', (event) => {
      this.state.desconto = this.parseMoneyInput(event.target.value);
      // Edição manual do desconto invalida um resgate de pontos já aplicado
      // (o valor não corresponde mais à quantidade de pontos reservada).
      if (this.state._fidelidade.pontosAplicados > 0) {
        this.state._fidelidade.pontosAplicados = 0;
        this.renderFidelidadeBox();
      }
      this.renderResumo();
    });

    this.el.acrescimo?.addEventListener('input', (event) => {
      this.state.acrescimo = this.parseMoneyInput(event.target.value);
      this.renderResumo();
    });

    this.el.observacao?.addEventListener('input', (event) => {
      this.state.observacao = event.target.value || '';
    });

    // Autocomplete de cliente
    this.el.clienteBusca?.addEventListener('input', async () => {
      const term = this.el.clienteBusca.value.trim();
      if (!term) { this.limparCliente(); this.renderClienteDropdown([]); return; }
      try {
        await this.carregarClientesSobDemanda();
      } catch (error) {
        showToast('Não foi possível carregar os clientes agora.', 'error');
        return;
      }
      this.renderClienteDropdown(this.filterClientes(term));
    });
    this.el.clienteBusca?.addEventListener('blur', () => {
      setTimeout(() => this.renderClienteDropdown([]), 200);
    });
    this.el.clienteBusca?.addEventListener('focus', async () => {
      const term = this.el.clienteBusca.value.trim();
      if (!term) return;
      try {
        await this.carregarClientesSobDemanda();
        this.renderClienteDropdown(this.filterClientes(term));
      } catch (error) {
        showToast('Não foi possível carregar os clientes agora.', 'error');
      }
    });

    // â”€â”€ Split de pagamento — delegação de eventos â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    document.getElementById('pdvAddPagamentoBtn')?.addEventListener('click', () => {
      this.addPagamento();
    });

    document.getElementById('pdvPagamentosLista')?.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.idx);
      if (isNaN(idx)) return;

      if (e.target.classList.contains('pdv-split-forma')) {
        this.state.pagamentos[idx].forma = e.target.value;
        this.renderPagamentos();
      } else if (e.target.classList.contains('pdv-split-parcelas')) {
        this.state.pagamentos[idx].parcelas = Math.max(1, Number(e.target.value) || 1);
      } else if (e.target.classList.contains('pdv-split-vencimento')) {
        this.state.pagamentos[idx].vencimento = e.target.value || '';
      }
    });

    document.getElementById('pdvPagamentosLista')?.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.idx);
      if (isNaN(idx)) return;

      if (e.target.classList.contains('pdv-split-valor')) {
        this.state.pagamentos[idx].valor = this.parseMoneyInput(e.target.value);
        this.renderSplitRestante();
      }
    });

    document.getElementById('pdvPagamentosLista')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.pdv-split-remove');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      if (isNaN(idx)) return;
      this.removePagamento(idx);
    });

    // Resumo rápido no rodapé: cliente e forma de pagamento sem trocar de aba
    document.getElementById('pdvResumoCliente')?.addEventListener('click', () => {
      this.switchTab('cliente');
      this.cache();
      this.el.clienteBusca?.focus();
    });

    // â”€â”€ Eventos do modal de grade â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    if (!this._gradeModalBound) {
      this._gradeModalBound = true;

      document.getElementById('pdvGradeModalClose')?.addEventListener('click', () => {
        this.closeGradeSelector();
      });

      document.getElementById('pdvGradeModal')?.addEventListener('click', (e) => {
        if (e.target === document.getElementById('pdvGradeModal')) this.closeGradeSelector();
      });

      document.getElementById('pdvGradeGrid')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pdv-grade-id]');
        if (!btn) return;
        const gradeId  = Number(btn.dataset.pdvGradeId);
        const estoque  = Number(btn.dataset.estoque);
        const preco    = Number(btn.dataset.preco) || null;
        const atrib1   = btn.dataset.atrib1;
        const atrib2   = btn.dataset.atrib2 || '';
        if (estoque <= 0) { showToast('Variação sem estoque.', 'error'); return; }
        this.selectGrade(gradeId, atrib1, atrib2, estoque, preco);
      });
    }

    // â”€â”€ Abas mobile â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    document.getElementById('pdvTabs')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn) return;
      await this.switchTab(btn.dataset.tab);
    });

    document.getElementById('pdvAbrirCaixa')?.addEventListener('click', () => {
      const link = document.querySelector('.nav-subitem[data-view="caixa"]');
      if (link && link.style.display !== 'none') link.click();
    });

    document.getElementById('pdvNovaVendaBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.resetVenda();
    });

    document.getElementById('pdvIrProdutosBtn')?.addEventListener('click', () => {
      this.switchTab('produtos');
      this.cache();
      this.el.buscaProduto?.focus();
    });

    document.getElementById('pdvPausarBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.pausarVenda();
    });

    document.getElementById('pdvEsperaBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const dd = document.getElementById('pdvEsperaDropdown');
      if (!dd) return;
      if (dd.classList.contains('hidden')) {
        this.renderEsperaDropdown();
        dd.classList.remove('hidden');
      } else {
        dd.classList.add('hidden');
      }
    });

    document.getElementById('pdvMaisBtn')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const dd = document.getElementById('pdvMaisDropdown');
      const btn = document.getElementById('pdvMaisBtn');
      if (!dd) return;
      const abrir = dd.classList.contains('hidden');
      dd.classList.toggle('hidden', !abrir);
      btn?.setAttribute('aria-expanded', String(abrir));
    });

    // Fecha o menu "Mais" ao clicar em qualquer item dentro dele
    document.getElementById('pdvMaisDropdown')?.addEventListener('click', () => {
      document.getElementById('pdvMaisDropdown')?.classList.add('hidden');
      document.getElementById('pdvMaisBtn')?.setAttribute('aria-expanded', 'false');
    });

    document.getElementById('pdvEsperaDropdown')?.addEventListener('click', (e) => {
      const retomarBtn = e.target.closest('[data-retomar-id]');
      if (retomarBtn) {
        this.retomarVendaEmEspera(Number(retomarBtn.dataset.retomarId));
        return;
      }
      const descartarBtn = e.target.closest('[data-descartar-id]');
      if (descartarBtn) {
        e.stopPropagation();
        this.descartarVendaEmEspera(Number(descartarBtn.dataset.descartarId));
      }
    });

    // Fecha os dropdowns do header (Em espera, Mais) ao clicar fora deles.
    // Anexado ao document (não recriado pelo render), por isso precisa de
    // guarda própria — mesma necessidade do listener de teclado logo abaixo
    // (_keyboardBound).
    if (!this._esperaClickBound) {
      this._esperaClickBound = true;
      document.addEventListener('click', (e) => {
        const esperaWrap = document.getElementById('pdvEsperaWrap');
        const esperaDd = document.getElementById('pdvEsperaDropdown');
        if (esperaWrap && esperaDd && !esperaDd.classList.contains('hidden') && !esperaWrap.contains(e.target)) {
          esperaDd.classList.add('hidden');
        }

        const maisWrap = document.getElementById('pdvMaisWrap');
        const maisDd = document.getElementById('pdvMaisDropdown');
        if (maisWrap && maisDd && !maisDd.classList.contains('hidden') && !maisWrap.contains(e.target)) {
          maisDd.classList.add('hidden');
          document.getElementById('pdvMaisBtn')?.setAttribute('aria-expanded', 'false');
        }
      });
    }

    document.getElementById('pdvNovoClienteBtn')?.addEventListener('click', () => {
      this.abrirNovoClienteModal();
    });

    document.getElementById('pdvFidelidadeBox')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="pdv-fidelidade-usar"]')) {
        this.aplicarPontosFidelidade();
      } else if (e.target.closest('[data-action="pdv-fidelidade-remover"]')) {
        this.removerPontosFidelidade();
      }
    });

    document.getElementById('pdvCobrarOSBtn')?.addEventListener('click', () => {
      this.abrirCobrarOS();
    });

    document.getElementById('pdvDevolucaoBtn')?.addEventListener('click', () => {
      this.abrirDevolucao();
    });

    this.el.atualizarBtn?.addEventListener('click', async (event) => {
      event.preventDefault();
      await this.load();
    });

    document.getElementById('pdvTelaClienteBtn')?.addEventListener('click', (event) => {
      event.preventDefault();
      this.abrirTelaCliente();
    });

    document.getElementById('pdvImprimirReciboBtn')?.addEventListener('click', (event) => {
      event.preventDefault();
      if (this.state._ultimoRecibo) this.imprimirRecibo(this.state._ultimoRecibo);
    });

    this.el.limparBtn?.addEventListener('click', async (event) => {
      event.preventDefault();
      if (this.state.carrinho.length > 0 && !(await confirmarAcao('Excluir venda e limpar o carrinho?', 'Excluir', 'danger'))) return;
      this.resetVenda();
    });

    document.getElementById('pdvSalvarOrcamentoBtn')?.addEventListener('click', async (event) => {
      event.preventDefault();
      await this.salvarOrcamento();
    });

    this.el.finalizarBtn?.addEventListener('click', async (event) => {
      event.preventDefault();
      await this.finalizarVenda();
    });

    this.el.listaProdutos?.addEventListener('change', (event) => {
      if (!event.target.matches('[data-mais-categorias]') || !event.target.value) return;
      this.state._categoriaAtiva = event.target.value;
      this.filterProdutos('');
      this.el.listaProdutos.querySelector('.pdv-cat-chip--active')?.focus();
    });

    this.el.listaProdutos?.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-categoria]');
      if (chip) {
        event.preventDefault();
        this.state._categoriaAtiva = chip.dataset.categoria;
        this.filterProdutos('');
        return;
      }

      const button = event.target.closest("[data-action='pdv-add-produto']");
      if (!button) return;

      event.preventDefault();
      const id = Number(button.dataset.id);
      this.addProduto(id);
    });

    this.el.carrinhoBody?.addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button) return;

      event.preventDefault();

      if (button.dataset.action === 'pdv-remove-item') {
        const index = Number(button.dataset.index);
        this.removeItem(index);
        return;
      }

      if (button.dataset.action === 'pdv-qty-minus') {
        const index = Number(button.dataset.index);
        this.updateQuantidade(index, -1);
        return;
      }

      if (button.dataset.action === 'pdv-qty-plus') {
        const index = Number(button.dataset.index);
        this.updateQuantidade(index, 1);
      }
    });

    this.el.carrinhoBody?.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.index);
      if (isNaN(idx) || !this.state.carrinho[idx]) return;
      if (e.target.classList.contains('pdv-item-desc')) {
        this.state.carrinho[idx].desconto_pct = Math.min(100, Math.max(0, Number(e.target.value) || 0));
        this.renderResumo();
      } else if (e.target.classList.contains('pdv-item-preco')) {
        this.state.carrinho[idx].preco_unitario = parseFloat(String(e.target.value).replace(',', '.')) || 0;
        this.renderResumo();
      }
    });

    this.el.carrinhoBody?.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.index);
      if (isNaN(idx) || !this.state.carrinho[idx]) return;
      if (e.target.classList.contains('pdv-item-desc')) {
        const val = Math.min(100, Math.max(0, Number(e.target.value) || 0));
        e.target.value = val || '';
        this.state.carrinho[idx].desconto_pct = val;
        this.renderCarrinho();
        this.renderResumo();
      } else if (e.target.classList.contains('pdv-item-preco')) {
        const preco = parseFloat(String(e.target.value).replace(',', '.')) || 0;
        this.state.carrinho[idx].preco_unitario = preco;
        e.target.value = preco.toFixed(2).replace('.', ',');
        this.renderCarrinho();
        this.renderResumo();
      }
    });

    this.bindKeyboardShortcuts();
  },

  bindKeyboardShortcuts() {
    if (this._keyboardBound) return;
    this._keyboardBound = true;

    document.addEventListener('keydown', (e) => {
      // Só ativa quando o PDV está visível
      const container = document.getElementById('pdvContainer');
      if (!container || !container.offsetParent || this.state.salvando || this._pendencia) return;

      const tag      = document.activeElement?.tagName?.toLowerCase();
      const inInput  = ['input', 'textarea', 'select'].includes(tag);
      const inBusca  = document.activeElement === this.el.buscaProduto;

      // F2 — focar campo de busca de produto
      // Alt+Z — aba Produto / Alt+C — aba Cliente / Alt+B — aba Pagamento
      if (e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        this.switchTab('produtos');
        this.el.buscaProduto?.focus();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        this.switchTab('cliente');
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        this.switchTab('pagamento');
        return;
      }

      // Alt+N — nova venda
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        this.resetVenda();
        return;
      }

      // Alt+S — finalizar venda
      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!this.state.salvando && this.state.carrinho.length > 0) {
          this.finalizarVenda();
        }
        return;
      }

      // Alt+Q — excluir/limpar venda
      if (e.altKey && e.key.toLowerCase() === 'q') {
        e.preventDefault();
        if (this.state.carrinho.length > 0) this.resetVenda();
        return;
      }

      // Alt+P — colocar venda atual em espera
      if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        this.pausarVenda();
        return;
      }

      // F2 — focar campo de busca de produto
      if (e.key === 'F2') {
        e.preventDefault();
        this.switchTab('produtos');
        this.el.buscaProduto?.focus();
        this.el.buscaProduto?.select();
        return;
      }

      // / — focar busca se não estiver em nenhum input
      if (e.key === '/' && !inInput) {
        e.preventDefault();
        this.el.buscaProduto?.focus();
        this.el.buscaProduto?.select();
        return;
      }

      // F9 — finalizar venda
      if (e.key === 'F9') {
        e.preventDefault();
        if (!this.state.salvando && this.state.carrinho.length > 0) {
          this.finalizarVenda();
        }
        return;
      }

      // F8 — limpar venda
      if (e.key === 'F8') {
        e.preventDefault();
        if (this.state.carrinho.length > 0) this.resetVenda();
        return;
      }

      // Escape — fecha modal de grade, ou limpa o campo de busca
      if (e.key === 'Escape') {
        const gradeModal = document.getElementById('pdvGradeModal');
        if (gradeModal && !gradeModal.classList.contains('hidden')) {
          this.closeGradeSelector();
          return;
        }
        if (inBusca) {
          this.el.buscaProduto.value = '';
          this.filterProdutos('');
        }
        return;
      }

      // Enter na busca — adiciona o primeiro produto visível e limpa a busca
      if (e.key === 'Enter' && inBusca) {
        e.preventDefault();
        const primeiroBtn = this.el.listaProdutos
          ?.querySelector("[data-action='pdv-add-produto']");
        if (primeiroBtn) {
          this.addProduto(Number(primeiroBtn.dataset.id));
          this.el.buscaProduto.value = '';
          this.filterProdutos('');
          this.el.buscaProduto.focus();
        }
        return;
      }

      // + / = — aumentar quantidade do Ãºltimo item do carrinho
      if (!inInput && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        if (this.state.carrinho.length > 0) {
          this.updateQuantidade(this.state.carrinho.length - 1, 1);
        }
        return;
      }

      // - — diminuir quantidade do Ãºltimo item do carrinho
      if (!inInput && e.key === '-') {
        e.preventDefault();
        if (this.state.carrinho.length > 0) {
          this.updateQuantidade(this.state.carrinho.length - 1, -1);
        }
        return;
      }

      // Delete — remover Ãºltimo item do carrinho
      if (!inInput && e.key === 'Delete') {
        e.preventDefault();
        if (this.state.carrinho.length > 0) {
          this.removeItem(this.state.carrinho.length - 1);
        }
        return;
      }
    });
  },

  async load() {
    this.resolveEmpresa();
    this.cache();

    if (!this.state.empresa) {
      this.setFeedback('Empresa não identificada para carregar o PDV.', 'error');
      return;
    }

    const isOnline = navigator.onLine;
    this.updateOfflineIndicator(isOnline);
    this.carregarStatusCaixa();
    this.setLoading(true);
    this.setFeedback('Carregando dados do PDV...', 'info');

    try {
      if (isOnline) {
        const [produtos] = await Promise.all([
          this.fetchProdutos(),
          this.syncPendentesIfOnline().catch(() => {})
        ]);
        this.state.produtos = Array.isArray(produtos) ? produtos : [];
        PdvOffline.salvarProdutos(this.state.produtos).catch(() => {});
        this.carregarResumoDoDia(); // fire-and-forget: não deve atrasar a carga do PDV
      } else {
        const produtos = await PdvOffline.getProdutos();
        this.state.produtos = produtos;
      }

      this.renderClientes();
      this.filterProdutos('');
      this.renderCarrinho();
      this.renderResumo();

      if (!isOnline) {
        const pendentes = await PdvOffline.contarVendasPendentes();
        if (!this.state.produtos.length) {
          this.setFeedback('Sem conexão e sem dados em cache. Aguarde a conexão.', 'error');
        } else {
          const msg = pendentes > 0
            ? `Offline — ${this.state.produtos.length} produto(s) em cache. ${pendentes} venda(s) aguardando sincronização.`
            : `Offline — ${this.state.produtos.length} produto(s) em cache.`;
          this.setFeedback(msg, 'warning');
        }
      } else {
        this.setFeedback('', 'info');
      }
    } catch (error) {
      console.error('Erro ao carregar PDV:', error);

      if (!navigator.onLine) {
        try {
          this.state.produtos = await PdvOffline.getProdutos();
          this.state.produtosFiltrados = [...this.state.produtos];
          this.renderClientes();
          this.renderProdutos();
          this.renderCarrinho();
          this.renderResumo();
          this.setFeedback(`Sem conexão — usando ${this.state.produtos.length} produto(s) do cache.`, 'warning');
          return;
        } catch { /* sem cache */ }
      }

      this.state.clientes = [];
      this.state.produtos = [];
      this.state.produtosFiltrados = [];
      this.renderClientes();
      this.renderProdutos();
      this.renderCarrinho();
      this.renderResumo();
      const message = this.buildFriendlyError(error);
      this.setFeedback(message, 'error');
      showToast(message, 'error');
    } finally {
      this.setLoading(false);
    }
  },

  async carregarStatusCaixa() {
    const badge = document.getElementById('pdvCaixaStatus');
    const operador = document.getElementById('pdvCaixaOperador');
    if (!badge || !operador) return;
    const empresaId = api.getEmpresaId();
    const requestId = this._caixaStatusReqId = (this._caixaStatusReqId || 0) + 1;
    const atualizar = (status, texto, detalhe) => {
      if (requestId !== this._caixaStatusReqId || empresaId !== api.getEmpresaId()
        || badge !== document.getElementById('pdvCaixaStatus')) return;
      if (status === 'open') this._caixaOffline = { empresaId, dia: this.today() };
      if (status === 'closed' || (status === 'unknown' && navigator.onLine)) this._caixaOffline = null;
      badge.dataset.status = status;
      badge.textContent = texto;
      operador.textContent = detalhe;
      const abrir = document.getElementById('pdvAbrirCaixa');
      if (abrir) {
        const link = document.querySelector('.nav-subitem[data-view="caixa"]');
        abrir.classList.toggle('hidden', status !== 'closed' || !link || link.style.display === 'none');
        if (status === 'open' && document.activeElement === document.body && window.matchMedia('(pointer: fine)').matches) {
          this.el?.buscaProduto?.focus({ preventScroll: true });
        }
      }
      this.atualizarFinalizacao();
    };
    atualizar('loading', 'Consultando caixa', 'Verificando a sessão atual');
    if (!navigator.onLine) {
      if (this.podeEnfileirarOffline()) atualizar('offline', 'Caixa em modo offline', 'Vendas ficarão na fila deste dispositivo');
      else atualizar('unknown', 'Caixa não verificado', 'Sem conexão para consultar');
      return;
    }
    try {
      const data = await api.getCaixaSessaoAtiva();
      const sessao = data?.sessao;
      if (sessao) {
        atualizar('open', 'Caixa aberto', sessao.usuario_nome ? `Aberto por ${sessao.usuario_nome}` : 'Sessão de caixa ativa');
      } else {
        atualizar('closed', 'Caixa fechado', 'Abra o caixa no módulo Caixa');
      }
    } catch {
      atualizar('unknown', 'Caixa não verificado', 'Use Atualizar dados para tentar novamente');
    }
  },

  render() {
    const container = document.getElementById('pdvContainer');
    if (!container) return;

    container.innerHTML = `
      <div id="pdvConfirmacaoPendente" class="module-card hidden" role="status">
        <p>Uma venda aguarda confirmação do servidor. Confira o resultado antes de iniciar outra venda.</p>
        <button type="button" class="btn btn-primary" id="pdvConferirVenda">Conferir venda pendente</button>
      </div>
      <div class="pdv-v2">

        <!-- ── Cabeçalho ─────────────────────────────────────────────────── -->
        <header class="pdv-v2__header">
          <div class="pdv-v2__header-left">
            <div class="pdv-v2__sale-context">
              <span><i class="fa-solid fa-cash-register"></i> Venda atual</span>
              <small id="pdvCaixaOperador">Verificando a sessão atual</small>
            </div>
            <span class="pdv-cash-status" id="pdvCaixaStatus" data-status="loading" role="status">Consultando caixa</span>
            <button type="button" class="btn btn-primary hidden" id="pdvAbrirCaixa">Abrir caixa</button>
            <span id="pdvOfflineIndicator" class="pdv-offline-badge hidden">
              <i class="fa-solid fa-wifi-slash"></i> Offline
            </span>
            <div class="pdv-resumo-dia hidden" id="pdvResumoDia" title="Vendas de hoje"></div>
            <div class="module-feedback pdv-v2__feedback" id="pdvFormFeedback"></div>
            <button type="button" class="btn btn-light btn-sm hidden" id="pdvImprimirReciboBtn">
              <i class="fa-solid fa-print"></i> Imprimir recibo
            </button>
          </div>
          <div class="pdv-v2__header-right">
            <div class="pdv-mais-wrap" id="pdvMaisWrap">
              <button type="button" class="btn btn-light btn-sm" id="pdvMaisBtn" aria-expanded="false">
                <i class="fa-solid fa-ellipsis"></i> Mais
              </button>
              <div class="pdv-mais-dropdown hidden" id="pdvMaisDropdown">
                <button type="button" class="pdv-mais-item" id="pdvDevolucaoBtn">
                  <i class="fa-solid fa-rotate-left"></i> Devolução
                </button>
                <button type="button" class="pdv-mais-item" id="pdvCobrarOSBtn">
                  <i class="fa-solid fa-screwdriver-wrench"></i> Cobrar OS
                </button>
              </div>
            </div>
            <button type="button" class="btn btn-light btn-sm" id="pdvSalvarOrcamentoBtn" title="Salvar os itens como orçamento">
              <i class="fa-solid fa-file-lines"></i> Orçamento
            </button>
            <div class="pdv-espera-wrap" id="pdvEsperaWrap">
              <button type="button" class="btn btn-light btn-icon" id="pdvEsperaBtn" title="Retomar vendas em espera" aria-label="Retomar vendas em espera">
                <i class="fa-solid fa-clock-rotate-left"></i>
                <span class="pdv-wait-label">Retomar</span>
                <span class="pdv-espera-badge hidden" id="pdvEsperaBadge">0</span>
              </button>
              <div class="pdv-espera-dropdown hidden" id="pdvEsperaDropdown"></div>
            </div>
            <button type="button" class="btn btn-light" id="pdvNovaVendaBtn">
              <i class="fa-solid fa-plus"></i> Nova venda
            </button>
            <button type="button" class="btn btn-light btn-icon" id="pdvTelaClienteBtn" title="Abrir tela do cliente (2ª janela/monitor)" aria-label="Abrir tela do cliente (2ª janela/monitor)">
              <i class="fa-solid fa-tv"></i>
            </button>
            <button type="button" class="btn btn-light btn-icon" id="pdvAtualizarBtn" title="Atualizar dados" aria-label="Atualizar dados">
              <i class="fa-solid fa-rotate"></i>
            </button>
          </div>
        </header>

        <!-- ── Corpo principal ───────────────────────────────────────────── -->
        <div class="pdv-v2__body">

          <!-- Painel esquerdo: Tabs + conteúdo -->
          <div class="pdv-v2__left">

            <!-- Tabs -->
            <div class="pdv-v2__tabs" id="pdvTabs">
              <button type="button" class="pdv-v2__tab pdv-v2__tab--active" data-tab="produtos"><i class="fa-solid fa-box"></i> Produtos</button>
              <button type="button" class="pdv-v2__tab" data-tab="cliente"><i class="fa-solid fa-user"></i> Cliente e pagamento</button>
            </div>

            <!-- Painel: Produto -->
            <div class="pdv-v2__panel pdv-v2__panel--active pdv-panel--active" data-pdv-panel="produtos">
              <label class="pdv-search-label" for="pdvBuscaProduto">Encontre um produto <span>Nome, código ou leitor de barras</span></label>
              <div class="pdv-v2__search-wrap">
                <i class="fa-solid fa-magnifying-glass pdv-v2__search-icon"></i>
                <input type="text" id="pdvBuscaProduto" class="pdv-v2__search-input"
                  inputmode="search" autocomplete="off"
                  placeholder="Pesquise por código, descrição ou código de barras" />
                <div class="pdv-v2__shortcuts-hint">
                  <i class="fa-solid fa-keyboard"></i>
                  <div class="pdv-v2__shortcuts-tooltip">
                    <span><kbd>Enter</kbd> Adicionar produto</span>
                    <span><kbd>Alt+Z</kbd> Aba Produto</span>
                    <span><kbd>Alt+C</kbd> Cliente</span>
                    <span><kbd>Alt+B</kbd> Pagamento</span>
                    <span><kbd>Alt+N</kbd> Nova venda</span>
                    <span><kbd>Alt+S</kbd> Finalizar venda</span>
                    <span><kbd>Alt+Q</kbd> Excluir venda</span>
                    <span><kbd>Alt+P</kbd> Em espera</span>
                    <span><kbd>F2</kbd> Focar busca</span>
                    <span><kbd>Esc</kbd> Limpar busca</span>
                  </div>
                </div>
              </div>
              <div class="pdv-products__list" id="pdvListaProdutos"></div>
            </div>

            <!-- Painel: Cliente -->
            <div class="pdv-v2__panel" data-pdv-panel="cliente">
              <div class="form-field pdv-v2__form-section pdv-v2__form-section--cliente" style="margin-bottom:14px">
                <label><i class="fa-solid fa-user"></i> Cliente <span>opcional</span></label>
                <div style="display:flex;gap:6px;align-items:flex-start">
                  <div style="position:relative;flex:1">
                    <input type="text" id="pdvClienteBusca" class="pdv-v2__search-input" autocomplete="off"
                      placeholder="Buscar pelo nome — ou deixar vazio para consumidor sem cadastro">
                    <input type="hidden" id="pdvCliente" value="">
                    <div id="pdvClienteDropdown" style="display:none;position:absolute;left:0;right:0;top:calc(100% + 2px);z-index:200;background:var(--surface);border:1px solid var(--border);border-radius:10px;max-height:220px;overflow-y:auto;box-shadow:0 8px 24px rgba(0,0,0,.12)"></div>
                  </div>
                  <button type="button" class="btn btn-light btn-sm" id="pdvNovoClienteBtn" style="white-space:nowrap;height:40px" title="Cadastrar novo cliente">
                    <i class="fa-solid fa-user-plus"></i> Novo
                  </button>
                </div>
                <small class="pdv-helper" id="pdvClienteNomeInfo">Nenhum cliente selecionado.</small>
                <div id="pdvFidelidadeBox" class="pdv-fidelidade-box hidden"></div>
              </div>

              <!-- Seção: Pagamento — logo após o cliente, é o que mais se usa nesta aba -->
              <div id="pdvSecaoPagamento" class="pdv-v2__secao-pagamento pdv-v2__form-section" style="margin-top:0">
              <div class="form-field">
                <label><i class="fa-solid fa-wallet"></i> Formas de pagamento</label>
                <div id="pdvPagamentosLista" class="pdv-split-lista"></div>
                <div class="pdv-split-footer" style="margin-top:10px">
                  <span id="pdvSplitRestante" class="pdv-split-restante"></span>
                  <button type="button" class="btn btn-light btn-sm" id="pdvAddPagamentoBtn">
                    <i class="fa-solid fa-plus"></i> Adicionar forma
                  </button>
                </div>
              </div>
              <div class="pdv-v2__pay-summary">
                <span>Subtotal <strong id="pdvSubtotal">R$ 0,00</strong></span>
                <span class="pdv-v2__pay-summary-sep">·</span>
                <span><strong id="pdvTotalItens">0</strong> item(ns)</span>
              </div>
              </div>

              <!-- Desconto/acréscimo/observação: usados ocasionalmente, ficam por último -->
              <div class="pdv-v2__adjustments" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:16px;margin-bottom:14px">
                <div class="form-field">
                  <label for="pdvDesconto">Desconto (R$)</label>
                  <input type="number" min="0" step="0.01" id="pdvDesconto" value="0" inputmode="decimal" />
                </div>
                <div class="form-field">
                  <label for="pdvAcrescimo">Acréscimo (R$)</label>
                  <input type="number" min="0" step="0.01" id="pdvAcrescimo" value="0" inputmode="decimal" />
                </div>
              </div>
              <div class="form-field pdv-v2__notes">
                <label for="pdvObservacao">Observação</label>
                <textarea id="pdvObservacao" rows="2"
                  placeholder="Informações adicionais da venda"></textarea>
              </div>
            </div>
          </div>

          <!-- Painel direito: Carrinho -->
          <div class="pdv-v2__right">
            <div class="pdv-v2__cart-header">
              <div>
                <span class="pdv-v2__eyebrow">Venda em andamento</span>
                <h3><i class="fa-solid fa-bag-shopping"></i> Carrinho</h3>
              </div>
              <span class="pdv-v2__cart-count" id="pdvCartCount">0 itens</span>
            </div>
            <!-- Estado vazio -->
            <div class="pdv-v2__cart-empty" id="pdvCarrinhoEmpty">
              <span class="pdv-v2__empty-icon"><i class="fa-solid fa-bag-shopping"></i></span>
              <p>Carrinho vazio</p>
              <small>Busque, leia o código de barras ou selecione um produto para começar.</small>
              <button type="button" class="btn btn-light btn-sm" id="pdvIrProdutosBtn"><i class="fa-solid fa-magnifying-glass"></i> Buscar produtos</button>
            </div>

            <!-- Tabela de itens -->
            <div class="pdv-v2__cart-wrap">
              <div class="table-wrapper" style="border-radius:14px">
                <table class="data-table pdv-table">
                  <thead>
                    <tr>
                      <th>Produto</th>
                      <th style="width:110px">Qtd</th>
                      <th style="width:100px">Preço</th>
                      <th style="width:72px">Desc%</th>
                      <th style="width:100px">Total</th>
                      <th style="width:44px"></th>
                    </tr>
                  </thead>
                  <tbody id="pdvCarrinhoBody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>

        <!-- ── Rodapé fixo ────────────────────────────────────────────────── -->
        <footer class="pdv-v2__footer">
          <div class="pdv-v2__footer-actions">
            <button type="button" class="btn btn-light" id="pdvPausarBtn" title="Guardar esta venda e atender outro cliente (Alt+P)">
              <i class="fa-solid fa-pause"></i> Em espera
            </button>
            <button type="button" class="btn pdv-v2__btn-excluir" id="pdvLimparBtn" title="Cancelar venda atual">
              <i class="fa-solid fa-trash"></i> Excluir venda
            </button>
          </div>
          <div class="pdv-v2__resumo">
            <button type="button" class="pdv-resumo-cliente" id="pdvResumoCliente" title="Editar cliente e pagamento (Alt+C)">
              <i class="fa-solid fa-user"></i>
              <span class="pdv-resumo-cliente__content">
                <span id="pdvResumoClienteNome">Consumidor final</span>
                <small id="pdvResumoPagamento">Dinheiro</small>
              </span>
              <i class="fa-solid fa-chevron-right pdv-resumo-cliente__chevron"></i>
            </button>
          </div>
          <div class="pdv-v2__total">
            <span id="pdvFooterItens" style="font-size:11px;color:var(--text-muted);display:block;margin-bottom:1px;min-height:14px"></span>
            <span>Total</span>
            <strong id="pdvTotal">R$ 0,00</strong>
          </div>
          <button type="button" class="btn btn-primary pdv-v2__btn-finalizar" id="pdvFinalizarBtn" disabled>
            <i class="fa-solid fa-check"></i> Finalizar venda <kbd class="pdv-v2__kbd">F9</kbd>
          </button>
        </footer>
        <div class="pdv-shortcut-strip" aria-label="Atalhos de teclado do PDV">
          <span><kbd>F2</kbd> Buscar produto</span>
          <span><kbd>Alt C</kbd> Cliente</span>
          <span><kbd>Alt B</kbd> Pagamento</span>
          <span><kbd>Alt P</kbd> Colocar em espera</span>
          <span><kbd>F9</kbd> Finalizar venda</span>
        </div>

      </div>
    `;

    this.injectStyles();

    // Modal: novo cliente rápido
    if (!document.getElementById('pdvNovoClienteModal')) {
      const m = document.createElement('div');
      m.className = 'modal-overlay hidden';
      m.id = 'pdvNovoClienteModal';
      m.innerHTML = `
        <div class="modal-card pdv-nc-card">
          <div class="modal-card__header">
            <div><h3>Novo Cliente</h3><p style="margin:0;font-size:13px;color:var(--text-muted)">Cadastro rápido durante a venda</p></div>
            <button type="button" class="icon-button" id="pdvNovoClienteFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <div class="pdv-nc-body">
            <div class="pdv-nc-section">
              <p class="pdv-nc-section-title">Novo Cliente</p>
              <div class="pdv-nc-card-group">
                <div class="pdv-nc-cell">
                  <span class="pdv-nc-cell-ico pdv-nc-cell-ico--green"><i class="fa-solid fa-user"></i></span>
                  <div class="pdv-nc-cell-content">
                    <label class="pdv-nc-lbl" for="pdvNCNome">Nome <span class="pdv-nc-req">*</span></label>
                    <input type="text" id="pdvNCNome" class="pdv-nc-cell-input" placeholder="Nome completo" autocomplete="off">
                  </div>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr">
                  <div class="pdv-nc-cell" style="border-bottom:none;border-right:1px solid var(--border)">
                    <span class="pdv-nc-cell-ico"><i class="fa-solid fa-phone"></i></span>
                    <div class="pdv-nc-cell-content">
                      <label class="pdv-nc-lbl" for="pdvNCTelefone">Telefone</label>
                      <input type="text" id="pdvNCTelefone" class="pdv-nc-cell-input" placeholder="(00) 00000-0000">
                    </div>
                  </div>
                  <div class="pdv-nc-cell" style="border-bottom:none">
                    <span class="pdv-nc-cell-ico"><i class="fa-solid fa-id-card"></i></span>
                    <div class="pdv-nc-cell-content">
                      <label class="pdv-nc-lbl" for="pdvNCCpf">CPF</label>
                      <input type="text" id="pdvNCCpf" class="pdv-nc-cell-input" placeholder="000.000.000-00">
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div id="pdvNCFeedback" style="padding:0 20px 4px"></div>
            <div style="display:flex;gap:8px;justify-content:flex-end;padding:8px 20px 20px">
              <button type="button" class="btn btn-light" id="pdvNCCancelarBtn">Cancelar</button>
              <button type="button" class="btn btn-primary" id="pdvNCSalvarBtn"><i class="fa-solid fa-floppy-disk"></i> Salvar e selecionar</button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(m);
    }

    // Modal: cobrar OS
    if (!document.getElementById('pdvCobrarOSModal')) {
      const m = document.createElement('div');
      m.className = 'modal-overlay hidden';
      m.id = 'pdvCobrarOSModal';
      m.innerHTML = `
        <div class="modal-card" style="max-width:560px">
          <div class="modal-card__header">
            <div><h3>Cobrar Ordem de Serviço</h3><p style="margin:0;font-size:13px;color:var(--text-muted)">Busque a OS pelo número ou nome do cliente</p></div>
            <button type="button" class="icon-button" id="pdvCobrarOSFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <div style="padding:20px 24px 24px">
            <div style="display:flex;gap:8px;margin-bottom:14px">
              <input type="text" id="pdvCobrarOSBusca" class="input" style="flex:1" placeholder="Nº OS (ex: OS-0001) ou nome do cliente...">
              <button type="button" class="btn btn-primary btn-sm" id="pdvCobrarOSBuscarBtn"><i class="fa-solid fa-magnifying-glass"></i> Buscar</button>
            </div>
            <div id="pdvCobrarOSResultados" style="max-height:320px;overflow-y:auto"></div>
          </div>
        </div>`;
      document.body.appendChild(m);
    }

    // Modal: devolução
    if (!document.getElementById('pdvDevolucaoModal')) {
      const m = document.createElement('div');
      m.className = 'modal-overlay hidden';
      m.id = 'pdvDevolucaoModal';
      m.innerHTML = `
        <div class="modal-card" style="max-width:600px">
          <div class="modal-card__header">
            <div><h3>Devolução</h3><p style="margin:0;font-size:13px;color:var(--text-muted)">Busque a venda pelo número ou nome do cliente</p></div>
            <button type="button" class="icon-button" id="pdvDevolucaoFechar" title="Fechar" aria-label="Fechar"><i class="fa-solid fa-xmark"></i></button>
          </div>
          <div style="padding:20px 24px 24px">
            <div style="display:flex;gap:8px;margin-bottom:14px">
              <input type="text" id="pdvDevolucaoBusca" class="input" style="flex:1" placeholder="Nº da venda ou nome do cliente...">
              <button type="button" class="btn btn-primary btn-sm" id="pdvDevolucaoBuscarBtn"><i class="fa-solid fa-magnifying-glass"></i> Buscar</button>
            </div>
            <div id="pdvDevolucaoConteudo" style="max-height:420px;overflow-y:auto"></div>
          </div>
        </div>`;
      document.body.appendChild(m);
    }

    // Modal de seleção de grade (injetado uma vez)
    if (!document.getElementById('pdvGradeModal')) {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay hidden';
      overlay.id = 'pdvGradeModal';
      overlay.innerHTML = `
        <div class="modal-card" style="max-width:520px">
          <div class="modal-card__header">
            <div>
              <h3 id="pdvGradeModalTitle">Selecionar variação</h3>
              <p id="pdvGradeModalSub">Escolha o tamanho/cor disponível.</p>
            </div>
            <button type="button" class="icon-button" id="pdvGradeModalClose" title="Fechar" aria-label="Fechar">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
          <div style="padding:20px 24px 24px">
            <div class="grade-grid" id="pdvGradeGrid"></div>
            <div class="section-empty hidden" id="pdvGradeEmpty">Nenhuma variação disponível.</div>
          </div>
        </div>`;
      document.body.appendChild(overlay);
    }
  },

  injectStyles() {
    // estilos migrados para style.css
  },

  async fetchClientes() {
    const r = await api.getClientes();
    return r?.dados ?? r;
  },

  async carregarClientesSobDemanda() {
    if (this.state.clientesCarregados) return this.state.clientes;
    if (this.state.clientesLoading) return this.state.clientesLoading;

    const request = (async () => {
      const clientes = navigator.onLine
        ? await this.fetchClientes()
        : await PdvOffline.getClientes();
      this.state.clientes = Array.isArray(clientes) ? clientes : [];
      this.state.clientesCarregados = true;
      if (navigator.onLine) PdvOffline.salvarClientes(this.state.clientes).catch(() => {});
      this.renderClientes();
      return this.state.clientes;
    })().finally(() => { this.state.clientesLoading = null; });

    this.state.clientesLoading = request;
    return request;
  },

  async fetchProdutos() {
    return api.getProdutos();
  },

  async postVenda(payload) {
    const result = await api.createVenda(payload);
    const id = Number(result?.venda_id || result?.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('O servidor ainda não confirmou o número da venda.');
    return result;
  },

  renderClientes() {
    // Clientes armazenados em state.clientes; autocomplete via filterClientes()
    this.updateClienteInfo();
  },

  _renderChipsCategorias() {
    const categorias = this._getCategorias();
    if (!categorias.length) return '';
    const ativa = this.state._categoriaAtiva;
    const chip = (valor, label) => `
      <button type="button" class="pdv-cat-chip${ativa === valor ? ' pdv-cat-chip--active' : ''}" data-categoria="${this.escapeHtml(valor)}">${this.escapeHtml(label)}</button>
    `;
    const visiveis = categorias.slice(0, 4);
    if (ativa && !visiveis.includes(ativa)) visiveis[visiveis.length - 1] = ativa;
    const outras = categorias.filter(c => !visiveis.includes(c));
    const seletor = outras.length ? `<select class="pdv-cat-chip" data-mais-categorias aria-label="Mais categorias">
      <option value="">Mais categorias</option>
      ${outras.map(c => `<option value="${this.escapeHtml(c)}">${this.escapeHtml(c)}</option>`).join('')}
    </select>` : '';
    return `<div class="pdv-cat-chips">${chip('', 'Favoritos')}${visiveis.map(c => chip(c, c)).join('')}${seletor}</div>`;
  },

  // Miniatura do produto (produto_imagens.url_thumbnail, via JOIN no backend). O
  // ícone fica sempre no DOM atrás da imagem; se a imagem falhar ao carregar ela
  // só se esconde (onerror), revelando o ícone — sem recriar elementos via JS.
  _thumbHtml(produto, cssClass) {
    const img = produto.imagem_thumb
      ? `<img src="${this.escapeHtml(produto.imagem_thumb)}" alt="" loading="lazy" onerror="this.style.display='none'">`
      : '';
    return `<span class="${cssClass}"><i class="fa-solid fa-box" aria-hidden="true"></i>${img}</span>`;
  },

  renderProdutos() {
    this.cache();
    if (!this.el.listaProdutos) return;

    const semBusca = !this.state._buscaAtiva;
    const chips = semBusca ? this._renderChipsCategorias() : '';

    if (!this.state.produtosFiltrados.length) {
      this.el.listaProdutos.innerHTML = chips + `
        <div class="pdv-v2__prod-hint">
          <i class="fa-solid fa-magnifying-glass"></i>
          <span>${this.state._buscaAtiva ? 'Nenhum produto encontrado.' : 'Nenhum produto disponível nesta seleção.'}</span>
          ${semBusca ? '<small style="display:block;margin-top:6px;color:var(--text-muted);font-size:11px">Dica: pressione <kbd style="border:1px solid var(--border);border-radius:4px;padding:0 4px;font-size:10px">F2</kbd> para focar a busca</small>' : ''}
        </div>
      `;
      return;
    }

    if (semBusca) {
      // Grade tocável: o card inteiro é o botão de adicionar (mais rápido em touch)
      this.el.listaProdutos.innerHTML = chips + `<div class="pdv-grid">${
        this.state.produtosFiltrados.map((produto) => {
          const estoque = Number(produto.estoque || 0);
          const semEstoque = estoque <= 0;
          return `
            <button type="button" class="pdv-grid-card${semEstoque ? ' pdv-grid-card--off' : ''}"
              data-action="pdv-add-produto" data-id="${produto.id}" ${semEstoque ? 'disabled' : ''}>
              ${this._thumbHtml(produto, 'pdv-grid-card__thumb')}
              <span class="pdv-grid-card__nome">${this.escapeHtml(produto.nome || 'Produto')}</span>
              <span class="pdv-grid-card__preco">${this.toCurrency(produto.preco)}</span>
              <span class="pdv-grid-card__estoque">${semEstoque ? 'Sem estoque' : `${estoque} un.`}</span>
            </button>
          `;
        }).join('')
      }</div>`;
      return;
    }

    // Busca ativa: lista com mais detalhe por item
    this.el.listaProdutos.innerHTML = this.state.produtosFiltrados
      .map((produto) => {
        const estoque = Number(produto.estoque || 0);
        const semEstoque = estoque <= 0;

        return `
          <div class="pdv-product-card">
            ${this._thumbHtml(produto, 'pdv-product-card__thumb')}
            <div class="pdv-product-card__info">
              <strong>${this.escapeHtml(produto.nome || 'Produto')}</strong>
              <span class="pdv-product-card__sub">${this.escapeHtml(produto.categoria || '-')}  ·  ${estoque} un.</span>
            </div>
            <div class="pdv-product-card__right">
              <span class="pdv-product-card__price">${this.toCurrency(produto.preco)}</span>
              <button
                type="button"
                class="btn btn-sm ${semEstoque ? 'btn-light' : 'btn-primary'}"
                data-action="pdv-add-produto"
                data-id="${produto.id}"
                ${semEstoque ? 'disabled' : ''}
              ><i class="fa-solid fa-plus"></i> ${semEstoque ? 'Sem estoque' : 'Adicionar'}</button>
            </div>
          </div>
        `;
      })
      .join('');
  },

  renderCarrinho() {
    this.cache();

    if (!this.el.carrinhoBody || !this.el.emptyCarrinho) return;

    const cartWrap = document.querySelector('.pdv-v2__cart-wrap');

    if (!this.state.carrinho.length) {
      this.el.carrinhoBody.innerHTML = '';
      this.el.emptyCarrinho.classList.remove('hidden');
      cartWrap?.classList.remove('pdv-v2__cart-wrap--visible');
      return;
    }

    this.el.emptyCarrinho.classList.add('hidden');
    cartWrap?.classList.add('pdv-v2__cart-wrap--visible');

    // Linha recém-adicionada/incrementada ganha um flash visual uma única vez;
    // consumido aqui para não repetir em renders seguintes (ex: editar desconto).
    const flashIndex = this.state._flashIndex;
    this.state._flashIndex = null;

    this.el.carrinhoBody.innerHTML = this.state.carrinho
      .map((item, index) => {
        const descPct = Number(item.desconto_pct || 0);
        const precoComDesconto = Number(item.preco_unitario || 0) * (1 - descPct / 100);
        const totalItem = Number(item.quantidade || 0) * precoComDesconto;

        return `
          <tr${index === flashIndex ? ' class="pdv-row-added"' : ''}>
            <td data-label="Produto">
              <div class="table-primary pdv-cart-row-prod">
                ${this._thumbHtml(item, 'pdv-cart-row-prod__thumb')}
                <div>
                  <strong>${this.escapeHtml(item.produto_nome || 'Produto')}</strong>
                  ${item.grade_label ? `<small style="display:block;color:var(--text-muted);margin-top:2px">${this.escapeHtml(item.grade_label)}</small>` : ''}
                </div>
              </div>
            </td>

            <td data-label="Qtd">
              <div class="pdv-qty">
                <button type="button" class="pdv-mini-btn" data-action="pdv-qty-minus" data-index="${index}" title="Diminuir quantidade" aria-label="Diminuir quantidade">
                  <i class="fa-solid fa-minus"></i>
                </button>
                <span class="pdv-qty__value">${Number(item.quantidade || 0)}</span>
                <button type="button" class="pdv-mini-btn" data-action="pdv-qty-plus" data-index="${index}" title="Aumentar quantidade" aria-label="Aumentar quantidade">
                  <i class="fa-solid fa-plus"></i>
                </button>
              </div>
            </td>

            <td data-label="Preço">
              <input
                type="text"
                class="pdv-item-preco"
                data-index="${index}"
                value="${Number(item.preco_unitario || 0).toFixed(2).replace('.', ',')}"
                inputmode="decimal"
                style="width:80px;text-align:right;padding:3px 6px;border:1px solid var(--border);border-radius:6px;font-size:.88rem;background:var(--surface);color:var(--text)"
              >
              ${descPct > 0 ? `<small style="color:var(--success,#16a34a);display:block;font-size:.78em;margin-top:2px">${this.toCurrency(precoComDesconto)} c/desc</small>` : ''}
            </td>

            <td data-label="Desc%">
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value="${descPct || ''}"
                placeholder="0"
                class="pdv-item-desc"
                data-index="${index}"
                inputmode="decimal"
                style="width:56px;text-align:center;padding:4px 6px;border:1px solid var(--border);border-radius:8px;font-size:.88rem;background:var(--surface)"
              />
            </td>

            <td data-label="Total">${this.toCurrency(totalItem)}</td>

            <td class="text-right">
              <button
                type="button"
                class="btn-inline btn-inline--danger"
                data-action="pdv-remove-item"
                data-index="${index}"
              >
                <i class="fa-solid fa-xmark"></i>
                <span class="pdv-remove-label">Remover</span>
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
  },

  renderResumo() {
    this.cache();
    this.atualizarFinalizacao();

    const subtotal = this.getSubtotal();
    const totalItens = this.state.carrinho.reduce(
      (acc, item) => acc + Number(item.quantidade || 0),
      0
    );
    const desconto = Number(this.state.desconto || 0);
    const acrescimo = Number(this.state.acrescimo || 0);
    const total = Math.max(0, subtotal - desconto + acrescimo);

    if (this.el.subtotal) this.el.subtotal.textContent = this.toCurrency(subtotal);
    if (this.el.total) this.el.total.textContent = this.toCurrency(total);
    if (this.el.totalItens) this.el.totalItens.textContent = String(totalItens);

    const footerItens = document.getElementById('pdvFooterItens');
    if (footerItens) footerItens.textContent = totalItens > 0 ? `${totalItens} item${totalItens > 1 ? 's' : ''}` : '';

    const cartCount = document.getElementById('pdvCartCount');
    if (cartCount) cartCount.textContent = `${totalItens} ${totalItens === 1 ? 'item' : 'itens'}`;

    // Sticky mobile footer
    const stickyTotal = document.getElementById('pdvMobileStickyTotal');
    if (stickyTotal) stickyTotal.textContent = this.toCurrency(total);

    // Badge da aba carrinho
    const badge = document.getElementById('pdvTabCarrinhoBadge');
    if (badge) {
      if (totalItens > 0) {
        badge.textContent = String(totalItens);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }

    // Ajusta o valor da Ãºnica forma de pagamento quando total muda e só hÃ¡ uma
    if (!this._pendencia && this.state.pagamentos.length === 1) {
      this.state.pagamentos[0].valor = total;
    }
    this.renderPagamentos();
    this.publicarCarrinhoCliente(subtotal, desconto, acrescimo, total);
  },

  // ── Tela do cliente (2ª janela/monitor) ──────────────────────────────────
  // Sincronização em tempo real via BroadcastChannel — sem servidor, sem
  // polling. Só funciona entre abas/janelas da mesma origem no mesmo
  // navegador (é exatamente o caso de uso: PDV + monitor voltado ao cliente
  // na mesma máquina do caixa).

  initClienteChannel() {
    if (!('BroadcastChannel' in window)) return;
    if (this._clienteChannel && this._canalEscopo === this._chavePendencia) return;
    this._clienteChannel?.close();
    this._canalEscopo = this._chavePendencia;
    this._visorId = novoIdOperacao();
    this._clienteChannel = new BroadcastChannel(`lf_pdv_cliente:${this._visorId}`);
    this._clienteChannel.onmessage = (event) => {
      // A tela do cliente avisa quando abre/recarrega, para receber o estado
      // atual mesmo se tiver sido aberta no meio de uma venda já em andamento.
      if (event.data?.tipo === 'pronto') this.renderResumo();
    };
  },

  abrirTelaCliente() {
    if (!('BroadcastChannel' in window)) {
      this.showMessage('Seu navegador não suporta a tela do cliente.', 'error');
      return;
    }
    window.open(`./pdv-cliente.html#${this._visorId}`, `lf_pdv_cliente_${this._visorId}`, 'width=900,height=650');
  },

  // ── Resumo do dia ao vivo (faturamento, vendas, ticket médio) ────────────
  // Soma as vendas de hoje a cada carga do PDV e após cada venda finalizada.
  // Usa a mesma listagem de vendas já existente (sem endpoint novo); para o
  // volume desta loja (piloto, balcão único) buscar até 500 vendas do dia e
  // somar no frontend é suficiente — não há agregação para volumes maiores.

  async carregarResumoDoDia() {
    try {
      const hojeISO = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
      const result = await api.getVendas({ data_inicial: hojeISO, data_final: hojeISO, limit: 500 });
      const vendas = result?.dados || [];
      const qtd = Number(result?.total || vendas.length || 0);
      const faturamento = vendas.reduce((acc, v) => acc + Number(v.total || 0), 0);
      this.renderResumoDoDia({ qtd, faturamento });
    } catch {
      // Painel informativo: se falhar, simplesmente não mostra — não é motivo para interromper o PDV
    }
  },

  renderResumoDoDia({ qtd, faturamento }) {
    const el = document.getElementById('pdvResumoDia');
    if (!el) return;
    if (!qtd) { el.classList.add('hidden'); el.textContent = ''; return; }

    const ticketMedio = qtd > 0 ? faturamento / qtd : 0;
    el.classList.remove('hidden');
    el.innerHTML = `<i class="fa-solid fa-chart-line" aria-hidden="true"></i> ${this.toCurrency(faturamento)} hoje · ${qtd} venda${qtd > 1 ? 's' : ''} · ticket médio ${this.toCurrency(ticketMedio)}`;
  },

  publicarCarrinhoCliente(subtotal, desconto, acrescimo, total) {
    if (!this._clienteChannel) return;
    this._clienteChannel.postMessage({
      tipo: 'carrinho',
      empresa: this.state.empresa || '',
      itens: this.state.carrinho.map((item) => {
        const descPct = Number(item.desconto_pct || 0);
        const precoComDesconto = Number(item.preco_unitario || 0) * (1 - descPct / 100);
        return {
          nome: item.produto_nome || 'Produto',
          quantidade: Number(item.quantidade || 0),
          total: Number(item.quantidade || 0) * precoComDesconto
        };
      }),
      subtotal,
      desconto,
      acrescimo,
      total
    });
  },

  // â”€â”€ Abas mobile â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  async switchTab(tab) {
    // Cliente e Pagamento ficam na mesma aba; 'pagamento' abre essa aba já na seção de pagamento
    const irParaPagamento = tab === 'pagamento';
    if (irParaPagamento) tab = 'cliente';
    this.state.activeTab = tab;

    document.querySelectorAll('[data-pdv-panel]').forEach((panel) => {
      const active = panel.dataset.pdvPanel === tab;
      panel.classList.toggle('pdv-v2__panel--active', active);
      panel.classList.toggle('pdv-panel--active', active);
      if (active) panel.scrollTop = 0;
    });

    document.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle('pdv-v2__tab--active', active);
      btn.classList.toggle('pdv-tab--active', active);
    });

    if (tab === 'cliente') {
      try {
        await this.carregarClientesSobDemanda();
      } catch (error) {
        showToast('Não foi possível carregar os clientes agora.', 'error');
      }
    }

    if (irParaPagamento) {
      document.getElementById('pdvSecaoPagamento')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  },

  // â”€â”€ Split de pagamento â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  FORMAS_PAGAMENTO: ['Dinheiro', 'Pix', 'Cartão de Débito', 'Cartão de Crédito', 'Promissória'],

  getSomaPagamentos() {
    return this.state.pagamentos.reduce((acc, p) => acc + Number(p.valor || 0), 0);
  },

  getPagamentoTotal() {
    const subtotal = this.getSubtotal();
    const desconto = Number(this.state.desconto || 0);
    const acrescimo = Number(this.state.acrescimo || 0);
    return Math.max(0, subtotal - desconto + acrescimo);
  },

  getPagamentoRestante() {
    return Number((this.getPagamentoTotal() - this.getSomaPagamentos()).toFixed(2));
  },

  addPagamento() {
    const restante = this.getPagamentoRestante();
    this.state.pagamentos.push({
      forma: 'Dinheiro',
      valor: Math.max(0, restante),
      parcelas: 1,
      vencimento: ''
    });
    this.renderPagamentos();
  },

  removePagamento(idx) {
    if (this.state.pagamentos.length <= 1) return;
    this.state.pagamentos.splice(idx, 1);
    this.renderPagamentos();
  },

  renderPagamentos() {
    this.cache();
    const lista = this.el.pagamentosLista;
    if (!lista) return;

    lista.innerHTML = this.state.pagamentos.map((p, i) => {
      const ehPromissoria = p.forma === 'Promissória';
      const opcoesForma = this.FORMAS_PAGAMENTO.map((f) =>
        `<option value="${f}" ${p.forma === f ? 'selected' : ''}>${f}</option>`
      ).join('');

      return `
        <div class="pdv-split-row" data-idx="${i}">
          <select class="pdv-split-forma form-control" data-idx="${i}">${opcoesForma}</select>
          <input type="number" class="pdv-split-valor form-control" data-idx="${i}"
            min="0" step="0.01" inputmode="decimal" value="${Number(p.valor || 0).toFixed(2)}" />
          ${ehPromissoria ? `
            <div class="pdv-split-promissoria">
              <select class="pdv-split-parcelas form-control" data-idx="${i}">
                ${[1,2,3,4,5,6,8,10,12].map((n) => `<option value="${n}" ${p.parcelas === n ? 'selected' : ''}>${n}x</option>`).join('')}
              </select>
              <input type="date" class="pdv-split-vencimento form-control" data-idx="${i}"
                min="${new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' })}"
                value="${p.vencimento || ''}" placeholder="1º vencimento" />
            </div>` : ''}
          ${this.state.pagamentos.length > 1
            ? `<button type="button" class="pdv-split-remove" data-idx="${i}" title="Remover" aria-label="Remover">
                <i class="fa-solid fa-xmark"></i>
               </button>`
            : ''}
        </div>`;
    }).join('');

    this.renderSplitRestante();
    this.renderResumoRapido();
  },

  renderResumoRapido() {
    const nomeEl = document.getElementById('pdvResumoClienteNome');
    if (nomeEl) nomeEl.textContent = this.state.clienteId ? (this.state.clienteNome || 'Cliente') : 'Consumidor final';

    const pagEl = document.getElementById('pdvResumoPagamento');
    if (!pagEl) return;

    const pags = this.state.pagamentos;
    if (pags.length > 1) {
      pagEl.textContent = `Pagamento dividido em ${pags.length} formas`;
      return;
    }

    const atual = pags[0]?.forma || 'Dinheiro';
    pagEl.textContent = atual;
  },

  renderSplitRestante() {
    this.cache();
    const el = this.el.splitRestante;
    if (!el) return;
    const restante = this.getPagamentoRestante();

    if (Math.abs(restante) < 0.01) {
      el.textContent = '';
      el.className = 'pdv-split-restante pdv-split-restante--ok';
    } else if (restante > 0) {
      el.textContent = `Restante: ${this.toCurrency(restante)}`;
      el.className = 'pdv-split-restante pdv-split-restante--pendente';
    } else {
      // Valor pago acima do total: se todas as formas são Dinheiro isso é troco
      // de verdade (permitido ao finalizar); só é "Excesso" (erro) quando há
      // alguma forma não-dinheiro no meio — mesma regra usada em finalizarVenda().
      const todosDinheiro = this.state.pagamentos.every((p) => p.forma === 'Dinheiro');
      const valor = this.toCurrency(Math.abs(restante));
      if (todosDinheiro) {
        el.innerHTML = `<i class="fa-solid fa-coins" aria-hidden="true"></i> Troco: ${valor}`;
        el.className = 'pdv-split-restante pdv-split-restante--troco';
      } else {
        el.textContent = `Excesso: ${valor}`;
        el.className = 'pdv-split-restante pdv-split-restante--excesso';
      }
    }
  },

  handleClienteChange(clienteId) {
    this.state.clienteId = clienteId || '';

    const cliente = this.state.clientes.find((item) => String(item.id) === String(clienteId));
    this.state.clienteNome = cliente?.nome || '';

    this.updateClienteInfo();
    this.carregarFidelidadeCliente(this.state.clienteId);

    // Recalcula preÃ§os do carrinho pela tabela de preÃ§os do cliente
    if (this.state.carrinho.length) {
      this.recalcularPrecosCarrinho();
    }
  },

  // ── Fidelidade no checkout ───────────────────────────────────────────────
  // O acúmulo de pontos já acontece sozinho no backend ao criar a venda
  // (vendas.routes.js). Aqui só mostramos o saldo do cliente e permitimos
  // resgatar como desconto.

  async carregarFidelidadeCliente(clienteId) {
    // Troca de cliente com pontos já aplicados: remove o desconto que estava
    // reservado para o cliente anterior (senão ele fica "esquecido" na venda,
    // sem nenhum resgate de pontos correspondente para debitar depois).
    if (this.state._fidelidade.pontosAplicados > 0) {
      this.removerPontosFidelidade();
    }

    const reqId = ++this.state._fidelidade._reqId;
    this.state._fidelidade.pontosDisponiveis = 0;
    this.state._fidelidade.valorPorPonto = 0;
    this.state._fidelidade.minimoResgate = 0;
    this.state._fidelidade.pontosAplicados = 0;
    this.renderFidelidadeBox();

    if (!clienteId) return;

    try {
      const data = await api.fetchAPI(`/fidelidade/clientes/${clienteId}/extrato`, 'GET', null, { empresa_id: api.getEmpresaId() });
      if (reqId !== this.state._fidelidade._reqId) return; // cliente trocou enquanto a chamada estava em andamento
      const cfg = await api.fetchAPI('/fidelidade/config', 'GET', null, { empresa_id: api.getEmpresaId() }).catch(() => null);
      if (reqId !== this.state._fidelidade._reqId) return;

      if (!cfg?.config?.ativo) return; // programa desativado: não mostra nada
      this.state._fidelidade.pontosDisponiveis = Number(data?.cliente?.pontos_fidelidade || 0);
      this.state._fidelidade.valorPorPonto = Number(cfg.config.reais_por_ponto || 0);
      this.state._fidelidade.minimoResgate = Number(cfg.config.minimo_resgate || 0);
      this.renderFidelidadeBox();
    } catch {
      // Fidelidade é um extra opcional: falha silenciosa não deve travar a venda
    }
  },

  renderFidelidadeBox() {
    const box = document.getElementById('pdvFidelidadeBox');
    if (!box) return;

    const f = this.state._fidelidade;

    if (f.pontosAplicados > 0) {
      const valor = Number((f.pontosAplicados * f.valorPorPonto).toFixed(2));
      box.classList.remove('hidden');
      box.innerHTML = `
        <div class="pdv-fidelidade-ativo">
          <i class="fa-solid fa-star" aria-hidden="true"></i>
          <span>${f.pontosAplicados} pontos aplicados = ${this.toCurrency(valor)} de desconto</span>
          <button type="button" class="pdv-fidelidade-remover" data-action="pdv-fidelidade-remover">Remover</button>
        </div>
      `;
      return;
    }

    if (f.pontosDisponiveis >= f.minimoResgate && f.pontosDisponiveis > 0 && f.valorPorPonto > 0) {
      const valorTotal = Number((f.pontosDisponiveis * f.valorPorPonto).toFixed(2));
      box.classList.remove('hidden');
      box.innerHTML = `
        <div class="pdv-fidelidade-disponivel">
          <i class="fa-solid fa-star" aria-hidden="true"></i>
          <span>${f.pontosDisponiveis} pontos disponíveis = ${this.toCurrency(valorTotal)}</span>
          <button type="button" class="pdv-fidelidade-usar" data-action="pdv-fidelidade-usar">Usar</button>
        </div>
      `;
      return;
    }

    box.classList.add('hidden');
    box.innerHTML = '';
  },

  aplicarPontosFidelidade() {
    const f = this.state._fidelidade;
    if (!f.pontosDisponiveis || !f.valorPorPonto) return;

    const subtotal = this.getSubtotal();
    // Não deixa o desconto de fidelidade sozinho zerar a venda: no máximo o subtotal
    const valorMax = Number(subtotal.toFixed(2));
    let pontos = f.pontosDisponiveis;
    let valor = Number((pontos * f.valorPorPonto).toFixed(2));
    if (valor > valorMax && f.valorPorPonto > 0) {
      pontos = Math.floor(valorMax / f.valorPorPonto);
      valor = Number((pontos * f.valorPorPonto).toFixed(2));
    }
    if (pontos <= 0) {
      this.showMessage('Valor da venda muito baixo para resgatar pontos.', 'error');
      return;
    }

    f.pontosAplicados = pontos;
    this.state.desconto = valor;
    if (this.el.desconto) this.el.desconto.value = valor.toFixed(2);
    this.renderFidelidadeBox();
    this.renderResumo();
  },

  removerPontosFidelidade() {
    const f = this.state._fidelidade;
    if (f.pontosAplicados > 0) {
      this.state.desconto = 0;
      if (this.el.desconto) this.el.desconto.value = '0';
    }
    f.pontosAplicados = 0;
    this.renderFidelidadeBox();
    this.renderResumo();
  },

  updateClienteInfo() {
    this.cache();
    if (!this.el.clienteNomeInfo) return;

    this.renderResumoRapido();
    this.renderFidelidadeBox();

    if (!this.state.clienteId) {
      this.el.clienteNomeInfo.textContent = 'Nenhum cliente selecionado.';
      return;
    }

    this.el.clienteNomeInfo.textContent = `Cliente selecionado: ${this.state.clienteNome}`;
  },

  // ── Contador de frequência de uso (localStorage) ─────────────────────────
  _topKey() {
    return `pdv_top_${api.getEmpresaId() || this.state.empresa || 'default'}`;
  },

  _getFreqMap() {
    try { return JSON.parse(localStorage.getItem(this._topKey()) || '{}'); } catch { return {}; }
  },

  _recordProdutoAdded(produtoId) {
    const map = this._getFreqMap();
    map[produtoId] = (map[produtoId] || 0) + 1;
    try { localStorage.setItem(this._topKey(), JSON.stringify(map)); } catch { /* quota */ }
  },

  _getTopProdutos(n) {
    const map = this._getFreqMap();
    return [...this.state.produtos]
      .filter((p) => Number(p.estoque || 0) > 0)
      .sort((a, b) => (map[b.id] || 0) - (map[a.id] || 0))
      .slice(0, n);
  },

  // Categorias distintas com pelo menos 1 produto em estoque, para os chips da grade rápida
  _getCategorias() {
    const frequencia = this._getFreqMap();
    const categorias = new Map();
    for (const produto of this.state.produtos) {
      const categoria = String(produto.categoria || '').trim();
      if (categoria && Number(produto.estoque || 0) > 0) {
        categorias.set(categoria, (categorias.get(categoria) || 0) + Number(frequencia[produto.id] || 0));
      }
    }
    return [...categorias.keys()].sort((a, b) =>
      categorias.get(b) - categorias.get(a) || a.localeCompare(b, 'pt-BR'));
  },

  filterProdutos(term) {
    const normalized = String(term || '').trim().toLowerCase();

    if (!normalized) {
      this.state._buscaAtiva = false;
      const cat = this.state._categoriaAtiva;
      if (cat) {
        this.state.produtosFiltrados = this.state.produtos
          .filter((p) => Number(p.estoque || 0) > 0 && String(p.categoria || '').trim() === cat)
          .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
      } else {
        this.state.produtosFiltrados = this._getTopProdutos(12);
      }
    } else {
      this.state._buscaAtiva = true;
      this.state.produtosFiltrados = this.state.produtos.filter((produto) => {
        return [produto.nome, produto.categoria, produto.codigo_barras]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(normalized));
      });
    }

    this.renderProdutos();
  },

  async addProduto(produtoId) {
    const produto = this.state.produtos.find((item) => Number(item.id) === Number(produtoId));
    if (!produto) {
      this.showMessage('Produto não encontrado.', 'error');
      return;
    }

    const estoqueDisponivel = Number(produto.estoque || 0);
    if (estoqueDisponivel <= 0) {
      this.showMessage(`O produto "${produto.nome}" está sem estoque.`, 'error');
      return;
    }

    // Produto com grade â†’ abre modal de seleção de variação
    if (produto.tem_grade) {
      await this.openGradeSelector(produto);
      return;
    }

    await this._addProdutoSemGrade(produto, estoqueDisponivel);
  },

  async _addProdutoSemGrade(produto, estoqueDisponivel) {
    const precoResolvido = await this.resolverPrecoItem(produto.id, null, this.state.clienteId, 1);
    const preco = precoResolvido ?? Number(produto.preco || 0);

    const existenteIndex = this.state.carrinho.findIndex(
      (item) => Number(item.produto_id) === Number(produto.id) && !item.grade_id
    );

    if (existenteIndex >= 0) {
      const itemAtual = this.state.carrinho[existenteIndex];
      if (Number(itemAtual.quantidade || 0) + 1 > estoqueDisponivel) {
        this.showMessage(`Estoque insuficiente para "${produto.nome}".`, 'error');
        return;
      }
      this.state.carrinho[existenteIndex].quantidade += 1;
      if (precoResolvido !== null) this.state.carrinho[existenteIndex].preco_unitario = preco;
      this.state._flashIndex = existenteIndex;
    } else {
      this.state.carrinho.push({
        produto_id: Number(produto.id),
        produto_nome: produto.nome,
        imagem_thumb: produto.imagem_thumb || null,
        grade_id: null,
        grade_label: '',
        quantidade: 1,
        preco_unitario: preco,
        preco_padrao: Number(produto.preco || 0),
        custo_unitario: Number(produto.custo || 0),
        estoque_disponivel: estoqueDisponivel,
        desconto_pct: 0
      });
      this.state._flashIndex = this.state.carrinho.length - 1;
    }

    this._recordProdutoAdded(produto.id);
    this.renderCarrinho();
    this.renderResumo();
    this.setFeedback('', 'info');

    // No mobile, ao adicionar o primeiro item troca para a aba do carrinho
    if (this.state.carrinho.length === 1 && window.innerWidth < 768) {
      this.switchTab('pagamento');
    }
  },

  // â”€â”€ SELETOR DE GRADE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  async openGradeSelector(produto) {
    this.state.gradeModalProduto = produto;
    this.state.gradesDisponiveis = [];

    const modal = document.getElementById('pdvGradeModal');
    if (!modal) return;

    modal.classList.remove('hidden');

    const grid = document.getElementById('pdvGradeGrid');
    if (grid) grid.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:20px">Carregando variações...</div>';

    const reqId = ++(this.state._gradeReqId);

    try {
      const result = await api.getGradesProduto(produto.id);
      if (reqId !== this.state._gradeReqId) return; // request obsoleto
      this.state.gradesDisponiveis = result?.grades || (Array.isArray(result) ? result : []);
    } catch {
      if (reqId !== this.state._gradeReqId) return; // request obsoleto
      this.state.gradesDisponiveis = [];
    }

    this.renderGradeGrid();
  },

  closeGradeSelector() {
    this.state.gradeModalProduto = null;
    this.state.gradesDisponiveis = [];
    document.getElementById('pdvGradeModal')?.classList.add('hidden');
  },

  async selectGrade(gradeId, atrib1, atrib2, estoque, precoPadrao) {
    const produto = this.state.gradeModalProduto;
    if (!produto) return;

    this.closeGradeSelector();

    const gradeLabel = atrib2 ? `${atrib1} / ${atrib2}` : atrib1;
    const precoBase = Number(precoPadrao) > 0 ? Number(precoPadrao) : Number(produto.preco || 0);
    const precoResolvido = await this.resolverPrecoItem(produto.id, gradeId, this.state.clienteId, 1);
    const preco = precoResolvido ?? precoBase;

    const existenteIndex = this.state.carrinho.findIndex(
      (item) => Number(item.produto_id) === Number(produto.id) && Number(item.grade_id) === Number(gradeId)
    );

    if (existenteIndex >= 0) {
      const itemAtual = this.state.carrinho[existenteIndex];
      if (Number(itemAtual.quantidade) + 1 > estoque) {
        this.showMessage(`Estoque insuficiente para "${produto.nome} — ${gradeLabel}".`, 'error');
        return;
      }
      this.state.carrinho[existenteIndex].quantidade += 1;
      if (precoResolvido !== null) this.state.carrinho[existenteIndex].preco_unitario = preco;
      this.state._flashIndex = existenteIndex;
    } else {
      this.state.carrinho.push({
        produto_id: Number(produto.id),
        produto_nome: produto.nome,
        imagem_thumb: produto.imagem_thumb || null,
        grade_id: Number(gradeId),
        grade_label: gradeLabel,
        quantidade: 1,
        preco_unitario: preco,
        preco_padrao: precoBase,
        custo_unitario: Number(produto.custo || 0),
        estoque_disponivel: estoque,
        desconto_pct: 0
      });
      this.state._flashIndex = this.state.carrinho.length - 1;
    }

    this._recordProdutoAdded(produto.id);
    this.renderCarrinho();
    this.renderResumo();
    this.setFeedback('', 'info');

    if (this.state.carrinho.length === 1 && window.innerWidth < 768) {
      this.switchTab('pagamento');
    }
  },

  renderGradeGrid() {
    const grid  = document.getElementById('pdvGradeGrid');
    const empty = document.getElementById('pdvGradeEmpty');
    const title = document.getElementById('pdvGradeModalTitle');
    const sub   = document.getElementById('pdvGradeModalSub');
    if (!grid) return;

    const produto = this.state.gradeModalProduto;
    if (title) title.textContent = produto?.nome || 'Selecionar variação';
    if (sub)   sub.textContent   = 'Escolha o tamanho/cor disponível.';

    const grades = this.state.gradesDisponiveis;

    if (!grades.length) {
      grid.innerHTML = '';
      empty?.classList.remove('hidden');
      return;
    }

    empty?.classList.add('hidden');

    grid.innerHTML = grades.map((g) => {
      const label      = g.atributo2 ? `${g.atributo1} / ${g.atributo2}` : g.atributo1;
      const est        = Number(g.estoque || 0);
      const semEstoque = est <= 0;
      return `
        <button
          type="button"
          class="grade-btn${semEstoque ? ' grade-btn--esgotado' : ''}"
          data-pdv-grade-id="${g.id}"
          data-estoque="${est}"
          data-preco="${Number(g.preco || 0)}"
          data-atrib1="${this.escapeHtml(g.atributo1 || '')}"
          data-atrib2="${this.escapeHtml(g.atributo2 || '')}"
          ${semEstoque ? 'disabled' : ''}
        >
          <span class="grade-btn__label">${this.escapeHtml(label)}</span>
          <span class="grade-btn__estoque">${semEstoque ? 'Esgotado' : `Est: ${est}`}</span>
        </button>
      `;
    }).join('');
  },

  // â”€â”€ TABELA DE PREÃ‡OS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  async resolverPrecoItem(produtoId, gradeId, clienteId, quantidade) {
    if (!clienteId) return null;
    try {
      const result = await api.resolverPrecoTabela({
        produtoId,
        gradeId: gradeId || null,
        clienteId,
        quantidade: quantidade || 1,
        empresa_id: api.getEmpresaId() || null
      });
      return result?.preco != null ? Number(result.preco) : null;
    } catch {
      return null;
    }
  },

  async recalcularPrecosCarrinho() {
    if (!this.state.carrinho.length) return;

    this.state._recalcReqId += 1;
    const reqId = this.state._recalcReqId;

    await Promise.all(
      this.state.carrinho.map(async (item, i) => {
        let preco = null;

        if (this.state.clienteId) {
          preco = await this.resolverPrecoItem(
            item.produto_id,
            item.grade_id || null,
            this.state.clienteId,
            item.quantidade
          );
        }

        if (preco === null) {
          preco = item.preco_padrao ?? item.preco_unitario;
        }

        if (reqId === this.state._recalcReqId) {
          this.state.carrinho[i].preco_unitario = preco;
        }
      })
    );

    if (reqId !== this.state._recalcReqId) return;
    this.renderCarrinho();
    this.renderResumo();
  },

  updateQuantidade(index, delta) {
    const item = this.state.carrinho[index];
    if (!item) return;

    const produto = this.state.produtos.find((prod) => Number(prod.id) === Number(item.produto_id));
    const estoqueDisponivel = item.estoque_disponivel != null
      ? Number(item.estoque_disponivel)
      : Number(produto?.estoque || 0);
    const novaQuantidade = Number(item.quantidade || 0) + Number(delta || 0);

    if (novaQuantidade <= 0) {
      this.removeItem(index);
      return;
    }

    if (novaQuantidade > estoqueDisponivel) {
      this.showMessage(`Estoque insuficiente para "${item.produto_nome}".`, 'error');
      return;
    }

    this.state.carrinho[index].quantidade = novaQuantidade;
    this.renderCarrinho();
    this.renderResumo();
  },

  removeItem(index) {
    this.state.carrinho.splice(index, 1);
    this.renderCarrinho();
    this.renderResumo();
  },

  getSubtotal() {
    return this.state.carrinho.reduce((acc, item) => {
      const descPct = Number(item.desconto_pct || 0);
      const precoComDesconto = Number(item.preco_unitario || 0) * (1 - descPct / 100);
      return acc + Number(item.quantidade || 0) * precoComDesconto;
    }, 0);
  },


  podeEnfileirarOffline() {
    return Boolean(this._caixaOffline && this._caixaOffline.empresaId === api.getEmpresaId()
      && this._caixaOffline.dia === this.today());
  },

  exibirPendencia() {
    const painel = document.getElementById('pdvConfirmacaoPendente');
    if (!painel) return;
    painel.classList.toggle('hidden', !this._pendencia);
    const editor = painel.nextElementSibling;
    if (editor) editor.inert = Boolean(this._pendencia || this.state.salvando);
    const conferir = document.getElementById('pdvConferirVenda');
    if (conferir) conferir.disabled = Boolean(this.state.salvando || !navigator.onLine);
  },

  limparPendencia() {
    sessionStorage.removeItem(this._chavePendencia);
    this._pendencia = null;
    this.exibirPendencia();
  },

  async finalizarVenda() {
    if (this.state.salvando) return;
    this.state.salvando = true;
    this.exibirPendencia();
    try {
      await this.processarFinalizacao();
    } catch (error) {
      this.showMessage(this.buildFriendlyError(error), 'error');
    } finally {
      this.state.salvando = false;
      this.setLoading(false);
      this.exibirPendencia();
      if (this.el.finalizarBtn) this.el.finalizarBtn.innerHTML = '<i class="fa-solid fa-check"></i> Finalizar venda';
    }
  },

  async processarFinalizacao() {
    if (!this.state.carrinho.length) {
      this.showMessage('Adicione pelo menos um produto ao carrinho.', 'error');
      return;
    }
    const offline = !navigator.onLine;
    if (offline && (this._pendencia || !this.podeEnfileirarOffline())) {
      this.showMessage('Reconecte para verificar a venda e o caixa antes de finalizar.', 'warning');
      return;
    }
    if (!offline && !this._pendencia) {
      const caixa = await api.getCaixaSessaoAtiva();
      if (!caixa?.sessao) {
        this._caixaOffline = null;
        this.showMessage('Abra o caixa antes de registrar uma venda.', 'error');
        return;
      }
    }

    const subtotal = Math.round(this.getSubtotal() * 100) / 100;
    const desconto = Number(this.state.desconto || 0);
    const acrescimo = Number(this.state.acrescimo || 0);
    const total = Math.round(Math.max(0, subtotal - desconto + acrescimo) * 100) / 100;

    if (total <= 0) {
      this.showMessage('O total da venda deve ser maior que zero.', 'error');
      return;
    }

    if (!this._pendencia && desconto > 0 && subtotal > 0 && desconto > subtotal * 0.5) {
      const pct = Math.round((desconto / subtotal) * 100);
      if (!(await confirmarAcao(`Desconto de ${this.toCurrency(desconto)} (${pct}% do subtotal). Confirmar?`, 'Confirmar', 'warning'))) return;
    }

    // Compara valores arredondados em centavos.
    const restanteCentavos = Math.round(this.getPagamentoRestante() * 100);
    if (restanteCentavos > 0) {
      this.showMessage(`Faltam ${this.toCurrency(restanteCentavos / 100)} para cobrir o total.`, 'error');
      return;
    }
    let pagamentos = this.state.pagamentos;

    const troco = Math.max(0, -restanteCentavos) / 100;
    if (troco > 0) {
      const todosDinheiro = this.state.pagamentos.every((p) => p.forma === 'Dinheiro');
      if (!todosDinheiro) {
        this.showMessage(`O total dos pagamentos excede o valor da venda em ${this.toCurrency(troco)}.`, 'error');
        return;
      }
      // Troco em Dinheiro: subtrai do primeiro pagamento em Dinheiro apenas
      let trocoRestante = troco;
      pagamentos = pagamentos.map((p) => {
        if (p.forma === 'Dinheiro' && trocoRestante > 0) {
          const valorAtual = Number(p.valor || 0);
          const deducao = Math.min(trocoRestante, valorAtual);
          trocoRestante -= deducao;
          const novoValor = Number((valorAtual - deducao).toFixed(2));
          return { ...p, valor: novoValor };
        }
        return p;
      });
    }

    // Valida preços — impede envio de preços negativos ou zerados forçados via console
    for (const item of this.state.carrinho) {
      if (Number(item.preco_unitario) < 0) {
        this.showMessage('Preço inválido no carrinho. Remova o item e adicione novamente.', 'error');
        return;
      }
      const precoFinalCalculado = Number(item.preco_unitario) * (1 - (Number(item.desconto_pct) || 0) / 100);
      if (precoFinalCalculado < 0) {
        this.showMessage('Desconto inválido no carrinho. Revise os itens.', 'error');
        return;
      }
    }

    // Valida vencimento para Promissória
    const promissoriaEntry = this.state.pagamentos.find((p) => p.forma === 'Promissória');
    if (promissoriaEntry && !promissoriaEntry.vencimento) {
      this.showMessage('Informe o primeiro vencimento para a promissória.', 'error');
      return;
    }

    const pagamentoPrincipal = this.state.pagamentos[0]?.forma || 'Dinheiro';
    const temPromissoria = !!promissoriaEntry;
    const outrosPagamentos = this.state.pagamentos
      .filter((p) => p.forma !== 'Promissória')
      .reduce((acc, p) => acc + Number(p.valor || 0), 0);
    const status_pagamento = temPromissoria
      ? (outrosPagamentos > 0 ? 'parcial' : 'pendente')
      : 'pago';

    const payload = this._pendencia?.payload || {
      empresa: this.state.empresa,
      empresa_id: api.getEmpresaId() || null,
      idempotency_key: novoIdOperacao(),
      cliente_id: this.state.clienteId ? Number(this.state.clienteId) : null,
      cliente_nome: this.state.clienteNome || '',
      itens: this.state.carrinho.map((item) => {
        const descPct = Number(item.desconto_pct || 0);
        const precoFinal = Number((Number(item.preco_unitario || 0) * (1 - descPct / 100)).toFixed(2));
        return {
          produto_id: item.produto_id ? Number(item.produto_id) : null,
          grade_id: item.grade_id ? Number(item.grade_id) : null,
          quantidade: Number(item.quantidade),
          preco_unitario: precoFinal,
          custo_unitario: Number(item.custo_unitario || 0),
          descricao: item.produto_id ? undefined : item.produto_nome,
          os_id: item._os_id || undefined
        };
      }),
      subtotal,
      desconto,
      acrescimo,
      total,
      troco,
      pagamento: pagamentoPrincipal,
      pagamentos: pagamentos.map((p) => ({
        forma: p.forma,
        valor: Number(p.valor || 0),
        parcelas: Number(p.parcelas || 1),
        vencimento: p.vencimento || null
      })),
      parcelas: promissoriaEntry ? Number(promissoriaEntry.parcelas || 1) : 1,
      status_pagamento,
      data: this.today(),
      observacao: this.state.observacao || '',
      conta_receber: null
    };

    this.setLoading(true);
    if (offline) {
      const pendingId = await PdvOffline.salvarVendaPendente(payload);
      if (!pendingId) throw new Error('Não foi possível gravar a venda neste dispositivo.');
      this.resetVenda();
      showToast(`Venda salva offline (fila #${pendingId}).`, 'warning');
      await this.load();
      return;
    }

    const conferindo = Boolean(this._pendencia);
    if (!conferindo) {
      const { carrinho, pagamentos, desconto, acrescimo, observacao, clienteId, clienteNome, _fidelidade } = this.state;
      const pendencia = { payload, carrinhoOriginal: { carrinho, pagamentos, desconto, acrescimo, observacao, clienteId, clienteNome, _fidelidade } };
      sessionStorage.setItem(this._chavePendencia, JSON.stringify(pendencia));
      this._pendencia = pendencia;
    }
    this.exibirPendencia();
    this.setFeedback('Finalizando venda...', 'info');

    if (this.el.finalizarBtn) {
      this.el.finalizarBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processando...';
    }

    try {
      const result = await this.postVenda(payload);
      const vendaId = result?.id || result?.venda_id || null;

      const pixEntries = this.state.pagamentos.filter(
        (p) => (p.forma || '').toLowerCase() === 'pix'
      );

      if (pixEntries.length > 0) {
        const valorPix = pixEntries.reduce((s, p) => s + Number(p.valor || 0), 0);
        const msg = vendaId ? `Venda #${vendaId} registrada. Gerando QR Code PIX...` : 'Venda registrada. Gerando QR Code PIX...';
        this.setFeedback(msg, 'info');
        showToast(msg, 'info');
        await this.abrirModalPix(vendaId, valorPix, this.state.clienteNome || '');
      } else {
        const trocoMsg = troco > 0 ? ` | Troco: ${this.toCurrency(troco)}` : '';
        const message = vendaId
          ? `Venda #${vendaId} finalizada com sucesso!${trocoMsg}`
          : `Venda finalizada com sucesso.${trocoMsg}`;
        this.setFeedback(message, 'success');
        showToast(message, 'success');
      }

      // Resgata os pontos de fidelidade reservados nesta venda (desconto já
      // aplicado no total). Best-effort: a venda já foi criada, não é desfeita
      // se o resgate falhar (ex: saldo mudou por concorrência).
      if (this.state._fidelidade.pontosAplicados > 0 && this.state.clienteId) {
        api.fetchAPI('/fidelidade/resgatar', 'POST', {
          cliente_id: Number(this.state.clienteId),
          pontos: this.state._fidelidade.pontosAplicados,
          venda_id: vendaId || null,
          empresa_id: api.getEmpresaId()
        }).catch((e) => console.error('[fidelidade] resgate pós-venda falhou:', e.message));
      }

      // Snapshot para o recibo não-fiscal (impressão via navegador, estilo cupom).
      // Usa os dados que já estão em memória — sem round-trip extra à API.
      this.state._ultimoRecibo = {
        id: vendaId,
        data: new Date().toLocaleDateString('pt-BR'),
        clienteNome: this.state.clienteId ? this.state.clienteNome : '',
        itens: this.state.carrinho.map((item) => {
          const descPct = Number(item.desconto_pct || 0);
          const precoComDesconto = Number(item.preco_unitario || 0) * (1 - descPct / 100);
          return {
            nome: item.produto_nome || 'Produto',
            quantidade: Number(item.quantidade || 0),
            precoUnitario: precoComDesconto,
            total: Number(item.quantidade || 0) * precoComDesconto
          };
        }),
        subtotal,
        desconto,
        acrescimo,
        total,
        pagamentos: payload.pagamentos.map((p) => ({ forma: p.forma, valor: p.valor })),
        troco,
        observacao: this.state.observacao || ''
      };
      document.getElementById('pdvImprimirReciboBtn')?.classList.remove('hidden');
      this._clienteChannel?.postMessage({ tipo: 'venda_finalizada', total, troco });
      this.carregarResumoDoDia();

      this.limparPendencia();
      this.resetVenda();
      await this.load();
    } catch (error) {
      if (!conferindo && [400, 403, 404, 409, 422].includes(error.status)) this.limparPendencia();
      console.error('Erro ao finalizar venda:', error);
      const message = this.buildFriendlyError(error);
      this.setFeedback(message, 'error');
      // Recarrega lista de produtos em background para mostrar estoque real após erro
      if (error.status === 400 || error.status === 409) {
        this.fetchProdutos().then(produtos => {
          if (Array.isArray(produtos)) {
            this.state.produtos = produtos;
            this.filterProdutos(this.el.buscaProduto?.value || '');
          }
        }).catch(() => {});
      }
    }
  },

  resetVenda() {
    if (this.state._pixCleanup) { this.state._pixCleanup(); this.state._pixCleanup = null; }
    this.closeGradeSelector();
    this.state.carrinho = [];
    this.state.clienteId = '';
    this.state.clienteNome = '';
    this.state.pagamentos = [{ forma: 'Dinheiro', valor: 0, parcelas: 1, vencimento: '' }];
    this.state.desconto = 0;
    this.state.acrescimo = 0;
    this.state.observacao = '';
    this.state._fidelidade = { pontosDisponiveis: 0, valorPorPonto: 0, minimoResgate: 0, pontosAplicados: 0, _reqId: this.state._fidelidade._reqId };

    this.cache();

    if (this.el.clienteSelect) this.el.clienteSelect.value = '';
    if (this.el.desconto) this.el.desconto.value = '0';
    if (this.el.acrescimo) this.el.acrescimo.value = '0';
    if (this.el.observacao) this.el.observacao.value = '';
    if (this.el.buscaProduto) this.el.buscaProduto.value = '';

    this.switchTab('produtos');
    this.updateClienteInfo();
    this.filterProdutos('');
    this.renderCarrinho();
    this.renderResumo();
    this.setFeedback('', 'info');
  },

  // ── Recibo não-fiscal (impressão via navegador) ──────────────────────────
  // Funciona com qualquer impressora instalada no Windows, incluindo térmicas
  // (que o SO trata como impressora comum via driver) — sem precisar de SDK ou
  // integração ESC/POS direta. Layout em formato cupom (largura ~380px),
  // adaptado do recibo já usado no módulo de Vendas (vendas.js).

  imprimirRecibo(r) {
    const cur = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const esc = (v) => this.escapeHtml(v);
    const empresa = this.state.empresa || '';

    const itensHtml = r.itens.map((i) => `
      <tr>
        <td>${esc(i.nome)}</td>
        <td class="center">${i.quantidade}</td>
        <td class="right">${cur(i.precoUnitario)}</td>
        <td class="right">${cur(i.total)}</td>
      </tr>`).join('');

    const pagamentosHtml = r.pagamentos.length > 1
      ? r.pagamentos.map((p) => `<div style="display:flex;justify-content:space-between"><span>${esc(p.forma)}</span><span>${cur(p.valor)}</span></div>`).join('')
      : '';

    const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
      <title>Recibo #${r.id || ''}</title>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: Arial, sans-serif; font-size: 12px; color: #222; padding: 20px; max-width: 380px; margin: 0 auto; }
        h1 { font-size: 16px; text-align: center; margin-bottom: 2px; }
        .empresa { text-align: center; font-size: 13px; font-weight: bold; margin-bottom: 12px; }
        .sep { border: none; border-top: 1px dashed #aaa; margin: 10px 0; }
        .info { margin-bottom: 10px; }
        .info div { display: flex; justify-content: space-between; margin-bottom: 3px; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
        th { text-align: left; border-bottom: 1px solid #ccc; padding: 4px 0; font-size: 11px; }
        td { padding: 4px 0; vertical-align: top; font-size: 11px; }
        td.right, th.right { text-align: right; }
        td.center { text-align: center; }
        .totais { border-top: 1px dashed #aaa; padding-top: 8px; margin-top: 4px; }
        .totais div { display: flex; justify-content: space-between; margin-bottom: 4px; }
        .totais .total-final { font-size: 14px; font-weight: bold; border-top: 1px solid #ccc; padding-top: 6px; margin-top: 4px; }
        .rodape { text-align: center; margin-top: 16px; font-size: 10px; color: #666; }
        @media print { body { padding: 0; } }
      </style></head><body>
      <div class="empresa">${esc(empresa)}</div>
      <h1>RECIBO DE VENDA</h1>
      <hr class="sep">
      <div class="info">
        ${r.id ? `<div><span>Nº da venda:</span><span>#${r.id}</span></div>` : ''}
        <div><span>Data:</span><span>${esc(r.data)}</span></div>
        ${r.clienteNome ? `<div><span>Cliente:</span><span>${esc(r.clienteNome)}</span></div>` : ''}
      </div>
      <hr class="sep">
      <table>
        <thead><tr>
          <th>Produto</th><th class="center">Qtd</th>
          <th class="right">Unit.</th><th class="right">Total</th>
        </tr></thead>
        <tbody>${itensHtml}</tbody>
      </table>
      <div class="totais">
        ${r.desconto > 0 ? `<div><span>Subtotal</span><span>${cur(r.subtotal)}</span></div><div><span>Desconto</span><span>- ${cur(r.desconto)}</span></div>` : ''}
        ${r.acrescimo > 0 ? `<div><span>Acréscimo</span><span>+ ${cur(r.acrescimo)}</span></div>` : ''}
        <div class="total-final"><span>TOTAL</span><span>${cur(r.total)}</span></div>
        ${pagamentosHtml ? `<div style="margin-top:6px;font-size:11px;color:#555">${pagamentosHtml}</div>` : `<div style="margin-top:4px;font-size:11px;color:#555"><span>Pagamento:</span><span>${esc(r.pagamentos[0]?.forma || '-')}</span></div>`}
        ${r.troco > 0 ? `<div style="margin-top:4px;font-size:11px;color:#555"><span>Troco</span><span>${cur(r.troco)}</span></div>` : ''}
      </div>
      ${r.observacao ? `<hr class="sep"><div style="font-size:11px;color:#666">Obs: ${esc(r.observacao)}</div>` : ''}
      <div class="rodape">
        Documento sem valor fiscal · Gerado em ${new Date().toLocaleDateString('pt-BR')}
      </div>
      </body></html>`;

    const win = window.open('', '_blank', 'width=420,height=600');
    if (win) {
      win.document.write(html);
      win.document.close();
      // Via DOM do opener, não inline — evita <script> injetado na janela gerada
      win.print();
    }
    else showToast('Permita pop-ups para imprimir o recibo.', 'warning');
  },

  // ── Vendas em espera ──────────────────────────────────────────────────────
  // Guarda o carrinho atual (localStorage, por empresa) para atender outro
  // cliente sem perder a venda em andamento, e permite retomar depois.

  _esperaKey() {
    return `pdv_espera_${api.getEmpresaId() || this.state.empresa || 'default'}`;
  },

  _carregarVendasEmEspera() {
    try {
      const lista = JSON.parse(localStorage.getItem(this._esperaKey()) || '[]');
      this.state._vendasEmEspera = Array.isArray(lista) ? lista : [];
    } catch {
      this.state._vendasEmEspera = [];
    }
  },

  _persistirVendasEmEspera() {
    try { localStorage.setItem(this._esperaKey(), JSON.stringify(this.state._vendasEmEspera)); } catch { /* quota */ }
  },

  pausarVenda() {
    if (!this.state.carrinho.length) {
      this.showMessage('Não há itens no carrinho para colocar em espera.', 'error');
      return;
    }

    this.state._vendasEmEspera.unshift({
      id: Date.now(),
      label: this.state.clienteId ? (this.state.clienteNome || 'Cliente') : 'Consumidor final',
      total: this.getPagamentoTotal(),
      itens: this.state.carrinho.reduce((acc, i) => acc + Number(i.quantidade || 0), 0),
      criadoEm: Date.now(),
      dados: {
        carrinho: JSON.parse(JSON.stringify(this.state.carrinho)),
        clienteId: this.state.clienteId,
        clienteNome: this.state.clienteNome,
        pagamentos: JSON.parse(JSON.stringify(this.state.pagamentos)),
        desconto: this.state.desconto,
        acrescimo: this.state.acrescimo,
        observacao: this.state.observacao,
        fidelidadePontosAplicados: this.state._fidelidade.pontosAplicados,
        fidelidadeValorPorPonto: this.state._fidelidade.valorPorPonto
      }
    });
    this._persistirVendasEmEspera();
    this.resetVenda();
    this.renderEsperaBadge();
    showToast(`Venda guardada — ${this.state._vendasEmEspera.length} em espera.`, 'success');
  },

  async retomarVendaEmEspera(id) {
    if (!this.state._vendasEmEspera.some((v) => v.id === id)) return;

    if (this.state.carrinho.length > 0) {
      if (!(await confirmarAcao('Há uma venda em andamento no carrinho. Guardar ela em espera antes de retomar a outra?', 'Guardar e continuar', 'warning'))) return;
      // pausarVenda() faz unshift na lista — o índice do item buscado acima
      // fica inválido depois disso, por isso procura de novo pelo id.
      this.pausarVenda();
    }

    const idx = this.state._vendasEmEspera.findIndex((v) => v.id === id);
    if (idx === -1) return;
    const [item] = this.state._vendasEmEspera.splice(idx, 1);
    this._persistirVendasEmEspera();

    const d = item.dados;
    this.state.carrinho = d.carrinho;
    this.state.clienteId = d.clienteId;
    this.state.clienteNome = d.clienteNome;
    this.state.pagamentos = d.pagamentos;
    this.state.desconto = d.desconto;
    this.state.acrescimo = d.acrescimo;
    this.state.observacao = d.observacao;
    // Restaura o resgate de fidelidade reservado (se houver) para continuar
    // consistente com o desconto já salvo — sem isso o desconto volta mas o
    // resgate dos pontos correspondentes nunca seria disparado ao finalizar.
    this.state._fidelidade.pontosAplicados = d.fidelidadePontosAplicados || 0;
    this.state._fidelidade.valorPorPonto = d.fidelidadeValorPorPonto || this.state._fidelidade.valorPorPonto;

    this.cache();
    if (this.el.desconto) this.el.desconto.value = String(d.desconto || 0);
    if (this.el.acrescimo) this.el.acrescimo.value = String(d.acrescimo || 0);
    if (this.el.observacao) this.el.observacao.value = d.observacao || '';

    this.updateClienteInfo();
    this.renderCarrinho();
    this.renderResumo();
    this.renderPagamentos();
    document.getElementById('pdvEsperaDropdown')?.classList.add('hidden');
    this.renderEsperaBadge();
    this.switchTab('produtos');
    showToast('Venda retomada.', 'success');
  },

  async descartarVendaEmEspera(id) {
    if (!(await confirmarAcao('Descartar esta venda em espera? Esta ação não pode ser desfeita.', 'Descartar', 'danger'))) return;
    this.state._vendasEmEspera = this.state._vendasEmEspera.filter((v) => v.id !== id);
    this._persistirVendasEmEspera();
    this.renderEsperaDropdown();
    this.renderEsperaBadge();
  },

  renderEsperaBadge() {
    const badge = document.getElementById('pdvEsperaBadge');
    if (!badge) return;
    const n = this.state._vendasEmEspera.length;
    badge.textContent = String(n);
    badge.classList.toggle('hidden', n === 0);
  },

  renderEsperaDropdown() {
    const dd = document.getElementById('pdvEsperaDropdown');
    if (!dd) return;

    if (!this.state._vendasEmEspera.length) {
      dd.innerHTML = `<div class="pdv-espera-empty">Nenhuma venda em espera.</div>`;
      return;
    }

    dd.innerHTML = this.state._vendasEmEspera.map((v) => {
      const minutos = Math.max(0, Math.round((Date.now() - v.criadoEm) / 60000));
      const tempo = minutos < 1 ? 'agora' : `há ${minutos} min`;
      return `
        <div class="pdv-espera-item">
          <button type="button" class="pdv-espera-item__main" data-retomar-id="${v.id}">
            <strong>${this.escapeHtml(v.label || 'Consumidor final')}</strong>
            <small>${v.itens} ${v.itens === 1 ? 'item' : 'itens'} · ${this.toCurrency(v.total)} · ${tempo}</small>
          </button>
          <button type="button" class="pdv-espera-item__del" data-descartar-id="${v.id}" title="Descartar" aria-label="Descartar">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      `;
    }).join('');
  },

  async abrirModalPix(vendaId, valor, clienteNome) {
    const empresa = this.state.empresa;

    return new Promise((resolve) => {
      let pollInterval = null;
      let txid = null;
      let segundosRestantes = 900; // 15 minutos
      let timerInterval = null;

      const fmtValor = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const fmtTempo = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay modal-overlay--prompt';

      overlay.innerHTML = `
        <div id="_pixModal" class="modal-card modal-card--compact" style="padding:32px 28px;text-align:center;position:relative">
          <button type="button" class="modal-close" id="_pixFechar" style="position:absolute;top:14px;right:16px" title="Fechar" aria-label="Fechar">
            <i class="fa-solid fa-xmark"></i>
          </button>
          <div id="_pixConteudo">
            <div style="font-size:36px;color:#32b768;margin-bottom:8px"><i class="fa-brands fa-pix"></i></div>
            <h3 style="margin:0 0 4px;font-size:18px;font-weight:800">PIX — ${fmtValor(valor)}</h3>
            ${clienteNome ? `<p style="margin:0 0 16px;font-size:13px;color:var(--text-muted)">${this.escapeHtml(clienteNome)}</p>` : '<div style="margin-bottom:16px"></div>'}
            <div id="_pixStatus" style="font-size:13px;color:var(--text-muted);margin-bottom:16px">
              <i class="fa-solid fa-spinner fa-spin"></i> Gerando QR Code...
            </div>
            <div id="_pixQrArea" style="display:none">
              <div id="_pixQrImg" style="margin:0 auto 12px;width:200px;height:200px;border:2px solid var(--border);border-radius:12px;display:flex;align-items:center;justify-content:center;overflow:hidden"></div>
              <div style="margin-bottom:12px">
                <label style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;display:block;margin-bottom:4px">PIX Copia e Cola</label>
                <div style="display:flex;gap:6px">
                  <input id="_pixCopiaCola" readonly style="flex:1;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:11px;font-family:monospace;background:var(--surface-2);color:var(--text);min-width:0" />
                  <button id="_pixCopiar" style="padding:8px 12px;border-radius:8px;border:1.5px solid var(--border);background:var(--surface);cursor:pointer;font-size:13px" title="Copiar código" aria-label="Copiar código">
                    <i class="fa-solid fa-copy"></i>
                  </button>
                </div>
              </div>
              <div id="_pixTimer" style="font-size:13px;color:var(--text-muted);margin-bottom:16px">
                Expira em <strong id="_pixTempoRestante">15:00</strong>
              </div>
              <div id="_pixStatusPagamento" style="padding:10px;border-radius:10px;background:var(--surface-2);font-size:13px;font-weight:600;color:var(--text-muted)">
                <i class="fa-solid fa-clock"></i> Aguardando pagamento...
              </div>
            </div>
            <div id="_pixErroArea" style="display:none;color:var(--danger);font-size:13px;padding:12px;background:var(--danger-soft);border-radius:10px;margin-top:8px"></div>
          </div>
          <div id="_pixSucessoArea" style="display:none">
            <div style="font-size:56px;color:#22c55e;margin-bottom:12px"><i class="fa-solid fa-circle-check"></i></div>
            <h3 style="margin:0 0 6px;font-size:20px;font-weight:800;color:#22c55e">Pagamento Confirmado!</h3>
            <p style="margin:0;font-size:14px;color:var(--text-muted)">PIX recebido com sucesso.<br>Obrigado!</p>
          </div>
        </div>`;

      document.body.appendChild(overlay);

      let _pixFechado = false;
      const fechar = () => {
        _pixFechado = true;
        clearInterval(pollInterval);
        clearInterval(timerInterval);
        this.state._pixCleanup = null;
        window._lf_pixCleanup = null;
        if (overlay.parentNode) document.body.removeChild(overlay);
        resolve();
      };
      this.state._pixCleanup = fechar;
      window._lf_pixCleanup = fechar;

      overlay.querySelector('#_pixFechar').onclick = fechar;
      overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(); });

      const mostrarSucesso = () => {
        clearInterval(pollInterval);
        clearInterval(timerInterval);
        overlay.querySelector('#_pixConteudo').style.display = 'none';
        overlay.querySelector('#_pixSucessoArea').style.display = 'block';
        showToast('PIX recebido! Pagamento confirmado.', 'success');
        setTimeout(fechar, 2500);
      };

      const iniciarPoll = () => {
        if (!txid) return;
        pollInterval = setInterval(async () => {
          try {
            const st = await api.verificarStatusPIX(txid);
            if (st?.status === 'CONCLUIDA') mostrarSucesso();
          } catch { /* silencioso — continua tentando */ }
        }, 4000);
      };

      const iniciarTimer = (expiracaoISO) => {
        if (!expiracaoISO) return;
        const expMs = new Date(expiracaoISO).getTime();
        timerInterval = setInterval(() => {
          segundosRestantes = Math.max(0, Math.round((expMs - Date.now()) / 1000));
          const el = overlay.querySelector('#_pixTempoRestante');
          if (el) el.textContent = fmtTempo(segundosRestantes);
          if (segundosRestantes === 0) {
            clearInterval(timerInterval);
            const sp = overlay.querySelector('#_pixStatusPagamento');
            if (sp) { sp.style.color = '#ef4444'; sp.innerHTML = '<i class="fa-solid fa-clock"></i> QR Code expirado. Gere um novo.'; }
          }
        }, 1000);
      };

      // Gera o QR Code
      (async () => {
        try {
          const dados = await api.gerarPIX({
            valor: Number(valor),
            cliente_nome: clienteNome || '',
            empresa: this.state.empresa,
            empresa_id: api.getEmpresaId() || null,
          });

          txid = dados?.txid || null;

          const qrArea = overlay.querySelector('#_pixQrArea');
          const qrImg  = overlay.querySelector('#_pixQrImg');
          const ccInput = overlay.querySelector('#_pixCopiaCola');
          const st      = overlay.querySelector('#_pixStatus');

          if (st) st.style.display = 'none';

          if (dados?.qr_image) {
            const pixImg = document.createElement('img');
            pixImg.src = `data:image/png;base64,${dados.qr_image}`;
            pixImg.style.cssText = 'width:100%;height:100%;object-fit:contain';
            pixImg.alt = 'QR Code PIX';
            qrImg.innerHTML = '';
            qrImg.appendChild(pixImg);
          } else {
            qrImg.innerHTML = `<div style="padding:16px;font-size:11px;color:var(--text-muted);line-height:1.5"><i class="fa-solid fa-qrcode" style="font-size:32px;display:block;margin-bottom:8px"></i>QR Code disponível<br>em produção</div>`;
          }

          if (ccInput && dados?.pix_copia_e_cola) ccInput.value = dados.pix_copia_e_cola;

          qrArea.style.display = 'block';
          if (!_pixFechado) iniciarTimer(dados?.expiracao);
          if (!_pixFechado) iniciarPoll();

          const btnCopiar = overlay.querySelector('#_pixCopiar');
          if (btnCopiar) {
            btnCopiar.onclick = async () => {
              try {
                await navigator.clipboard.writeText(dados.pix_copia_e_cola || '');
                btnCopiar.innerHTML = '<i class="fa-solid fa-check"></i>';
                setTimeout(() => { btnCopiar.innerHTML = '<i class="fa-solid fa-copy"></i>'; }, 1800);
              } catch { /* fallback silencioso */ }
            };
          }
        } catch (e) {
          const errArea = overlay.querySelector('#_pixErroArea');
          const st = overlay.querySelector('#_pixStatus');
          if (st) st.style.display = 'none';
          if (errArea) {
            errArea.style.display = 'block';
            errArea.textContent = `Erro ao gerar PIX: ${e.message || 'verifique as configurações de PIX nas Configurações do sistema.'}`;
          }
        }
      })();
    });
  },

  async salvarOrcamento() {
    if (this.state._salOrc) return;
    if (!this.state.carrinho.length) {
      this.showMessage('Adicione ao menos um produto ao carrinho.', 'error');
      return;
    }

    this.state._salOrc = true;
    const btn = document.getElementById('pdvSalvarOrcamentoBtn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...'; }

    try {
      const result = await api.createOrcamento({
        cliente_id: this.state.clienteId ? Number(this.state.clienteId) : null,
        cliente_nome: this.state.clienteNome || '',
        itens: this.state.carrinho.map((item) => ({
          produto_id: Number(item.produto_id),
          produto_nome: item.produto_nome,
          grade_id: item.grade_id ? Number(item.grade_id) : null,
          quantidade: Number(item.quantidade),
          preco_unitario: Number(item.preco_unitario)
        })),
        desconto: Number(this.state.desconto || 0),
        acrescimo: Number(this.state.acrescimo || 0),
        observacao: this.state.observacao || ''
      });

      const numero = result?.orcamento?.numero ?? result?.numero ?? '?';
      const msg = `Orçamento #${numero} salvo com sucesso.`;
      this.showMessage(msg, 'success');
      showToast(msg, 'success');
      this.resetVenda();
    } catch (err) {
      this.showMessage(err.message || 'Erro ao salvar orçamento.', 'error');
    } finally {
      this.state._salOrc = false;
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-file-lines"></i> Orçamento'; }
    }
  },

  // ── Autocomplete de clientes ─────────────────────────────────────────────

  filterClientes(term) {
    const t = String(term || '').toLowerCase().trim();
    if (!t) return this.state.clientes.slice(0, 8);
    return this.state.clientes
      .filter(c => (c.nome || '').toLowerCase().includes(t) || (c.telefone || '').includes(t))
      .slice(0, 10);
  },

  renderClienteDropdown(items) {
    this.cache();
    const dd = this.el.clienteDropdown || document.getElementById('pdvClienteDropdown');
    if (!dd) return;
    if (!items.length) { dd.style.display = 'none'; return; }

    dd.innerHTML = [
      `<div class="pdv-cliente-item" data-id="" data-nome="" style="padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px;color:var(--text-muted)"><i class="fa-solid fa-user-slash" style="margin-right:6px"></i>Consumidor sem cadastro</div>`,
      ...items.map(c => `
        <div class="pdv-cliente-item" data-id="${c.id}" data-nome="${this.escapeHtml(c.nome)}"
          style="padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px">
          <strong>${this.escapeHtml(c.nome)}</strong>
          ${c.telefone ? `<small style="display:block;color:var(--text-muted);font-size:11px">${this.escapeHtml(c.telefone)}</small>` : ''}
        </div>`)
    ].join('');

    dd.style.display = 'block';
    dd.querySelectorAll('.pdv-cliente-item').forEach(el => {
      el.addEventListener('mouseenter', () => { el.style.background = 'var(--bg-subtle,#f8fafc)'; });
      el.addEventListener('mouseleave', () => { el.style.background = ''; });
      el.addEventListener('mousedown', e => {
        e.preventDefault();
        this.selecionarCliente(el.dataset.id, el.dataset.nome);
      });
    });
  },

  selecionarCliente(id, nome) {
    this.cache();
    const dd = document.getElementById('pdvClienteDropdown');
    if (dd) dd.style.display = 'none';
    if (this.el.clienteBusca) this.el.clienteBusca.value = nome || '';
    if (this.el.clienteSelect) this.el.clienteSelect.value = id || '';
    this.handleClienteChange(id || '');
  },

  limparCliente() {
    this.cache();
    if (this.el.clienteSelect) this.el.clienteSelect.value = '';
    this.handleClienteChange('');
  },

  // ── Novo cliente rápido ──────────────────────────────────────────────────

  _injectPdvNcStyles() {
    if (document.getElementById('pdv-nc-styles')) return;
    const s = document.createElement('style');
    s.id = 'pdv-nc-styles';
    s.textContent = `
      .pdv-nc-card { width: min(96vw, 480px) !important; }
      .pdv-nc-body { overflow-y: auto; }
      .pdv-nc-section { padding: 16px 20px; }
      .pdv-nc-section-title { font-size: 0.7rem; font-weight: 900; color: var(--text-muted); text-transform: uppercase; letter-spacing: .08em; margin: 0 0 8px; }
      .pdv-nc-card-group { border: 1px solid var(--border); border-radius: 18px; overflow: hidden; background: var(--surface); }
      .pdv-nc-cell { display: flex; align-items: center; gap: 14px; padding: 13px 16px; border-bottom: 1px solid var(--border); background: var(--surface); transition: background .1s; }
      .pdv-nc-cell:last-child { border-bottom: none; }
      .pdv-nc-cell:focus-within { background: var(--surface-2, rgba(0,0,0,.025)); }
      .pdv-nc-cell-ico { width: 36px; height: 36px; border-radius: 10px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 0.88rem; background: var(--surface-2); color: var(--text-muted); }
      .pdv-nc-cell-ico--green { background: rgba(22,163,74,.1); color: #16a34a; }
      .pdv-nc-cell-content { flex: 1; min-width: 0; }
      .pdv-nc-lbl { display: block; font-size: 0.67rem; font-weight: 900; color: var(--text-muted); text-transform: uppercase; letter-spacing: .06em; margin-bottom: 2px; }
      .pdv-nc-req { color: #dc2626; }
      .pdv-nc-cell-input { border: none !important; outline: none !important; background: transparent !important; padding: 0 !important; font-size: 0.93rem; font-weight: 600; color: var(--text); width: 100%; font-family: inherit; -webkit-appearance: none; appearance: none; }
    `;
    document.head.appendChild(s);
  },

  abrirNovoClienteModal() {
    this._injectPdvNcStyles();
    const m = document.getElementById('pdvNovoClienteModal');
    if (!m) return;
    const nome = document.getElementById('pdvNCNome');
    const tel  = document.getElementById('pdvNCTelefone');
    const cpf  = document.getElementById('pdvNCCpf');
    const fb   = document.getElementById('pdvNCFeedback');
    if (nome) nome.value = '';
    if (tel)  tel.value  = '';
    if (cpf)  cpf.value  = '';
    if (fb)   fb.innerHTML = '';
    m.classList.remove('hidden');

    if (!this._ncBound) {
      this._ncBound = true;
      document.getElementById('pdvNovoClienteFechar')?.addEventListener('click', () => {
        document.getElementById('pdvNovoClienteModal')?.classList.add('hidden');
      });
      document.getElementById('pdvNCCancelarBtn')?.addEventListener('click', () => {
        document.getElementById('pdvNovoClienteModal')?.classList.add('hidden');
      });
      document.getElementById('pdvNCSalvarBtn')?.addEventListener('click', () => {
        this.salvarNovoCliente();
      });
      document.getElementById('pdvNovoClienteModal')?.addEventListener('click', e => {
        if (e.target === document.getElementById('pdvNovoClienteModal'))
          document.getElementById('pdvNovoClienteModal').classList.add('hidden');
      });
    }

    setTimeout(() => document.getElementById('pdvNCNome')?.focus(), 50);
  },

  async salvarNovoCliente() {
    const nome = document.getElementById('pdvNCNome')?.value.trim();
    const tel  = document.getElementById('pdvNCTelefone')?.value.trim();
    const cpf  = document.getElementById('pdvNCCpf')?.value.trim();
    const fb   = document.getElementById('pdvNCFeedback');
    const btn  = document.getElementById('pdvNCSalvarBtn');

    if (!nome) {
      if (fb) fb.innerHTML = '<p style="color:var(--danger,#ef4444);font-size:12px;margin:0">Informe o nome do cliente.</p>';
      return;
    }

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Salvando...'; }
    if (fb)  fb.innerHTML = '';

    try {
      const result = await api.createCliente({ nome, telefone: tel || '', cpf: cpf || '' });
      const cliente = result?.cliente || result;
      this.state.clientes.unshift(cliente);
      document.getElementById('pdvNovoClienteModal')?.classList.add('hidden');
      this.cache();
      if (this.el.clienteBusca) this.el.clienteBusca.value = cliente.nome;
      this.selecionarCliente(String(cliente.id), cliente.nome);
      showToast(`Cliente "${cliente.nome}" cadastrado e selecionado.`, 'success');
    } catch (err) {
      if (fb) fb.innerHTML = `<p style="color:var(--danger,#ef4444);font-size:12px;margin:0">${err.message || 'Erro ao cadastrar cliente.'}</p>`;
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar e selecionar'; }
    }
  },

  // ── Cobrar OS no PDV ─────────────────────────────────────────────────────

  abrirCobrarOS() {
    const m = document.getElementById('pdvCobrarOSModal');
    if (!m) return;
    const busca = document.getElementById('pdvCobrarOSBusca');
    const res   = document.getElementById('pdvCobrarOSResultados');
    if (busca) busca.value = '';
    if (res)   res.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:24px 0">Digite para buscar ordens de serviço prontas para retirada.</p>';
    m.classList.remove('hidden');

    if (!this._osBound) {
      this._osBound = true;
      document.getElementById('pdvCobrarOSFechar')?.addEventListener('click', () => {
        document.getElementById('pdvCobrarOSModal')?.classList.add('hidden');
      });
      document.getElementById('pdvCobrarOSModal')?.addEventListener('click', e => {
        if (e.target === document.getElementById('pdvCobrarOSModal'))
          document.getElementById('pdvCobrarOSModal').classList.add('hidden');
      });
      document.getElementById('pdvCobrarOSBuscarBtn')?.addEventListener('click', () => {
        const t = document.getElementById('pdvCobrarOSBusca')?.value.trim();
        if (t) this.buscarOSCobranca(t);
      });
      document.getElementById('pdvCobrarOSBusca')?.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          const t = e.target.value.trim();
          if (t) this.buscarOSCobranca(t);
        }
      });
    }

    setTimeout(() => document.getElementById('pdvCobrarOSBusca')?.focus(), 50);
  },

  async buscarOSCobranca(termo) {
    const res = document.getElementById('pdvCobrarOSResultados');
    if (!res) return;
    res.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px"><i class="fa-solid fa-spinner fa-spin"></i> Buscando...</p>';
    try {
      const result = await api.getOrdensServico({ busca: termo, limit: 20 });
      const ordens = result?.ordens || [];
      const STATUS_LABEL_OS = { aberta:'Aberta', diagnostico:'Em Diagnóstico', aguardando_peca:'Aguardando Peça', em_execucao:'Em Execução', pronto:'Pronto p/ Retirada', entregue:'Entregue', cancelada:'Cancelada' };
      const fmt = v => Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});

      if (!ordens.length) {
        res.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px">Nenhuma OS encontrada.</p>';
        return;
      }

      res.innerHTML = ordens.map(os => {
        const equip = [os.equipamento_tipo, os.equipamento_marca, os.equipamento_modelo].filter(Boolean).join(' · ') || '—';
        const pode = os.status !== 'entregue' && os.status !== 'cancelada';
        return `
          <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div style="min-width:0">
              <strong style="font-size:13px">${os.numero}</strong>
              <span style="font-size:12px;color:var(--text-muted);margin-left:8px">${STATUS_LABEL_OS[os.status]||os.status}</span>
              <p style="margin:2px 0 0;font-size:12px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${os.cliente_nome||'—'} · ${equip}</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
              <strong style="font-size:13px;font-variant-numeric:tabular-nums">${fmt(os.valor_total)}</strong>
              ${pode ? `<button class="btn btn-primary btn-sm pdv-os-cobrar-btn" data-os-id="${os.id}" data-os-num="${os.numero}" data-os-nome="${this.escapeHtml(os.cliente_nome||'')}" data-os-equip="${this.escapeHtml(equip)}" data-os-valor="${os.valor_total||0}" style="font-size:12px;padding:4px 10px">Cobrar</button>` : '<span style="font-size:11px;color:var(--text-muted)">Encerrada</span>'}
            </div>
          </div>`;
      }).join('');

      res.querySelectorAll('.pdv-os-cobrar-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.adicionarOSAoCarrinho({
            id:     btn.dataset.osId,
            numero: btn.dataset.osNum,
            cliente_nome: btn.dataset.osNome,
            equipamento: btn.dataset.osEquip,
            valor_total: btn.dataset.osValor
          });
          document.getElementById('pdvCobrarOSModal')?.classList.add('hidden');
        });
      });
    } catch (err) {
      res.innerHTML = `<p style="color:var(--danger,#ef4444);font-size:13px;text-align:center;padding:16px">${err.message||'Erro ao buscar OS.'}</p>`;
    }
  },

  adicionarOSAoCarrinho(os) {
    const nome = `OS ${os.numero}${os.equipamento ? ' — ' + os.equipamento : ''}`;
    this.state.carrinho.push({
      produto_id: null,
      produto_nome: nome,
      grade_id: null,
      grade_label: os.cliente_nome || '',
      quantidade: 1,
      preco_unitario: Number(os.valor_total) || 0,
      preco_padrao: Number(os.valor_total) || 0,
      custo_unitario: 0,
      estoque_disponivel: 999,
      desconto_pct: 0,
      _is_os: true,
      _os_id: Number(os.id) || null
    });
    this.state._flashIndex = this.state.carrinho.length - 1;
    this.renderCarrinho();
    this.renderResumo();
    this.switchTab('pagamento');
    showToast(`${nome} adicionado ao carrinho.`, 'success');
  },

  // ── Devolução direto do PDV ───────────────────────────────────────────────
  // Backend já faz tudo com segurança (transação, restaura estoque, reduz
  // contas a receber pendentes, estorna comissão e pontos de fidelidade) —
  // aqui é só a tela de buscar a venda, escolher os itens e confirmar.

  abrirDevolucao() {
    const m = document.getElementById('pdvDevolucaoModal');
    if (!m) return;
    const busca = document.getElementById('pdvDevolucaoBusca');
    const cont  = document.getElementById('pdvDevolucaoConteudo');
    if (busca) busca.value = '';
    if (cont)  cont.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:24px 0">Digite o número da venda ou o nome do cliente.</p>';
    m.classList.remove('hidden');

    if (!this._devolucaoBound) {
      this._devolucaoBound = true;
      document.getElementById('pdvDevolucaoFechar')?.addEventListener('click', () => {
        document.getElementById('pdvDevolucaoModal')?.classList.add('hidden');
      });
      document.getElementById('pdvDevolucaoModal')?.addEventListener('click', (e) => {
        if (e.target === document.getElementById('pdvDevolucaoModal')) {
          document.getElementById('pdvDevolucaoModal').classList.add('hidden');
        }
      });
      document.getElementById('pdvDevolucaoBuscarBtn')?.addEventListener('click', () => {
        const t = document.getElementById('pdvDevolucaoBusca')?.value.trim();
        if (t) this.buscarVendasDevolucao(t);
      });
      document.getElementById('pdvDevolucaoBusca')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const t = e.target.value.trim();
          if (t) this.buscarVendasDevolucao(t);
        }
      });
    }

    setTimeout(() => document.getElementById('pdvDevolucaoBusca')?.focus(), 50);
  },

  async buscarVendasDevolucao(termo) {
    const cont = document.getElementById('pdvDevolucaoConteudo');
    if (!cont) return;
    cont.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px"><i class="fa-solid fa-spinner fa-spin"></i> Buscando...</p>';
    try {
      const result = await api.getVendas({ busca: termo, limit: 20 });
      const vendas = result?.dados || [];

      if (!vendas.length) {
        cont.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px">Nenhuma venda encontrada.</p>';
        return;
      }

      cont.innerHTML = vendas.map((v) => {
        const data = v.data ? new Date(`${String(v.data).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '';
        return `
          <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px">
            <div style="min-width:0">
              <strong style="font-size:13px">Venda #${v.id}</strong>
              <p style="margin:2px 0 0;font-size:12px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${this.escapeHtml(v.cliente_nome || 'Consumidor final')} · ${data}</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
              <strong style="font-size:13px;font-variant-numeric:tabular-nums">${this.toCurrency(v.total)}</strong>
              <button class="btn btn-primary btn-sm pdv-dev-selecionar-btn" data-venda-id="${v.id}" style="font-size:12px;padding:4px 10px">Selecionar</button>
            </div>
          </div>`;
      }).join('');

      cont.querySelectorAll('.pdv-dev-selecionar-btn').forEach((btn) => {
        btn.addEventListener('click', () => this.selecionarVendaDevolucao(Number(btn.dataset.vendaId)));
      });
    } catch (err) {
      cont.innerHTML = `<p style="color:var(--danger,#ef4444);font-size:13px;text-align:center;padding:16px">${this.escapeHtml(err.message || 'Erro ao buscar vendas.')}</p>`;
    }
  },

  async selecionarVendaDevolucao(vendaId) {
    const cont = document.getElementById('pdvDevolucaoConteudo');
    if (!cont) return;
    cont.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px"><i class="fa-solid fa-spinner fa-spin"></i> Carregando itens da venda...</p>';
    try {
      const venda = await api.getVendaDetalheParaDevolucao(vendaId);
      const itens = venda?.itens || [];

      if (!itens.length) {
        cont.innerHTML = '<p style="color:var(--text-muted);font-size:13px;text-align:center;padding:16px">Esta venda não tem itens devolvíveis.</p>';
        return;
      }

      cont.innerHTML = `
        <button type="button" class="btn-inline" id="pdvDevolucaoVoltar" style="margin-bottom:10px"><i class="fa-solid fa-arrow-left"></i> Buscar outra venda</button>
        <p style="font-size:12px;color:var(--text-muted);margin:0 0 10px">Informe a quantidade a devolver de cada item. O sistema impede devolver mais do que já foi devolvido antes.</p>
        <div id="pdvDevolucaoItens">
          ${itens.map((item, i) => {
            // Itens sem produto_id (ex: OS/serviço cobrado junto na venda) não têm
            // estoque para restaurar — o backend os ignora, então nem deixa marcar.
            const devolvivel = !!item.produto_id;
            return `
            <div class="pdv-dev-item" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);${devolvivel ? '' : 'opacity:.55'}">
              <label style="flex:1;min-width:0;font-size:13px;display:flex;align-items:center;gap:8px">
                <input type="checkbox" class="pdv-dev-item-check" data-index="${i}" ${devolvivel ? '' : 'disabled'}>
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${this.escapeHtml(item.produto_nome || item.descricao || 'Item')}</span>
              </label>
              <span style="font-size:12px;color:var(--text-muted);flex-shrink:0">${devolvivel ? `vendido: ${Number(item.quantidade || 0)}` : 'serviço — não devolvível'}</span>
              <input type="number" class="pdv-dev-item-qtd" data-index="${i}" min="0" max="${Number(item.quantidade || 0)}"
                step="1" value="0" disabled style="width:64px;text-align:center;padding:4px 6px;border:1px solid var(--border);border-radius:6px;font-size:.88rem;background:var(--surface);color:var(--text);flex-shrink:0">
            </div>
          `;
          }).join('')}
        </div>
        <div class="form-field" style="margin-top:14px">
          <label for="pdvDevolucaoMotivo">Motivo (opcional)</label>
          <input type="text" id="pdvDevolucaoMotivo" class="input" placeholder="Ex: produto com defeito, cliente desistiu...">
        </div>
        <div id="pdvDevolucaoFeedback" style="margin-top:8px"></div>
        <button type="button" class="btn btn-primary" id="pdvDevolucaoConfirmarBtn" style="width:100%;margin-top:10px">
          <i class="fa-solid fa-rotate-left"></i> Confirmar devolução
        </button>
      `;

      cont.querySelectorAll('.pdv-dev-item-check').forEach((chk) => {
        chk.addEventListener('change', (e) => {
          const idx = e.target.dataset.index;
          const qtdInput = cont.querySelector(`.pdv-dev-item-qtd[data-index="${idx}"]`);
          if (!qtdInput) return;
          qtdInput.disabled = !e.target.checked;
          qtdInput.value = e.target.checked ? qtdInput.max : '0';
        });
      });

      document.getElementById('pdvDevolucaoVoltar')?.addEventListener('click', () => {
        const t = document.getElementById('pdvDevolucaoBusca')?.value.trim();
        if (t) this.buscarVendasDevolucao(t);
      });

      document.getElementById('pdvDevolucaoConfirmarBtn')?.addEventListener('click', () => {
        this.confirmarDevolucao(vendaId, itens);
      });
    } catch (err) {
      cont.innerHTML = `<p style="color:var(--danger,#ef4444);font-size:13px;text-align:center;padding:16px">${this.escapeHtml(err.message || 'Erro ao carregar venda.')}</p>`;
    }
  },

  async confirmarDevolucao(vendaId, itensOriginais) {
    const cont = document.getElementById('pdvDevolucaoConteudo');
    const feedback = document.getElementById('pdvDevolucaoFeedback');
    const btn = document.getElementById('pdvDevolucaoConfirmarBtn');
    const motivo = document.getElementById('pdvDevolucaoMotivo')?.value?.trim() || '';

    const itensParaDevolver = [];
    cont?.querySelectorAll('.pdv-dev-item-check:checked').forEach((chk) => {
      const idx = Number(chk.dataset.index);
      const item = itensOriginais[idx];
      const qtdInput = cont.querySelector(`.pdv-dev-item-qtd[data-index="${idx}"]`);
      const qtd = Number(qtdInput?.value || 0);
      if (item && qtd > 0) {
        itensParaDevolver.push({ produto_id: item.produto_id, grade_id: item.grade_id || null, quantidade: qtd });
      }
    });

    if (!itensParaDevolver.length) {
      if (feedback) feedback.innerHTML = '<p style="color:var(--danger,#ef4444);font-size:12px;margin:0">Selecione ao menos um item e uma quantidade maior que zero.</p>';
      return;
    }

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processando...'; }
    if (feedback) feedback.innerHTML = '';

    try {
      const result = await api.registrarDevolucao({ venda_id: vendaId, motivo, itens: itensParaDevolver });
      document.getElementById('pdvDevolucaoModal')?.classList.add('hidden');
      showToast(result?.mensagem || 'Devolução registrada. Estoque restaurado.', 'success');
      // Produtos devolvidos voltam ao estoque: atualiza a lista do PDV
      this.fetchProdutos().then((produtos) => {
        if (Array.isArray(produtos)) {
          this.state.produtos = produtos;
          this.filterProdutos(this.el.buscaProduto?.value || '');
        }
      }).catch(() => {});
    } catch (err) {
      if (feedback) feedback.innerHTML = `<p style="color:var(--danger,#ef4444);font-size:12px;margin:0">${this.escapeHtml(err.message || 'Erro ao registrar devolução.')}</p>`;
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-rotate-left"></i> Confirmar devolução'; }
    }
  },

  atualizarFinalizacao() {
    const btn = document.getElementById('pdvFinalizarBtn');
    if (!btn) return;
    const status = document.getElementById('pdvCaixaStatus')?.dataset.status;
    btn.disabled = Boolean(this._carregando || !this.state.carrinho.length || status === 'closed' || status === 'loading' || (!navigator.onLine && !this.podeEnfileirarOffline()));
  },

  setLoading(value) {
    this.cache();

    this._carregando = value;
    this.atualizarFinalizacao();
    if (this.el.limparBtn) this.el.limparBtn.disabled = value;
    if (this.el.atualizarBtn) this.el.atualizarBtn.disabled = value;
    const orcBtn = document.getElementById('pdvSalvarOrcamentoBtn');
    if (orcBtn) orcBtn.disabled = value;
  },

  setFeedback(message, type = 'info') {
    this.cache();

    if (!this.el.formFeedback) return;

    if (!message) {
      this.el.formFeedback.className = 'module-feedback';
      this.el.formFeedback.textContent = '';
      return;
    }

    this.el.formFeedback.className = `module-feedback module-feedback--${type}`;
    this.el.formFeedback.textContent = message;
  },

  showMessage(message, type = 'info') {
    this.setFeedback(message, type);
    showToast(message, type);
  },

  buildFriendlyError(error) {
    if (!error) return 'Erro inesperado.';

    if (typeof api.formatPlanError === 'function') {
      return api.formatPlanError(error);
    }

    if (error.status === 400) return error.message || 'Dados inválidos para a venda.';
    if (error.status === 403) return error.message || 'Sem permissão para realizar esta venda.';
    if (error.status === 404) return error.message || 'Recurso não encontrado.';
    if (error.status === 500) return 'Erro interno no backend ao finalizar a venda.';
    if (String(error.message || '').includes('Failed to fetch')) {
      return 'Não foi possível conectar ao backend.';
    }

    return error.message || 'Falha ao concluir a venda.';
  },

  updateOfflineIndicator(isOnline) {
    const el = document.getElementById('pdvOfflineIndicator');
    if (el) el.classList.toggle('hidden', isOnline);
  },

  async syncPendentesIfOnline() {
    if (!navigator.onLine) return 0;
    const empresaId = api.getEmpresaId();
    if (this._syncFila?.empresaId === empresaId) return this._syncFila.promise;
    const promise = this.enviarFila(empresaId).finally(() => {
      if (this._syncFila?.promise === promise) this._syncFila = null;
    });
    this._syncFila = { empresaId, promise };
    return promise;
  },

  async enviarFila(empresaId) {
    const pendentes = await PdvOffline.getVendasPendentes();
    if (!pendentes.length) return 0;

    let sincronizadas = 0;
    let erros = 0;
    let aguardandoRemocao = 0;

    for (const venda of pendentes) {
      if (api.getEmpresaId() !== empresaId) break;
      try {
        const { id: localId, _queued_at, ...rest } = venda;
        const payload = {
          ...rest,
          idempotency_key: rest.idempotency_key || `offline-sync-${localId}-${_queued_at || empresaId}`
        };
        await this.postVenda(payload);
        try {
          await PdvOffline.removerVendaPendente(localId, empresaId);
          sincronizadas++;
        } catch {
          aguardandoRemocao++;
        }
      } catch (err) {
        console.error('[PDV Sync] Erro ao sincronizar venda pendente:', err.message || err);
        erros++;
      }
    }

    if (aguardandoRemocao) {
      showToast(`${aguardandoRemocao} venda(s) confirmada(s) no servidor aguardando baixa na fila local.`, 'warning');
    }
    if (sincronizadas > 0) {
      showToast(`${sincronizadas} venda(s) offline sincronizada(s) com sucesso!`, 'success');
    }
    if (erros > 0) {
      showToast(`${erros} venda(s) falharam na sincronização. Verifique e tente novamente.`, 'error');
    }

    return sincronizadas;
  },

  bindOfflineEvents() {
    if (this._offlineBound) return;
    this._offlineBound = true;
    window.addEventListener('lferp:data-changed', event => {
      if (event.detail?.recurso === 'caixa') {
        this._caixaOffline = null;
        this.carregarStatusCaixa();
      }
    });
    window.addEventListener('online', async () => {
      if (!api.getAuthToken()) return;
      this.updateOfflineIndicator(true);
      this.exibirPendencia();
      showToast('Conexão restaurada. Sincronizando vendas pendentes...', 'success');
      await this.syncPendentesIfOnline().catch(() => {});
      await this.load();
    });

    window.addEventListener('offline', () => {
      this.updateOfflineIndicator(false);
      this.carregarStatusCaixa();
      this.exibirPendencia();
      showToast(this.podeEnfileirarOffline() ? 'Sem conexão. As vendas ficarão na fila local.' : 'Sem conexão. Reconecte para verificar o caixa antes de finalizar.', 'warning');
    });
  },

  parseMoneyInput(value) {
    const number = Number(value || 0);
    return Number.isFinite(number) ? number : 0;
  },

  today() {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
  },

  toCurrency(value) {
    return Number(value || 0).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    });
  },

  escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }
};

export async function initPDVModule() {
  PDVModule.init();
  await PDVModule.load();
}

export default PDVModule;

