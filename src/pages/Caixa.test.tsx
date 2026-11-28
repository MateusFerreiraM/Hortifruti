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

  it('não deve adicionar item com quantidade zero ou menor', async () => {
    const user = userEvent.setup();
    const mockProd = [{ id: '1', nome: 'TOMATE', preco_venda: 6, tipo_venda: 'UNIDADE', codigo: '111' }];
    mockedAxios.get.mockResolvedValueOnce({ data: mockProd });

    render(<Caixa />);
    const input = screen.getByPlaceholderText(/Digite o código/i);
    await user.type(input, '111{Enter}');

    expect(await screen.findByText(/Quantidade:/i)).toBeInTheDocument();
    await user.keyboard('0{Enter}');

    // Modal permanece aberto e carrinho continua vazio
    expect(screen.getByText(/Quantidade:/i)).toBeInTheDocument();
    expect(useCartStore.getState().itens).toHaveLength(0);
  });

  it('deve limitar desconto ao total da compra e exibir modal de erro se falhar venda', async () => {
    const user = userEvent.setup();
    const mockProd = [{ id: '1', nome: 'LIMAO', preco_venda: 10, tipo_venda: 'UNIDADE', codigo: '222' }];
    mockedAxios.get.mockResolvedValueOnce({ data: mockProd });
    mockedAxios.post.mockRejectedValueOnce(new Error('Erro de rede'));

    render(<Caixa />);
    const input = screen.getByPlaceholderText(/Digite o código/i);
    await user.type(input, '222{Enter}');
    await user.keyboard('1{Enter}');

    // Aplica desconto maior que o total (R$ 50 em compra de R$ 10)
    await user.click(screen.getByRole('button', { name: /\(D\) DESCONTO/i }));
    const inputDesconto = await screen.findByPlaceholderText('0,00');
    await user.type(inputDesconto, '50{Enter}');

    // Desconto deve ser limitado a 10.00 e total da compra a 0.00
    expect(await screen.findByText(/- R\$ 10\.00/i)).toBeInTheDocument();
    expect(screen.getByText(/^R\$ 0\.00$/i)).toBeInTheDocument();

    // Abre pagamento (com total 0, já pode concluir) e tenta finalizar com erro no servidor
    await user.click(screen.getByRole('button', { name: /PAGAR/i }));
    await user.click(await screen.findByText(/CONCLUIR VENDA/i));

    expect(await screen.findByText(/Falha na comunicação com o servidor local/i)).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(screen.queryByText(/Falha na comunicação com o servidor local/i)).not.toBeInTheDocument();
    });
  });

  it('deve bloquear dupla submissão ao finalizar venda rapidamente', async () => {
    const user = userEvent.setup();
    const mockProd = [{ id: '1', nome: 'UVA', preco_venda: 10, tipo_venda: 'UNIDADE', codigo: '333' }];
    mockedAxios.get.mockResolvedValueOnce({ data: mockProd });

    let resolvePost!: (val: any) => void;
    mockedAxios.post.mockImplementationOnce(() => new Promise(res => { resolvePost = res; }));

    render(<Caixa />);
    await user.type(screen.getByPlaceholderText(/Digite o código/i), '333{Enter}');
    expect(await screen.findByText(/Quantidade:/i)).toBeInTheDocument();
    await user.keyboard('1{Enter}');

    await user.click(await screen.findByRole('button', { name: /PAGAR/i }));
    expect(await screen.findByText(/CONCLUIR VENDA/i)).toBeInTheDocument();
    await user.keyboard('1');
    const inputValor = await screen.findByPlaceholderText(/0\.00/i);
    await user.type(inputValor, '10{Enter}');

    const btnConcluir = await screen.findByText(/CONCLUIR VENDA/i);
    await waitFor(() => expect(btnConcluir).not.toBeDisabled());
    await user.click(btnConcluir);
    await user.click(btnConcluir);

    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
    resolvePost({ data: { success: true, venda: { id: 'v3', total: 10, pagamentos: [], itens: [] } } });
    expect(await screen.findByText(/VENDA FINALIZADA!/i)).toBeInTheDocument();
  });
});