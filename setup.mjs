#!/usr/bin/env node
// Mostra o código de pareamento e a configuração das IDEs. Com --install, grava a configuração.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getToken } from './server/config.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const unknown = args.filter((a) => !['--install', '--readonly'].includes(a));
if (unknown.length) { console.error(`Opção desconhecida: ${unknown.join(' ')}. Use --install e/ou --readonly.`); process.exit(1); }

const home = os.homedir();
// Caminho completo do Node: funciona mesmo que ele não esteja no PATH (ex.: versão portátil).
const entry = { command: process.execPath, args: [path.join(root, 'server', 'index.mjs')] };
if (args.includes('--readonly')) entry.env = { FIGMA_MCP_READONLY: '1' };

const vscodeUser = process.platform === 'win32'
  ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Code', 'User')
  : process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'Code', 'User')
    : path.join(home, '.config', 'Code', 'User');

const targets = [
  { name: 'Antigravity', file: path.join(home, '.gemini', 'config', 'mcp_config.json'), key: 'mcpServers', entry },
  { name: 'GitHub Copilot (CLI e VS Code recente)', file: path.join(home, '.copilot', 'mcp-config.json'), key: 'mcpServers', entry: { type: 'stdio', ...entry, tools: ['*'] } },
  { name: 'GitHub Copilot (VS Code, mcp.json do perfil)', file: path.join(vscodeUser, 'mcp.json'), key: 'servers', entry: { type: 'stdio', ...entry } },
];

for (const t of targets) {
  console.log(`\n== ${t.name} ==\n${t.file}`);
  const snippet = JSON.stringify({ [t.key]: { 'figma-local': t.entry } }, null, 2);
  if (!args.includes('--install')) { console.log(snippet); continue; }
  try {
    const old = fs.existsSync(t.file) ? fs.readFileSync(t.file, 'utf8') : '';
    const config = old.trim() ? JSON.parse(old.replace(/^\uFEFF/, '')) // o Windows pode gravar BOM
      : {};
    config[t.key] = { ...config[t.key], 'figma-local': t.entry };
    fs.mkdirSync(path.dirname(t.file), { recursive: true });
    if (old && !fs.existsSync(`${t.file}.bak`)) fs.writeFileSync(`${t.file}.bak`, old); // preserva o original
    fs.writeFileSync(t.file, JSON.stringify(config, null, 2) + '\n');
    console.log(`Gravado.${old ? ` Original em ${t.file}.bak` : ''}`);
  } catch (e) {
    process.exitCode = 1;
    console.log(`Não alterado (${e.message}). Adicione manualmente:\n${snippet}`);
  }
}

console.log(`\n== Figma Desktop ==\nPlugins > Development > Import plugin from manifest...\n${path.join(root, 'plugin', 'manifest.json')}`);
console.log(`\nCódigo de pareamento (cole no plugin, só na primeira vez):\n${getToken()}\n`);
