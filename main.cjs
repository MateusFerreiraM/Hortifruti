const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const url = require('url');

let mainWindow;
const isDev = !app.isPackaged;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadURL(url.format({
      pathname: path.join(__dirname, 'dist', 'index.html'),
      protocol: 'file:',
      slashes: true
    }));
  }
}

const logPath = path.join(app.getPath('userData'), 'backend-error.log');
function logError(msg) {
  try {
    const timestamp = new Date().toISOString();
    fs.appendFileSync(logPath, `[${timestamp}] ${msg}\n`);
  } catch (e) {}
}

// Erros do backend (console.error) também vão para o backend-error.log
const originalConsoleError = console.error;
console.error = (...args) => {
  logError(args.map(a => (a && a.message) ? a.message : String(a)).join(' '));
  originalConsoleError.apply(console, args);
};

if (!isDev) {
  const userDataPath = app.getPath('userData');
  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }

  const dbConfigPath = path.join(userDataPath, 'dev.db');
  
  if (!fs.existsSync(dbConfigPath)) {
    const unpackedDir = __dirname.replace('app.asar', 'app.asar.unpacked');
    const sourceDb = path.join(unpackedDir, 'prisma', 'dev.db');
    
    if (fs.existsSync(sourceDb)) {
      try {
        fs.copyFileSync(sourceDb, dbConfigPath);
      } catch(e) {
        logError("Erro ao copiar arquivo: " + e.message);
      }
    }
  } else {
    // Backup automático diário do banco (mantém os últimos 7 dias)
    try {
      const backupsDir = path.join(userDataPath, 'backups');
      if (!fs.existsSync(backupsDir)) {
        fs.mkdirSync(backupsDir, { recursive: true });
      }
      const agora = new Date();
      const dataHoje = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
      const backupHoje = path.join(backupsDir, `dev-${dataHoje}.db`);
      if (!fs.existsSync(backupHoje)) {
        fs.copyFileSync(dbConfigPath, backupHoje);
      }
      const arquivos = fs.readdirSync(backupsDir)
        .filter(f => f.startsWith('dev-') && f.endsWith('.db'))
        .sort()
        .reverse();
      arquivos.slice(7).forEach(antigo => {
        try { fs.unlinkSync(path.join(backupsDir, antigo)); } catch {}
      });
    } catch (backupErr) {
      logError("Erro no backup automático: " + backupErr.message);
    }
  }
  process.env.DATABASE_URL = `file:${dbConfigPath.replace(/\\/g, '/')}`;
}

try {
  const serverApp = require('./server/index.cjs');
  const startServer = () => {
    const server = serverApp.listen(3001, () => {
      logError("Express: Servidor Backend Iniciou Corretamente!");
    });
    server.on('error', (err) => {
      logError("Erro ao subir Express na porta 3001: " + err.message);
    });
  };
  if (typeof serverApp.inicializarBanco === 'function') {
    serverApp.inicializarBanco().then(startServer).catch((err) => {
      logError("Erro inicializarBanco: " + err.message);
      startServer();
    });
  } else {
    startServer();
  }
} catch(e) {
  logError("Express (Backend) quebrou ao iniciar: " + (e.stack || e.message));
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// ========================================================================
// SISTEMA DE IMPRESSÃO NATIVO (via BrowserWindow oculto + Windows Printer)
// Não depende de Zadig, WinUSB ou libusb. Usa o driver nativo do Windows.
// ========================================================================

function gerarHTMLRecibo(vendaData) {
  const dataFormatada = new Date(vendaData.data_hora).toLocaleString('pt-BR');
  
  let itensHTML = '';
  if (vendaData.itens && vendaData.itens.length > 0) {
    vendaData.itens.forEach(item => {
      const nome = (item.produto ? item.produto.nome : (item.nome || 'PRODUTO')).toUpperCase();
      const preco = parseFloat(item.preco_venda_unitario || item.preco_venda || 0);
      const qtd = parseFloat(item.quantidade || 0);
      const sub = parseFloat(item.subtotal || 0);
      const un = (item.produto && item.produto.tipo_venda === 'PESO') || item.tipo_venda === 'PESO' ? 'kg' : 'un';
      const qtdStr = un === 'kg' ? qtd.toFixed(3) : qtd.toFixed(0);
      
      itensHTML += `
        <div style="margin-bottom:4px;">
          <div style="font-weight:bold;">${nome}</div>
          <div style="display:flex;justify-content:space-between;">
            <span>${qtdStr}${un} x ${preco.toFixed(2)}</span>
            <span style="font-weight:bold;">R$ ${sub.toFixed(2)}</span>
          </div>
        </div>`;
    });
  }

  const descVal = parseFloat(vendaData.desconto || 0);
  const totalVal = parseFloat(vendaData.total || 0);
  const subTotalReal = totalVal + descVal;

  let descontoHTML = '';
  if (descVal > 0) {
    descontoHTML = `<div style="display:flex;justify-content:space-between;"><span>Desconto:</span><span>R$ ${descVal.toFixed(2)}</span></div>`;
  }

  let pagamentoHTML = '';
  if (vendaData.pagamentos && vendaData.pagamentos.length > 0) {
    pagamentoHTML = '<div style="margin-top:8px;border-top:1px dashed #000;padding-top:6px;"><div style="font-weight:bold;margin-bottom:4px;">FORMA DE PAGAMENTO:</div>';
    vendaData.pagamentos.forEach(pg => {
      pagamentoHTML += `<div style="display:flex;justify-content:space-between;"><span>${pg.metodo.toUpperCase()}</span><span>R$ ${parseFloat(pg.valor).toFixed(2)}</span></div>`;
    });

    const somaPag = vendaData.pagamentos.reduce((sum, p) => sum + parseFloat(p.valor), 0);
    const troco = somaPag - totalVal;
    if (troco > 0.05) {
      pagamentoHTML += `<div style="font-weight:bold;margin-top:4px;">TROCO: R$ ${troco.toFixed(2)}</div>`;
    }
    pagamentoHTML += '</div>';
  } else if (vendaData.status_pagamento === 'FIADO') {
    pagamentoHTML = '<div style="margin-top:8px;border-top:1px dashed #000;padding-top:6px;font-weight:bold;">PAGAMENTO: FIADO</div>';
    if (vendaData.cliente_nome) {
      pagamentoHTML += `<div>CLIENTE: ${vendaData.cliente_nome.toUpperCase()}</div>`;
    }
  }

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    @page {
      margin: 0;
    }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: 'Courier New', monospace;
      font-size: 12px;
      width: 100%;
      max-width: 72mm;
      padding: 3mm;
      color: #000;
      -webkit-print-color-adjust: exact;
    }
    .header { text-align: center; margin-bottom: 8px; }
    .header h1 { font-size: 18px; font-weight: bold; margin-bottom: 2px; }
    .sep { text-align: center; color: #999; margin: 4px 0; overflow: hidden; }
    .total-line { display: flex; justify-content: space-between; font-weight: bold; font-size: 14px; border-top: 1px solid #000; padding-top: 4px; margin-top: 4px; }
    .footer { text-align: center; margin-top: 12px; font-size: 10px; }
  </style>
</head>
<body>
  <div class="header">
    <h1>HORTIFRUTI JH</h1>
    <div class="sep">--------------------------------</div>
    <div style="font-weight:bold;">COMPROVANTE DE VENDA</div>
    <div>${dataFormatada}</div>
    <div class="sep">--------------------------------</div>
  </div>

  <div>${itensHTML}</div>

  <div class="sep">--------------------------------</div>

  <div style="text-align:right;">
    <div>Subtotal: R$ ${subTotalReal.toFixed(2)}</div>
    ${descontoHTML}
  </div>
  
  <div class="total-line">
    <span>TOTAL:</span>
    <span>R$ ${totalVal.toFixed(2)}</span>
  </div>

  ${pagamentoHTML}

  <div class="footer">
    <br>OBRIGADO PELA PREFERENCIA!<br>VOLTE SEMPRE<br><br>
  </div>
</body>
</html>`;
}

function gerarHTMLTeste() {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    @page { margin: 0; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Courier New', monospace; font-size: 14px; width: 100%; max-width: 72mm; padding: 3mm; text-align: center; }
  </style>
</head>
<body>
  <h1 style="font-size:18px;margin-bottom:8px;">HORTIFRUTI JH</h1>
  <p style="font-weight:bold;font-size:16px;">TESTE DE IMPRESSAO OK</p>
  <br><br><br>
</body>
</html>`;
}

function imprimirHTML(htmlContent, event, eventName) {
  const printWindow = new BrowserWindow({
    show: false,
    width: 302,
    height: 600,
    webPreferences: { nodeIntegration: false, contextIsolation: true }
  });

  printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));

  printWindow.webContents.on('did-finish-load', () => {
    // Imprime silenciosamente na impressora padrão do Windows
    printWindow.webContents.print(
      {
        silent: true,
        printBackground: true,
        margins: { marginType: 'none' }
      },
      (success, failureReason) => {
        if (success) {
          event.reply(eventName || 'print-receipt-success');
        } else {
          logError('Falha na impressão: ' + failureReason);
          event.reply('print-receipt-error', 'Falha ao imprimir: ' + (failureReason || 'Impressora não respondeu. Verifique se ela está ligada e definida como padrão no Windows.'));
        }
        if (!printWindow.isDestroyed()) printWindow.close();
      }
    );
  });

  printWindow.webContents.on('did-fail-load', () => {
    event.reply('print-receipt-error', 'Erro interno ao preparar o cupom para impressão.');
    if (!printWindow.isDestroyed()) printWindow.close();
  });
}

ipcMain.on('print-receipt', (event, vendaData) => {
  try {
    const html = gerarHTMLRecibo(vendaData);
    imprimirHTML(html, event, 'print-receipt-success');
  } catch (e) {
    logError('Erro ao gerar recibo: ' + e.message);
    event.reply('print-receipt-error', 'Erro ao gerar cupom: ' + e.message);
  }
});

ipcMain.on('test-printer', (event) => {
  try {
    const html = gerarHTMLTeste();
    imprimirHTML(html, event, 'print-receipt-success');
  } catch (e) {
    logError('Erro no teste de impressão: ' + e.message);
    event.reply('print-receipt-error', 'Erro no teste: ' + e.message);
  }
});
