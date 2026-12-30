#!/usr/bin/env node
// Servidor MCP via stdio (JSON-RPC, uma mensagem por linha). stdout é só protocolo; logs vão para stderr.
import readline from 'node:readline';
import { getToken, PORT, READ_ONLY } from './config.mjs';
import { Hub } from './hub.mjs';
import { createMcp } from './mcp.mjs';

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const hub = new Hub({ port: PORT, token: getToken(), log: (m) => process.stderr.write(`[figma-mcp-local] ${m}\n`) });
const mcp = hub.mcp = createMcp({ hub, readOnly: READ_ONLY });

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } });
  }
  const reply = await mcp(msg);
  if (reply) send(reply);
}).on('close', () => process.exit(0));

await hub.start();
