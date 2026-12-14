let observerInstalled = false;
let nextId = 0;

function closeSelect(wrap) {
  wrap.classList.remove('is-open');
  wrap.querySelector('.premium-select__trigger')?.setAttribute('aria-expanded', 'false');
}

function enhanceActionMenuSelects(root = document) {
  root.querySelectorAll?.('.actions-menu-dropdown select.cl-tb-select').forEach(enhanceSelect);
}

function installObserver() {
  if (observerInstalled || !document.body) return;
  observerInstalled = true;
  document.addEventListener('click', event => {
    document.querySelectorAll('.premium-select.is-open').forEach(wrap => {
      if (!wrap.contains(event.target)) closeSelect(wrap);
    });
  });
  enhanceActionMenuSelects();
  new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches?.('.actions-menu-dropdown select.cl-tb-select')) enhanceSelect(node);
    enhanceActionMenuSelects(node);
  }))).observe(document.body, { childList: true, subtree: true });
}

export function enhanceSelect(select) {
  if (!select || select.dataset.premiumSelect === 'true') return;
  select.dataset.premiumSelect = 'true';
  installObserver();
  const wrap = document.createElement('div');
  wrap.className = 'premium-select';
  const trigger = document.createElement('button');
  trigger.type = 'button'; trigger.className = 'premium-select__trigger';
  const menu = document.createElement('div');
  menu.className = 'premium-select__menu';
  const list = document.createElement('div');
  list.id = `premium-select-list-${++nextId}`;
  list.setAttribute('role', 'listbox');
  trigger.setAttribute('aria-controls', list.id);
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  const searchable = select.dataset.premiumSearch === 'true';
  const search = searchable ? document.createElement('input') : null;
  if (search) {
    search.type = 'search';
    search.className = 'premium-select__search';
    search.placeholder = select.dataset.premiumSearchPlaceholder || 'Buscar...';
    search.setAttribute('aria-label', `Buscar ${select.getAttribute('aria-label') || 'opção'}`);
    menu.append(search);
  }
  menu.append(list);
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  let searchTimer;
  const renderOptions = (query = '') => {
    const normalizedQuery = query.trim().toLocaleLowerCase('pt-BR');
    const options = [...select.options].filter(option => !normalizedQuery || option.text.toLocaleLowerCase('pt-BR').includes(normalizedQuery));
    const items = options.map(option => {
      const item = document.createElement('button');
      item.type = 'button'; item.className = 'premium-select__option'; item.textContent = option.text;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.disabled = select.matches(':disabled') || option.matches(':disabled');
      item.tabIndex = -1;
      item.classList.toggle('is-selected', option.selected);
      item.addEventListener('click', () => {
        if (select.matches(':disabled') || option.matches(':disabled')) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        if (search) search.value = '';
        closeSelect(wrap);
        sync();
        trigger.focus();
      });
      return item;
    });
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'premium-select__empty';
      empty.textContent = 'Nenhuma opção encontrada.';
      items.push(empty);
    }
    list.replaceChildren(...items);
  };
  const sync = () => {
    clearTimeout(searchTimer);
    const valor = select.options[select.selectedIndex]?.text || 'Selecionar';
    const nome = select.getAttribute('aria-label') || select.labels?.[0]?.textContent.trim();
    trigger.textContent = valor;
    if (nome) {
      trigger.setAttribute('aria-label', `${nome}, ${valor}`);
      list.setAttribute('aria-label', nome);
    }
    trigger.disabled = select.matches(':disabled');
    if (trigger.disabled) closeSelect(wrap);
    renderOptions(search?.value || '');
  };
  select.parentNode.insertBefore(wrap, select); wrap.append(trigger, menu, select); select.classList.add('premium-select__native'); sync();
  trigger.addEventListener('click', () => {
    const willOpen = !wrap.classList.contains('is-open');
    document.querySelectorAll('.premium-select.is-open').forEach(closeSelect);
    if (willOpen) {
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      (search || list.querySelector('.is-selected:enabled') || list.querySelector('button:enabled'))?.focus();
    }
  });
  search?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderOptions(search.value), 300);
  });
  select.addEventListener('change', sync);
  select.addEventListener('focus', () => trigger.focus());
  new MutationObserver(sync).observe(select, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['disabled', 'selected', 'label', 'aria-label']
  });
  wrap.addEventListener('focusout', event => {
    if (event.relatedTarget && !wrap.contains(event.relatedTarget)) closeSelect(wrap);
  });
  wrap.addEventListener('keydown', event => {
    if (event.key === 'Escape' && wrap.classList.contains('is-open')) {
      event.preventDefault();
      event.stopPropagation();
      closeSelect(wrap);
      trigger.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (event.target === search && ['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (!wrap.classList.contains('is-open')) {
      trigger.click();
      return;
    }
    const options = [...list.querySelectorAll('button:enabled')];
    const current = options.indexOf(document.activeElement);
    if (event.key === 'Home') options[0]?.focus();
    else if (event.key === 'End') options.at(-1)?.focus();
    else if (event.key === 'ArrowDown') options[Math.min(current + 1, options.length - 1)]?.focus();
    else options[current < 0 ? options.length - 1 : Math.max(0, current - 1)]?.focus();
  });
}
