const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../js/pdv.js'), 'utf8')
  .replace(/^\uFEFF/, '').replace(/^import .*;\r?\n/gm, '').replace(/^export default PDVModule;?/gm, '')
  .replace(/^export /gm, '');

function caixa({ online = true, enviar, gravar } = {}) {
  const envios = [];
  const dados = new Map();
  const api = {
    getEmpresaId: () => 1,
    getCaixaSessaoAtiva: async () => ({ sessao: { id: 2 } }),
    createVenda: async payload => {
      envios.push(payload);
      return enviar ? enviar(envios.length) : { venda_id: 15 };
    }
  };
  const pdv = vm.runInNewContext(source + '\nPDVModule', {
    api, novoIdOperacao: () => webcrypto.randomUUID(), document: { getElementById: () => null },
    navigator: { onLine: online }, console: { error() {} }, showToast() {},
    sessionStorage: { setItem: (k, v) => dados.set(k, v), removeItem: k => dados.delete(k) },
    PdvOffline: { salvarVendaPendente: gravar }
  });
  Object.assign(pdv, {
    el: {}, _chavePendencia: 'venda-ficticia', setLoading() {}, setFeedback() {}, showMessage() {},
    buildFriendlyError: err => err.message, carregarResumoDoDia() {}, load() {},
    resetVenda() { this.state.carrinho = []; }
  });
  pdv.state.carrinho = [{ produto_id: 1, quantidade: 1, preco_unitario: 10 }];
  pdv.state.pagamentos = [{ forma: 'Dinheiro', valor: 10 }];
  return { pdv, envios, dados };
}

test('um centavo em falta preserva o carrinho e permite corrigir', async () => {
  const { pdv, envios } = caixa();
  pdv.state.pagamentos[0].valor = 9.99;
  await pdv.finalizarVenda();
  assert.equal(envios.length, 0);
  assert.equal(pdv.state.salvando, false);
  pdv.state.pagamentos[0].valor = 10;
  await pdv.finalizarVenda();
  assert.equal(envios.length, 1);
  assert.equal(pdv.state._ultimoRecibo.id, 15);
});

test('troco de um centavo reduz o dinheiro enviado e o valor do recibo', async () => {
  const { pdv, envios } = caixa();
  pdv.state.pagamentos[0].valor = 10.01;
  await pdv.finalizarVenda();
  assert.equal(envios[0].troco, 0.01);
  assert.equal(envios[0].pagamentos[0].valor, 10);
  assert.equal(pdv.state._ultimoRecibo.pagamentos[0].valor, 10);
});

test('resposta sem identificação deixa pendência e a repetição envia a mesma operação', async () => {
  const { pdv, dados, envios } = caixa({ enviar: n => n === 1 ? null : { venda_id: 21, deduplicated: true } });
  await pdv.finalizarVenda();
  assert.equal(pdv.state.carrinho.length, 1);
  assert.equal(dados.size, 1);
  assert.equal(pdv.state._ultimoRecibo, null);
  await pdv.finalizarVenda();
  assert.equal(envios.length, 2);
  assert.deepEqual(envios[1], envios[0]);
  assert.equal(dados.size, 0);
  assert.equal(pdv.state._ultimoRecibo.id, 21);
});

test('sem caixa previamente verificado, o PDV offline conserva o carrinho', async () => {
  let gravacoes = 0;
  const { pdv } = caixa({ online: false, gravar: async () => ++gravacoes });
  await pdv.finalizarVenda();
  assert.equal(gravacoes, 0);
  assert.equal(pdv.state.carrinho.length, 1);
});

test('uma falha de gravação offline preserva itens e pagamento para nova tentativa', async () => {
  let tentativas = 0;
  const { pdv, envios } = caixa({ online: false, gravar: async () => {
    if (++tentativas === 1) throw new Error('Armazenamento indisponível');
    return 2;
  } });
  pdv._caixaOffline = { empresaId: 1, dia: pdv.today() };
  await pdv.finalizarVenda();
  assert.equal(pdv.state.carrinho.length, 1);
  assert.equal(pdv.state.pagamentos[0].valor, 10);
  await pdv.finalizarVenda();
  assert.equal(tentativas, 2);
  assert.equal(pdv.state.carrinho.length, 0);
  assert.equal(envios.length, 0);
});
