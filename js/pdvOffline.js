import { novoIdOperacao } from './utils.js';

const PDV_DB_VERSION = 1;

let _empresaId = null;

export function setEmpresaId(id) {
  _empresaId = id ? String(id) : null;
}

function getDbName(empresaId) {
  if (!empresaId) {
    throw new Error('[PDV Offline] _empresaId não definido — chame setEmpresaId() antes de usar o módulo.');
  }
  return `lf_pdv_offline_${empresaId}`;
}

function openDB(empresaId = _empresaId) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(getDbName(empresaId), PDV_DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('produtos')) {
        db.createObjectStore('produtos', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('clientes')) {
        db.createObjectStore('clientes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('vendas_pendentes')) {
        db.createObjectStore('vendas_pendentes', { keyPath: 'id', autoIncrement: true });
      }
    };

    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

export async function salvarProdutos(produtos) {
  try {
    const db = await openDB();
    const tx = db.transaction('produtos', 'readwrite');
    const store = tx.objectStore('produtos');
    store.clear();
    for (const p of produtos) store.put(p);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = (e) => { db.close(); reject(e.target.error); };
    });
  } catch (err) {
    console.error('[PDV Offline] salvarProdutos:', err);
    throw err;
  }
}

export async function getProdutos() {
  try {
    const db = await openDB();
    const req = db.transaction('produtos', 'readonly').objectStore('produtos').getAll();
    return new Promise((resolve, reject) => {
      req.onsuccess = () => { db.close(); resolve(req.result || []); };
      req.onerror = (e) => { db.close(); reject(e.target.error); };
    });
  } catch (err) {
    console.warn('[PDV Offline] getProdutos:', err);
    return [];
  }
}

export async function salvarClientes(clientes) {
  try {
    const db = await openDB();
    const tx = db.transaction('clientes', 'readwrite');
    const store = tx.objectStore('clientes');
    store.clear();
    for (const c of clientes) store.put(c);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = (e) => { db.close(); reject(e.target.error); };
    });
  } catch (err) {
    console.error('[PDV Offline] salvarClientes:', err);
    throw err;
  }
}

export async function getClientes() {
  try {
    const db = await openDB();
    const req = db.transaction('clientes', 'readonly').objectStore('clientes').getAll();
    return new Promise((resolve, reject) => {
      req.onsuccess = () => { db.close(); resolve(req.result || []); };
      req.onerror = (e) => { db.close(); reject(e.target.error); };
    });
  } catch (err) {
    console.warn('[PDV Offline] getClientes:', err);
    return [];
  }
}

function gravarFila(db, operacao) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vendas_pendentes', 'readwrite');
    const pedido = operacao(tx.objectStore('vendas_pendentes'));
    tx.oncomplete = () => resolve(pedido.result);
    tx.onabort = () => reject(tx.error || new Error('Gravação local interrompida.'));
    tx.onerror = () => reject(tx.error || pedido.error);
  }).finally(() => db.close());
}

export async function salvarVendaPendente(venda) {
  const db = await openDB();
  return gravarFila(db, store => store.add({
    ...venda, idempotency_key: venda.idempotency_key || novoIdOperacao(), _queued_at: new Date().toISOString()
  }));
}

export async function getVendasPendentes(limit = 100) {
  try {
    const db = await openDB();
    const req = db.transaction('vendas_pendentes', 'readonly').objectStore('vendas_pendentes').getAll(null, limit);
    return new Promise((resolve, reject) => {
      req.onsuccess = () => { db.close(); resolve(req.result || []); };
      req.onerror = (e) => { db.close(); reject(e.target.error); };
    });
  } catch (err) {
    console.warn('[PDV Offline] getVendasPendentes:', err);
    return [];
  }
}

export async function contarVendasPendentes() {
  try {
    const db = await openDB();
    const req = db.transaction('vendas_pendentes', 'readonly').objectStore('vendas_pendentes').count();
    return new Promise((resolve, reject) => {
      req.onsuccess = () => { db.close(); resolve(req.result || 0); };
      req.onerror = (e) => { db.close(); reject(e.target.error); };
    });
  } catch (err) {
    return 0;
  }
}

export async function removerVendaPendente(id, empresaId = _empresaId) {
  const db = await openDB(empresaId);
  await gravarFila(db, store => store.delete(id));
}

let _syncing = false;

export async function sincronizarVendas(postVendaFn) {
  if (_syncing) return { enviadas: 0, erros: 0 };
  _syncing = true;
  const empresaId = _empresaId;
  let enviadas = 0;
  let erros = 0;
  try {
    const pendentes = await getVendasPendentes(50);
    for (const venda of pendentes) {
      if (empresaId !== _empresaId) break;
      try {
        const { id: localId, _queued_at, ...payload } = venda;
        await postVendaFn(payload);
        await removerVendaPendente(localId, empresaId);
        enviadas++;
      } catch (err) {
        console.error('[PDV Offline] sincronizarVendas: erro ao sincronizar venda:', err);
        erros++;
      }
    }
  } finally {
    _syncing = false;
  }
  return { enviadas, erros };
}

export { getVendasPendentes as listarVendasPendentes };
