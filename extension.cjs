// Extensão para VS Code e Antigravity: roda o servidor MCP no Node embutido do editor.
const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ID = 'figma-local';
let hub;

exports.activate = async function activate(context) {
  const output = vscode.window.createOutputChannel('Figma MCP Local');
  context.subscriptions.push(output);
  const log = (m) => output.appendLine(m);

  const { getToken, HOME, PORT } = await import('./server/config.mjs');
  const { Hub } = await import('./server/hub.mjs');
  const { createMcp } = await import('./server/mcp.mjs');

  const token = getToken();
  const readOnly = vscode.workspace.getConfiguration('figmaMcp').get('readOnly', false);
  hub = new Hub({ port: PORT, token, log });
  hub.mcp = createMcp({ hub, readOnly });
  await hub.start();

  const url = `http://127.0.0.1:${PORT}/mcp`;
  const headers = { Authorization: `Bearer ${token}` };

  // A pasta da extensão muda a cada versão; o Figma precisa de um caminho fixo.
  const pluginDir = path.join(HOME, 'plugin');
  fs.cpSync(path.join(context.extensionPath, 'plugin'), pluginDir, { recursive: true });
  const manifest = path.join(pluginDir, 'manifest.json');

  if (vscode.lm?.registerMcpServerDefinitionProvider && vscode.McpHttpServerDefinition) {
    context.subscriptions.push(vscode.lm.registerMcpServerDefinitionProvider(ID, {
      provideMcpServerDefinitions: () => [
        new vscode.McpHttpServerDefinition('Figma Local', vscode.Uri.parse(url), headers, context.extension.packageJSON.version),
      ],
    }));
  } else {
    log('Este editor não aceita MCP registrado por extensão. Use "Figma MCP: Configurar Antigravity".');
  }

  const commands = {
    'figmaMcp.copyCode': async () => {
      await vscode.env.clipboard.writeText(token);
      vscode.window.showInformationMessage('Código copiado. Cole no plugin MCP Local, no Figma.');
    },
    'figmaMcp.openPlugin': async () => {
      await vscode.env.clipboard.writeText(manifest);
      await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(manifest));
      vscode.window.showInformationMessage(`No Figma Desktop: Plugins > Development > Import plugin from manifest... O caminho foi copiado: ${manifest}`);
    },
    'figmaMcp.configureAntigravity': async () => {
      const file = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
      try {
        writeAntigravity(file, { serverUrl: url, headers });
        vscode.window.showInformationMessage(`Antigravity configurado em ${file}. Reinicie-o para carregar as ferramentas.`);
      } catch (e) {
        vscode.window.showErrorMessage(`Não foi possível alterar ${file}: ${e.message}`);
      }
    },
    'figmaMcp.menu': async () => {
      const pick = await vscode.window.showQuickPick([
        { label: '1. Abrir plugin do Figma', description: 'Mostra o manifest.json para importar no Figma', command: 'figmaMcp.openPlugin' },
        { label: '2. Copiar código de pareamento', description: 'Para colar no plugin', command: 'figmaMcp.copyCode' },
        { label: '3. Configurar Antigravity', description: 'Só se você usa o Antigravity', command: 'figmaMcp.configureAntigravity' },
      ], { title: 'Figma MCP Local' });
      if (pick) await vscode.commands.executeCommand(pick.command);
    },
  };
  for (const [id, run] of Object.entries(commands)) context.subscriptions.push(vscode.commands.registerCommand(id, run));

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  status.name = 'Figma MCP Local';
  status.command = 'figmaMcp.menu';
  context.subscriptions.push(status);
  status.text = '$(debug-disconnect) Figma';
  status.show();
  const refresh = async () => {
    try {
      const s = await hub.call('__status');
      status.text = s.connected ? '$(check) Figma' : '$(debug-disconnect) Figma';
      status.tooltip = s.connected ? `Conectado: ${s.files.map((f) => f.file).join(', ')}` : 'Abra o plugin MCP Local no Figma. Clique para configurar.';
    } catch (e) {
      status.text = '$(warning) Figma';
      status.tooltip = e.message;
    }
  };
  const timer = setInterval(refresh, 10_000);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
  refresh();

  if (!context.globalState.get('welcomed')) {
    context.globalState.update('welcomed', true);
    vscode.window.showInformationMessage('Figma MCP Local instalado. Falta conectar o Figma.', 'Configurar')
      .then((b) => b && vscode.commands.executeCommand('figmaMcp.menu'));
  }
  return { url, headers, pluginDir };
};

exports.deactivate = () => hub?.stop();

function writeAntigravity(file, entry) {
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const config = old.trim() ? JSON.parse(old.replace(/^\uFEFF/, '')) : {};
  config.mcpServers = { ...config.mcpServers, [ID]: entry };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (old && !fs.existsSync(`${file}.bak`)) fs.writeFileSync(`${file}.bak`, old);
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
}
