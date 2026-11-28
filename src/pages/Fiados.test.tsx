import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import Fiados from './Fiados';

vi.mock('axios');
const mockedAxios = vi.mocked(axios);

describe('Fiados Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('deve agrupar vendas por cliente e permitir ver detalhes', async () => {
    const user = userEvent.setup();
    const mockVendas = [
      { 
        id: '1', 
        cliente_nome: 'JOÃO', 
        total: '30', 
        divida_restante: 30,
        totalOriginal: 30,
        data_hora: new Date().toISOString(),
        itens: [{ id: 'i1', quantidade: '1', subtotal: '30', produto: { nome: 'Maçã' } }] 
      }
    ];
    mockedAxios.get.mockResolvedValue({ data: mockVendas });

    render(<Fiados />);
    const nomeCliente = await screen.findByText('JOÃO', {}, { timeout: 5000 });
    
    const valores = await screen.findAllByText(/30.00/i);
    expect(valores.length).toBeGreaterThanOrEqual(1);

    await user.click(nomeCliente);
    expect(await screen.findByText(/Histórico: JOÃO/i, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/Maçã/i)).toBeInTheDocument();
  });

  it('deve permitir editar o nome do cliente', async () => {
    const user = userEvent.setup();
    const mockVendas = [
      { 
        id: 'v1', 
        cliente_nome: 'JOÃO', 
        total: '30', 
        divida_restante: 30,
        data_hora: new Date().toISOString(),
        itens: [] 
      }
    ];
    mockedAxios.get.mockResolvedValue({ data: mockVendas });
    mockedAxios.put.mockResolvedValue({ data: { success: true } });

    render(<Fiados />);
    
    const nomeCliente = await screen.findByText('JOÃO', {}, { timeout: 5000 });
    await user.click(nomeCliente);
    await screen.findByText(/Histórico: JOÃO/i, {}, { timeout: 5000 });

    const btnEditar = screen.getByRole('button', { name: /Editar Nome/i });
    await user.click(btnEditar);

    const input = screen.getByDisplayValue('JOÃO');
    await user.clear(input);
    await user.type(input, 'JOÃO SILVA{Enter}');

    await waitFor(() => {
      expect(mockedAxios.put).toHaveBeenCalledWith(
        expect.stringContaining('/api/vendas/v1/cliente'), 
        expect.objectContaining({ cliente_nome: 'JOÃO SILVA' })
      );
    });
  });

  it('deve permitir quitar uma nota fiada', async () => {
    const user = userEvent.setup();
    const mockVendas = [
      { 
        id: 'v1', 
        cliente_nome: 'JOÃO', 
        total: '30', 
        divida_restante: 30,
        totalOriginal: 30,
        data_hora: new Date().toISOString(),
        itens: [],
        pagamentos: []
      }
    ];
    mockedAxios.get.mockResolvedValue({ data: mockVendas });
    mockedAxios.put.mockResolvedValue({ data: { success: true } });

    render(<Fiados />);
    
    const nomeCliente = await screen.findByText('JOÃO', {}, { timeout: 5000 });
    await user.click(nomeCliente);
    await screen.findByText(/Histórico: JOÃO/i, {}, { timeout: 5000 });

    const btnQuitar = await screen.findByRole('button', { name: /Quitar Nota/i }, { timeout: 5000 });
    fireEvent.click(btnQuitar);

    // O título correto no modal é "Quitar Esta Nota"
    expect(await screen.findByText(/Quitar Esta Nota/i, {}, { timeout: 5000 })).toBeInTheDocument();
    
    const btnConfirmar = screen.getByRole('button', { name: /CONFIRMAR \(ENTER\)/i });
    await user.click(btnConfirmar);

    await waitFor(() => {
      expect(mockedAxios.put).toHaveBeenCalledWith(
        expect.stringContaining('/api/vendas/v1/pagar'), 
        expect.objectContaining({ valor: 30 })
      );
    });
  });

  it('deve permitir Receber/Abater Valor de um cliente com múltiplas notas', async () => {
    const user = userEvent.setup();
    const mockVendas = [
      { 
        id: 'v1', cliente_nome: 'MARIA', total: '20', divida_restante: 20,
        data_hora: '2024-01-01T10:00:00.000Z', itens: [], pagamentos: []
      },
      { 
        id: 'v2', cliente_nome: 'MARIA', total: '30', divida_restante: 30,
        data_hora: '2024-01-02T10:00:00.000Z', itens: [], pagamentos: []
      }
    ];
    mockedAxios.get.mockResolvedValue({ data: mockVendas });
    mockedAxios.put.mockResolvedValue({ data: { success: true } });

    render(<Fiados />);
    
    // Abre cliente
    const nomeCliente = await screen.findByText('MARIA', {}, { timeout: 5000 });
    await user.click(nomeCliente);
    await screen.findByText(/Histórico: MARIA/i, {}, { timeout: 5000 });

    // Clica em Receber/Abater Valor
    const btnAbater = await screen.findByRole('button', { name: /Receber\/Abater Valor/i });
    fireEvent.click(btnAbater);

    // Deve abrir o modal de abater aguardando o input aparecer
    const inputValor = await screen.findByDisplayValue('50.00');
    expect(inputValor).toBeInTheDocument();

    // Modifica para 35
    await user.clear(inputValor);
    await user.type(inputValor, '35');

    // Confirma
    const btnConfirmar = screen.getByRole('button', { name: /CONFIRMAR \(ENTER\)/i });
    await user.click(btnConfirmar);

    // Deve ter chamado axios.put DUAS vezes: 
    // 1. para v1 (quitou os 20)
    // 2. para v2 (abateu os 15)
    await waitFor(() => {
      expect(mockedAxios.put).toHaveBeenCalledWith(
        expect.stringContaining('/api/vendas/v1/pagar'), 
        expect.objectContaining({ valor: 20 })
      );
      expect(mockedAxios.put).toHaveBeenCalledWith(
        expect.stringContaining('/api/vendas/v2/pagar'), 
        expect.objectContaining({ valor: 15 })
      );
    });
  });

  it('não deve duplicar pagamento ao pressionar Enter duas vezes rápido no abater valor', async () => {
    const user = userEvent.setup();
    const mockVendas = [
      { id: 'v1', cliente_nome: 'CARLOS', total: '40', divida_restante: 40, data_hora: '2024-01-01T10:00:00.000Z', itens: [], pagamentos: [] }
    ];
    mockedAxios.get.mockResolvedValue({ data: mockVendas });

    let resolvePut!: (val: any) => void;
    mockedAxios.put.mockImplementationOnce(() => new Promise(res => { resolvePut = res; }));

    render(<Fiados />);
    await user.click(await screen.findByText('CARLOS', {}, { timeout: 5000 }));
    fireEvent.click(await screen.findByRole('button', { name: /Receber\/Abater Valor/i }));

    const inputValor = await screen.findByDisplayValue('40.00');
    await user.clear(inputValor);
    await user.type(inputValor, '10{Enter}{Enter}');

    expect(mockedAxios.put).toHaveBeenCalledTimes(1);
    resolvePut({ data: { success: true } });
    expect(await screen.findByText(/Pagamento registrado com sucesso!/i)).toBeInTheDocument();
  });

  it('deve bloquear edição de venda fiada com quantidade zero', async () => {
    const user = userEvent.setup();
    const mockVendas = [
      { 
        id: 'v1', cliente_nome: 'ANA', total: '10', divida_restante: 10, data_hora: '2024-01-01T10:00:00.000Z',
        itens: [{ id: 'i1', quantidade: '2', preco_venda_unitario: '5', subtotal: '10', produto: { id: 'p1', nome: 'Pera' } }],
        pagamentos: []
      }
    ];
    mockedAxios.get.mockResolvedValue({ data: mockVendas });

    render(<Fiados />);
    await user.click(await screen.findByText('ANA', {}, { timeout: 5000 }));
    await user.click(await screen.findByRole('button', { name: /^Editar$/i }));

    const inputsNum = await screen.findAllByRole('spinbutton');
    await user.clear(inputsNum[0]);
    await user.type(inputsNum[0], '0');
    await user.click(screen.getByRole('button', { name: /Salvar \(Enter\)/i }));

    expect(await screen.findByText(/Quantidade deve ser maior que zero/i)).toBeInTheDocument();
    expect(mockedAxios.put).not.toHaveBeenCalled();
  });
});