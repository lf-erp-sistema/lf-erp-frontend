export function novoIdOperacao() {
  if (globalThis.crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function todayFortaleza() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Fortaleza' });
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildFriendlyError(error) {
  const message = error?.message || '';
  const codigo = error?.payload?.codigo || '';
  const status = error?.status;

  if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
    return 'Não foi possível conectar ao servidor. Verifique sua conexão.';
  }
  if (codigo === 'TOKEN_EXPIRADO' || codigo === 'TOKEN_INVALIDO') {
    return 'Sua sessão expirou. Faça login novamente.';
  }
  if (codigo === 'SEM_TOKEN') {
    return 'Acesso negado. Faça login para continuar.';
  }
  if (codigo === 'EMPRESA_NAO_IDENTIFICADA') {
    return 'Empresa não identificada na sessão. Faça login novamente.';
  }
  if (codigo === 'SEM_PERMISSAO') {
    return 'Você não tem permissão para realizar esta ação.';
  }
  if (status === 403) {
    return 'Acesso negado. Verifique suas permissões ou faça login novamente.';
  }
  if (status === 404) {
    return 'Registro não encontrado.';
  }
  if (status === 429) {
    return message || 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';
  }
  if (status >= 500) {
    return 'Erro no servidor. Tente novamente em instantes.';
  }
  return message || 'Não foi possível concluir a operação.';
}

export function calcPeriodoLocal(preset) {
  const nowBR = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Fortaleza' }));
  const pad = n => String(n).padStart(2, '0');
  const fmt = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  const today = fmt(nowBR);
  let ini = today, fim = today;
  if (preset === '7dias') { const s = new Date(nowBR); s.setDate(s.getDate()-6); ini = fmt(s); }
  else if (preset === '30dias') { const s = new Date(nowBR); s.setDate(s.getDate()-29); ini = fmt(s); }
  else if (preset === 'mesAtual') {
    ini = `${nowBR.getFullYear()}-${pad(nowBR.getMonth()+1)}-01`;
    // fim começava em "today" (hoje) e nunca era corrigido: contas com vencimento
    // entre amanhã e o fim do mês ficavam invisíveis até o dia chegar. Precisa ser
    // o último dia do mês atual — mesmo truque (dia 0 do mês seguinte) já usado
    // logo abaixo para 'mesAnterior'.
    fim = fmt(new Date(nowBR.getFullYear(), nowBR.getMonth() + 1, 0));
  }
  else if (preset === 'mesAnterior') {
    const m = nowBR.getMonth(), y = nowBR.getFullYear();
    const pm = m === 0 ? 11 : m-1, py = m === 0 ? y-1 : y;
    ini = `${py}-${pad(pm+1)}-01`;
    fim = fmt(new Date(y, m, 0));
  } else if (preset === 'proximos30') {
    const f = new Date(nowBR); f.setDate(f.getDate() + 29); fim = fmt(f);
  }
  return { dataInicial: ini, dataFinal: fim };
}

export function maskPhone(value) {
  return String(value || '')
    .replace(/\D/g, '')
    .replace(/(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d)/, '$1-$2')
    .slice(0, 15);
}

export function formatCurrency(value) {
  return Number(value || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL'
  });
}

// Mesma função, nome usado em alguns módulos (produtos.js, lancamentosFinanceiros.js)
export const toCurrency = formatCurrency;

export function maskCPF(value) {
  return String(value || '')
    .replace(/\D/g, '')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

export function debounce(fn, delay = 300) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

export function makeSortable(table) {
  if (!table || table._sortInited) return;
  table._sortInited = true;
  const ths = [...table.querySelectorAll('thead th')];
  if (!ths.length || ths.some(th => th.matches('[data-sort-col], [data-sort], [data-sort-key], [data-hist-sort]'))) return;
  const dateBR = /^(\d{2})\/(\d{2})\/(\d{4})$/;
  const normalizeDate = value => value.replace(dateBR, '$3-$2-$1');
  const numeric = /^-?(?:R\$\s*)?-?\d+(?:\.\d{3})*(?:,\d+)?%?$/;
  const numberBR = value => Number(value.replace(/R\$|\s|\.|%/g, '').replace(',', '.'));
  let sortCol = -1, sortAsc = true;
  ths.forEach((th, i) => {
    const label = th.textContent.trim();
    if (!label || label === 'Ações' || th.classList.contains('no-sort') || th.querySelector('input, button')) return;
    th.tabIndex = 0;
    th.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      th.click();
    });
    th.classList.add('th-sortable');
    th.addEventListener('click', () => {
      const tbody = table.querySelector('tbody');
      if (!tbody) return;
      if (sortCol === i) { sortAsc = !sortAsc; } else { sortCol = i; sortAsc = true; }
      ths.forEach(h => { h.removeAttribute('data-sort-dir'); h.removeAttribute('aria-sort'); });
      th.setAttribute('aria-sort', sortAsc ? 'ascending' : 'descending');
      th.setAttribute('data-sort-dir', sortAsc ? 'asc' : 'desc');
      const rows = [...tbody.querySelectorAll('tr')].filter(r => r.cells.length > 1);
      rows.sort((a, b) => {
        const av = a.cells[i]?.dataset.sortVal ?? a.cells[i]?.textContent.trim() ?? '';
        const bv = b.cells[i]?.dataset.sortVal ?? b.cells[i]?.textContent.trim() ?? '';
        let cmp;
        if (dateBR.test(av) && dateBR.test(bv)) cmp = normalizeDate(av).localeCompare(normalizeDate(bv));
        else if (numeric.test(av) && numeric.test(bv)) cmp = numberBR(av) - numberBR(bv);
        else cmp = av.localeCompare(bv, 'pt-BR', { sensitivity: 'base', numeric: true });
        return sortAsc ? cmp : -cmp;
      });
      rows.forEach(r => tbody.appendChild(r));
    });
  });
}
