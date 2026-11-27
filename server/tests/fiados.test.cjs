const request = require('supertest');
const { PrismaClient } = require('../../prisma/client');


const prisma = new PrismaClient();
const app = require('../index.cjs'); // O express é exportado no final do arquivo?

// Ajuste para pegar a instância express, no projeto atual o index.cjs inicia o servidor direto, 
// mas para testes usamos o express exportado ou podemos simular.
// Para evitar porta ocupada, usaremos as funções do prisma para popular e testar os endpoints através do supertest

describe('Testes de Abatimento Parcial de Fiados', () => {
  let produtoId;
  let vendaFiadaId;

  beforeAll(async () => {
    // Cria um produto de teste
    const produto = await prisma.produto.create({
      data: {
        codigo: 'FIADO_TESTE_' + Date.now(),
        nome: 'Produto Fiado',
        tipo_venda: 'UNIDADE',
        preco_custo: 5.0,
        preco_venda: 10.0
      }
    });
    produtoId = produto.id;

    // Cria uma venda Fiada no valor de 100.00
    const venda = await prisma.venda.create({
      data: {
        subtotal: 100.0,
        desconto: 0,
        total: 100.0,
        status_pagamento: 'FIADO',
        cliente_nome: 'CLIENTE TESTE MULTIPLOS PAGAMENTOS',
        itens: {
          create: [{
            produto_id: produtoId,
            quantidade: 10,
            preco_venda_unitario: 10.0,
            preco_custo_unitario: 5.0,
            subtotal: 100.0
          }]
        }
      }
    });
    vendaFiadaId = venda.id;
  });

  afterAll(async () => {
    // Limpeza
    await prisma.pagamento.deleteMany({ where: { venda_id: vendaFiadaId } });
    await prisma.itemVenda.deleteMany({ where: { venda_id: vendaFiadaId } });
    await prisma.venda.delete({ where: { id: vendaFiadaId } });
    await prisma.produto.delete({ where: { id: produtoId } });
    await prisma.$disconnect();
  });

  it('Deve registrar um primeiro abatimento parcial e refletir no saldo (GET /api/fiados)', async () => {
    // Abate R$ 20.00
    const payRes = await request(app).put(`/api/vendas/${vendaFiadaId}/pagar`).send({
      metodo_pagamento: 'DINHEIRO',
      valor: 20.0
    });
    expect(payRes.status).toBe(200);

    // Consulta fiados
    const getRes = await request(app).get('/api/fiados');
    expect(getRes.status).toBe(200);

    const minhaVenda = getRes.body.find(f => f.id === vendaFiadaId);
    expect(minhaVenda).toBeDefined();
    // A venda era de 100, paguei 20, o total pendente agora deve ser 80.
    expect(Number(minhaVenda.total)).toBe(80.0);
  });

  it('Deve registrar um SEGUNDO abatimento parcial e continuar com saldo correto (BUG DO CONCAT STRING)', async () => {
    // Antes desse commit, o servidor concatenava strings ("20" + "30" = "2030"). 
    // E depois subtraía de 100, resultando em um valor negativo, e a venda sumia da lista.

    // Abate mais R$ 30.00
    const payRes = await request(app).put(`/api/vendas/${vendaFiadaId}/pagar`).send({
      metodo_pagamento: 'PIX',
      valor: 30.0
    });
    expect(payRes.status).toBe(200);

    const getRes = await request(app).get('/api/fiados');
    expect(getRes.status).toBe(200);

    const minhaVenda = getRes.body.find(f => f.id === vendaFiadaId);
    expect(minhaVenda).toBeDefined(); // Se fosse o bug, seria undefined (sumiria da lista)
    
    // A venda era 100, pagou 20, pagou 30 = 50. Total pendente = 50.
    expect(Number(minhaVenda.total)).toBe(50.0);
  });

  it('Deve quitar a venda por completo e remover da lista de fiados', async () => {
    // Abate os R$ 50.00 restantes
    const payRes = await request(app).put(`/api/vendas/${vendaFiadaId}/pagar`).send({
      metodo_pagamento: 'CARTAO_DEBITO',
      valor: 50.0
    });
    expect(payRes.status).toBe(200);

    const getRes = await request(app).get('/api/fiados');
    expect(getRes.status).toBe(200);

    // Como quitou os 100, a venda deve ter desaparecido da lista de fiados pendentes
    const minhaVenda = getRes.body.find(f => f.id === vendaFiadaId);
    expect(minhaVenda).toBeUndefined();
    
    // Verifica no banco se o status mudou para PAGO
    const checkDb = await prisma.venda.findUnique({ where: { id: vendaFiadaId } });
    expect(checkDb.status_pagamento).toBe('PAGO');
  });

});
