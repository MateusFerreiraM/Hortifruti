import { describe, it, expect } from 'vitest';
const request = require('supertest');
const app = require('../index.cjs');
const { PrismaClient } = require('../../prisma/client');
const prisma = new PrismaClient();

describe('Balanço Automático e Dashboard Completo', () => {
  it('GET /api/fechamentos/automatico deve abater o troco em dinheiro e descontar despesas', async () => {
    const agora = new Date();
    const hojeLocal = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;

    const antesRes = await request(app).get('/api/fechamentos/automatico');
    const antesHoje = antesRes.body.find(b => b.data === hojeLocal) || { vendas: 0, despesas: 0, saldo: 0 };

    const prod = await prisma.produto.create({
      data: {
        codigo: `BAL-${Date.now()}`,
        nome: 'Melancia Teste',
        tipo_venda: 'UNIDADE',
        preco_custo: 10,
        preco_venda: 25
      }
    });

    // Venda de R$ 25,00 paga com nota de R$ 50,00 (troco de R$ 25,00)
    await request(app).post('/api/vendas').send({
      itens: [{ id: prod.id, quantidade: 1, preco_custo: 10, preco_venda: 25, subtotal: 25 }],
      pagamentos: [{ metodo: 'DINHEIRO', valor: 50 }],
      subtotal: 25,
      desconto: 0,
      total: 25,
      status_pagamento: 'PAGO'
    });

    // Despesa de R$ 10,00
    await request(app).post('/api/vendas').send({
      itens: [],
      pagamentos: [{ metodo: 'DESPESA', valor: -10 }],
      subtotal: -10,
      desconto: 0,
      total: -10,
      status_pagamento: 'DESPESA',
      cliente_nome: 'Gelo Teste'
    });

    const depoisRes = await request(app).get('/api/fechamentos/automatico');
    expect(depoisRes.status).toBe(200);

    const depoisHoje = depoisRes.body.find(b => b.data === hojeLocal);
    expect(depoisHoje).toBeDefined();
    expect(Number((depoisHoje.vendas - antesHoje.vendas).toFixed(2))).toBe(25);
    expect(Number((depoisHoje.despesas - antesHoje.despesas).toFixed(2))).toBe(10);
    expect(Number((depoisHoje.saldo - antesHoje.saldo).toFixed(2))).toBe(15);
  });

  it('GET /api/dashboard deve retornar mais de 10 produtos vendidos para permitir busca completa', async () => {
    const prefix = Date.now();
    const produtos = [];
    for (let i = 1; i <= 12; i++) {
      const p = await prisma.produto.create({
        data: {
          codigo: `TOP-${prefix}-${i}`,
          nome: `Produto Top ${prefix} ${i}`,
          tipo_venda: 'UNIDADE',
          preco_custo: 1,
          preco_venda: 2
        }
      });
      produtos.push(p);
    }

    await request(app).post('/api/vendas').send({
      itens: produtos.map(p => ({ id: p.id, quantidade: 1, preco_custo: 1, preco_venda: 2, subtotal: 2 })),
      pagamentos: [{ metodo: 'PIX', valor: 24 }],
      subtotal: 24,
      desconto: 0,
      total: 24,
      status_pagamento: 'PAGO'
    });

    const res = await request(app).get('/api/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.topMaisVendidos.length).toBeGreaterThanOrEqual(12);
  });
});
