import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PORT = Number(process.env.FIGMA_MCP_PORT) || 38917;
export const READ_ONLY = /^(1|true)$/i.test(process.env.FIGMA_MCP_READONLY || '');
export const HOME = process.env.FIGMA_MCP_HOME || path.join(os.homedir(), '.figma-mcp-local');

/** Código de pareamento, criado uma única vez e compartilhado por todos os processos do usuário. */
export function getToken() {
  const file = path.join(HOME, 'token');
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(file, crypto.randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  const token = fs.readFileSync(file, 'utf8').trim();
  if (!token) throw new Error(`Arquivo de token vazio: ${file}. Apague-o e tente de novo.`);
  return token;
}
