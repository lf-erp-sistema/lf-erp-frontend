/**
 * etiquetas.js — LF ERP
 * Módulo de impressão de etiquetas. Standalone, sem dependências externas de JS.
 * Código de barras Code 39 desenhado no próprio documento para impressão.
 *
 * Recebe dados via localStorage['lf_erp_etiquetas']:
 *   [{ nome, preco, codigo_barras, categoria, empresa_nome, variacao, quantidade }]
 */

(function () {
  const STORAGE_KEY = 'lf_erp_etiquetas';

  // ── Lê dados do localStorage ─────────────────────────────────────────────
  function lerItens() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      return JSON.parse(raw) || [];
    } catch {
      return [];
    }
  }

  function limparStorage() {
    localStorage.removeItem(STORAGE_KEY);
  }

  // ── Formata preço ────────────────────────────────────────────────────────
  function fmtPreco(v) {
    return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  // ── Gera HTML de uma etiqueta ────────────────────────────────────────────
  const alfabeto = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
  // Cada bit indica se o elemento correspondente de Code 39 é largo.
  const padroes = [
    0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064,
    0x109, 0x049, 0x148, 0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c,
    0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016,
    0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8,
    0x0a2, 0x08a, 0x02a, 0x094
  ];

  function codigoDeBarras(codigo) {
    if (!/^[0-9A-Z. $/+%-]+$/.test(codigo)) {
      return `<small class="etiqueta__codigo-invalido">Código incompatível com Code 39: ${esc(codigo)}</small>`;
    }
    let x = 10; // Margem de leitura de dez módulos em cada lado.
    const barras = [];
    for (const caractere of `*${codigo}*`) {
      const padrao = padroes[alfabeto.indexOf(caractere)];
      for (let i = 0; i < 9; i++) {
        const largura = padrao & (1 << (8 - i)) ? 3 : 1;
        if (i % 2 === 0) barras.push(`<rect x="${x}" width="${largura}" height="32"/>`);
        x += largura;
      }
      x++;
    }
    return `<div class="etiqueta__barcode"><svg aria-hidden="true" viewBox="0 0 ${x + 9} 32" preserveAspectRatio="none">${barras.join('')}</svg><small>${esc(codigo)}</small></div>`;
  }

  function renderEtiqueta(item, mostrarBarcode) {
    const codigo = mostrarBarcode ? String(item.codigo_barras ?? '').trim().toUpperCase() : '';

    return `
      <div class="etiqueta${codigo ? '' : ' etiqueta--sem-barcode'}">
        <div class="etiqueta__empresa">${esc(item.empresa_nome || 'LF ERP')}</div>
        <div class="etiqueta__nome">${esc(item.nome || 'Produto')}</div>
        ${item.variacao ? `<div class="etiqueta__variacao">${esc(item.variacao)}</div>` : ''}
        <div class="etiqueta__preco">${fmtPreco(item.preco)}</div>
        ${codigo ? codigoDeBarras(codigo) : ''}
      </div>
    `;
  }

  // ── Renderiza grade de etiquetas ─────────────────────────────────────────
  function render() {
    const itens        = lerItens();
    const preview      = document.getElementById('preview');
    const semDados     = document.getElementById('semDados');
    const selColunas   = document.getElementById('selColunas');
    const copias       = document.getElementById('copias');
    const chkBarcode   = document.getElementById('chkBarcode');

    if (!itens.length) {
      if (semDados) semDados.style.display = 'block';
      return;
    }

    if (semDados) semDados.style.display = 'none';

    const colunas      = Number(selColunas?.value || 3);
    const copiasExtra  = Number(copias?.value || 0);
    const mostrarBC    = chkBarcode?.checked ?? true;

    // Expande itens com quantidade + cópias extras
    const expandido = itens.flatMap((item) => {
      const qtd = Number(item.quantidade || 1) + copiasExtra;
      return Array.from({ length: qtd }, () => item);
    });

    const html = expandido.map((item) => renderEtiqueta(item, mostrarBC)).join('');

    preview.innerHTML = `
      <div class="label-grid cols-${colunas}">
        ${html}
      </div>
    `;
    const imprimir = document.getElementById('btnImprimir');
    imprimir.disabled = Boolean(preview.querySelector('.etiqueta__codigo-invalido'));
    imprimir.title = imprimir.disabled ? 'Revise os códigos ou desmarque Código de barras para imprimir.' : '';
  }

  // ── Escape HTML ──────────────────────────────────────────────────────────
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    }[c]));
  }

  // ── Eventos ──────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    render();

    document.getElementById('btnImprimir')?.addEventListener('click', () => {
      window.print();
    });

    document.getElementById('btnFechar')?.addEventListener('click', () => {
      limparStorage();
      window.close();
    });

    document.getElementById('selColunas')?.addEventListener('change', render);
    document.getElementById('copias')?.addEventListener('input', render);
    document.getElementById('chkBarcode')?.addEventListener('change', render);

    // Não apaga do storage aqui — apaga só ao fechar
  });
})();
