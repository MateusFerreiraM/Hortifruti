import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import Caixa from './Caixa';
import { useCartStore } from '../store/useCartStore';

vi.mock('axios');
const mockedAxios = vi.mocked(axios);

// Mock do window.require para o Electron
(window as any).require = vi.fn().mockReturnValue({
  ipcRenderer: {
    send: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn()
  }
});

describe('Caixa Page', () => {
  beforeEach(() => {
    useCartStore.getState().limparCarrinho();
    vi.clearAllMocks();
  });

  it('deve realizar fluxo completo: buscar produto, adicionar e cancelar compra', async () => {
    const user = userEvent.setup();
    const mockProd = [{ id: '1', nome: 'COCA', preco_venda: 8, tipo_venda: 'UNIDADE', codigo: '789' }];
    mockedAxios.get.mockResolvedValueOnce({ data: mockProd });

    render(<Caixa />);
    const input = screen.getByPlaceholderText(/Digite o código/i);
    await user.type(input, '789{Enter}');

    expect(await screen.findByText(/Quantidade:/i)).toBeInTheDocument();
    await user.keyboard('2{Enter}');

    const totais = await screen.findAllByText(/16\.00/i);
    expect(totais.length).toBeGreaterThanOrEqual(1);

    await user.keyboard('{F10}');
    expect(screen.getByText(/Cancelar Compra\?/i)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.queryByText('COCA')).not.toBeInTheDocument();
  });

  it('deve realizar fluxo de pagamento com troco', async () => {
    const user = userEvent.setup();
    const mockProd = [{ id: '1', nome: 'MAÇA', preco_venda: 10, tipo_venda: 'UNIDADE', codigo: '123' }];
    mockedAxios.get.mockResolvedValueOnce({ data: mockProd });
    mockedAxios.post.mockResolvedValueOnce({ data: { success: true, venda: { id: 'v1', total: 10, pagamentos: [], itens: [] } } });

    render(<Caixa />);
    
    // Adiciona produto
    const input = screen.getByPlaceholderText(/Digite o código/i);
    await user.type(input, '123{Enter}');
    await user.keyboard('1{Enter}');

    // Pagar - Clica no botão (F12) PAGAR
    const btnPagar = await screen.findByRole('button', { name: /PAGAR/i });
    await user.click(btnPagar);

    // Espera o modal de pagamento aparecer
    expect(await screen.findByText(/CONCLUIR VENDA/i)).toBeInTheDocument();

    // Seleciona Dinheiro (1)
    await user.keyboard('1');
    
    // Digita valor 20 no input de valor
    const inputValor = await screen.findByPlaceholderText(/0\.00/i);
    await user.clear(inputValor);
    await user.type(inputValor, '20{Enter}');

    // Verifica troco (usa findAllByText pois 10.00 pode aparecer no total e no troco)
    expect(await screen.findByText(/Troco/i)).toBeInTheDocument();
    const valoresTroco = await screen.findAllByText(/10\.00/i);
    expect(valoresTroco.length).toBeGreaterThanOrEqual(1);

    // Finaliza (Clica no botão CONCLUIR VENDA)
    const btnConcluir = screen.getByText(/CONCLUIR VENDA/i);
    await user.click(btnConcluir);

    await waitFor(() => {
      expect(screen.getByText(/VENDA FINALIZADA!/i)).toBeInTheDocument();
    });
  });

  it('deve aplicar desconto (tecla D) e concluir como FIADO', async () => {
    const user = userEvent.setup();
    const mockProd = [{ id: '2', nome: 'BANANA', preco_venda: 5, tipo_venda: 'PESO', codigo: '456' }];
    mockedAxios.get.mockResolvedValue({ data: mockProd });
    mockedAxios.post.mockResolvedValue({ data: { success: true, venda: { id: 'v2', total: 10, pagamentos: [], itens: [] } } });

    render(<Caixa />);
    
    // Adiciona produto pesável (banana)
    const input = screen.getByPlaceholderText(/Digite o código/i);
    await user.type(input, '456{Enter}');
    // Pede quantidade/peso para produto tipo PESO
    const inputQtd = await screen.findByPlaceholderText('0.000');
    await user.clear(inputQtd);
    await user.type(inputQtd, '2{Enter}'); // 2kg

    // Abre desconto com o botão
    const btnDesconto = screen.getByRole('button', { name: /\(D\) DESCONTO/i });
    await user.click(btnDesconto);
    expect(await screen.findByText(/Aplicar Desconto/i)).toBeInTheDocument();
    
    // Digita desconto
    const inputDesconto = screen.getByPlaceholderText('0,00');
    await user.clear(inputDesconto);
    await user.type(inputDesconto, '2');
    
    const btnAplicarDesconto = screen.getByRole('button', { name: /Aplicar \(Enter\)/i });
    await user.click(btnAplicarDesconto);
    
    // Verifica se subtotal/total foram atualizados
    // 2kg * 5 = 10. Desconto 2 = 8.
    const subtotais = await screen.findAllByText(/10\.00/i);
    expect(subtotais.length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText(/8\.00/i)).toBeInTheDocument();

    // Pagar
    const btnPagar = screen.getByRole('button', { name: /PAGAR/i });
    await user.click(btnPagar);

    // Seleciona FIADO (5)
    await user.keyboard('5');
    
    // Modal pede nome do cliente
    expect(await screen.findByText(/Nome Cliente/i)).toBeInTheDocument();
    const inputNome = screen.getByPlaceholderText(/Nome\.\.\./i);
    await user.type(inputNome, 'JOAO DE BARRO{Enter}');

    // Finaliza
    const btnConcluir = screen.getByText(/CONCLUIR VENDA/i);
    await user.click(btnConcluir);

    await waitFor(() => {
      expect(mockedAxios.post).toHaveBeenCalled();
      const callArgs = mockedAxios.post.mock.calls[0][1] as any;
      expect(callArgs.desconto).toBe(2);
      expect(callArgs.status_pagamento).toBe('FIADO');
    });
  });
});