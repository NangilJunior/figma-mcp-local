// Ponta a ponta: MCP via stdio -> hub HTTP -> script real do ui.html -> code.js real, com uma API do Figma simulada.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { after, before, test } from 'node:test';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname ?? path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-mcp-'));
const PORT = 20000 + Math.floor(Math.random() * 20000);
const TOKEN = 'segredo-de-teste';
fs.writeFileSync(path.join(tmp, 'token'), TOKEN);
const children = [];
const plugins = [];

function client(env = {}) {
  const p = spawn(process.execPath, [path.join(root, 'server/index.mjs')], {
    env: { ...process.env, FIGMA_MCP_HOME: tmp, FIGMA_MCP_PORT: String(PORT), ...env }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(p);
  let id = 0;
  const waiting = new Map();
  readline.createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const rpc = (method, params) => new Promise((r) => { waiting.set(++id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const raw = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
  const tool = async (name, args) => {
    const r = await raw(name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return r.content[0].type === 'text' ? JSON.parse(r.content[0].text) : r;
  };
  return { p, rpc, raw, tool };
}

function fakeFigma(fileName, editorType = 'figma') {
  const mixed = Symbol('mixed');
  const nodes = new Map(), vars = new Map(), cols = [];
  let n = 1;
  class Node {
    constructor(type, extra = {}) {
      Object.assign(this, { id: `1:${n++}`, type, name: type, x: 0, y: 0, width: 100, height: 100, visible: true, opacity: 1, fills: [], strokes: [], effects: [], strokeWeight: 1, removed: false }, extra);
      nodes.set(this.id, this);
    }
    appendChild(c) { this.insertChild(this.children.length, c); }
    insertChild(i, c) { if (c.parent) c.parent.children = c.parent.children.filter((x) => x !== c); this.children.splice(i, 0, c); c.parent = this; }
    remove() { this.removed = true; nodes.delete(this.id); if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this); }
    resize(w, h) { this.width = w; this.height = h; }
    findAll(f) { return (this.children || []).flatMap((c) => [...(f(c) ? [c] : []), ...c.findAll(f)]); }
    findAllWithCriteria({ types }) { return this.findAll((x) => types.includes(x.type)); }
    async exportAsync() { return new Uint8Array([1, 2, 3]); }
    async loadAsync() {}
    async getCSSAsync() { return { width: `${this.width}px` }; }
    getRangeAllFontNames() { return [this.fontName]; }
    setBoundVariable(f, v) { this.boundVariables = { ...this.boundVariables, [f]: { id: v.id } }; }
    clone() { const c = new Node(this.type, { ...this, id: `1:${n++}`, parent: undefined }); page.appendChild(c); return c; }
  }
  const frame = (type) => new Node(type, { children: [], layoutMode: 'NONE', cornerRadius: 0 });
  const page = new Node('PAGE', { name: 'Página 1', children: [], selection: [] });
  const add = (x) => { page.appendChild(x); return x; };
  const rootNode = { name: fileName, children: [page] };
  const storage = {};
  return {
    page, storage, api: {
      mixed, editorType, root: rootNode, currentPage: page, viewport: { center: { x: 5, y: 6 }, scrollAndZoomIntoView() {} },
      showUI() {}, on() {}, commitUndo() {}, ui: {},
      clientStorage: { getAsync: async (k) => storage[k], setAsync: async (k, v) => { storage[k] = v; } },
      getNodeByIdAsync: async (id) => nodes.get(id) || null, getStyleByIdAsync: async () => null,
      loadFontAsync: async (f) => { if (f.family === 'Inexistente') throw new Error('x'); }, loadAllPagesAsync: async () => {},
      createFrame: () => add(frame('FRAME')), createRectangle: () => add(new Node('RECTANGLE', { cornerRadius: 0 })), createEllipse: () => add(new Node('ELLIPSE')),
      createText: () => add(new Node('TEXT', { characters: '', fontName: { family: 'Inter', style: 'Regular' }, fontSize: 12, lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PIXELS', value: 0 }, textAlignHorizontal: 'LEFT' })),
      createImage: () => ({ hash: 'abc' }), base64Decode: (s) => new Uint8Array(Buffer.from(s, 'base64')), base64Encode: (b) => Buffer.from(b).toString('base64'),
      getLocalPaintStylesAsync: async () => [], getLocalTextStylesAsync: async () => [], getLocalEffectStylesAsync: async () => [],
      variables: {
        getVariableByIdAsync: async (id) => vars.get(id) || null, getLocalVariablesAsync: async () => [...vars.values()], getLocalVariableCollectionsAsync: async () => cols,
        createVariableCollection: (name) => { const c = { id: `C${cols.length}`, name, defaultModeId: 'm0', modes: [{ modeId: 'm0', name: 'Mode 1' }], addMode(x) { const modeId = `m${this.modes.length}`; this.modes.push({ modeId, name: x }); return modeId; } }; cols.push(c); return c; },
        createVariable: (name, c, resolvedType) => { const v = { id: `V${vars.size}`, name, resolvedType, variableCollectionId: c.id, valuesByMode: {}, setValueForMode(m, x) { this.valuesByMode[m] = x; } }; vars.set(v.id, v); return v; },
        createVariableAlias: (v) => ({ type: 'VARIABLE_ALIAS', id: v.id }),
        setBoundVariableForPaint: (p, k, v) => ({ ...p, boundVariables: { [k]: { id: v.id } } }),
      },
    },
  };
}

function plugin(fileName, { token = TOKEN, editor } = {}) {
  const f = fakeFigma(fileName, editor);
  f.storage.token = token;
  const els = {};
  const abort = new AbortController();
  const html = fs.readFileSync(path.join(root, 'plugin/ui.html'), 'utf8');
  const script = /<script>([\s\S]*)<\/script>/.exec(html)[1].replace('localhost:38917', `127.0.0.1:${PORT}`);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const win = {
    crypto: globalThis.crypto, setTimeout, Uint8Array, console,
    fetch: (u, o) => fetch(u, { ...o, headers: { ...o.headers, origin: 'null' }, signal: abort.signal }),
    document: { getElementById: (i) => (els[i] ??= {}) },
    parent: { postMessage: (m) => { const c = clone(m.pluginMessage); setImmediate(() => f.api.ui.onmessage(c)); } },
  };
  win.window = win;
  f.api.ui.postMessage = (m) => { const c = clone(m); setImmediate(() => win.onmessage({ data: { pluginMessage: c } })); };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'plugin/code.js'), 'utf8'), { figma: f.api, __html__: '' });
  vm.runInNewContext(script, win);
  const p = { ...f, els, close() { vm.runInContext('run++', win); abort.abort(); } };
  plugins.push(p);
  return p;
}

const until = async (f, ms = 15000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('tempo esgotado'); await new Promise((r) => setTimeout(r, 100)); } };

let a, b, fig;
before(async () => {
  a = client();
  await a.rpc('initialize', { protocolVersion: '2025-06-18' });
  await until(() => new Promise((r) => http.get({ port: PORT, host: '127.0.0.1' }, () => r(true)).on('error', () => r(false))));
  b = client();
  fig = plugin('App');
  await until(() => fig.els.status?.textContent === 'Conectado');
});
after(() => { plugins.forEach((p) => p.close()); children.forEach((c) => c.kill()); fs.rmSync(tmp, { recursive: true }); });

test('schemas usam só o subconjunto aceito pelo Gemini', async () => {
  const { result } = await a.rpc('tools/list');
  assert.ok(result.tools.length >= 18);
  const walk = (s) => {
    assert.equal(typeof s.type, 'string');
    for (const k of ['$ref', 'oneOf', 'anyOf', 'allOf']) assert.ok(!(k in s));
    if (s.type === 'array') walk(s.items);
    Object.values(s.properties || {}).forEach(walk);
  };
  result.tools.forEach((t) => walk(t.inputSchema));
});

test('cria árvore, lê, edita, busca e apaga', async () => {
  const card = await a.tool('create_node', {
    type: 'FRAME', name: 'Card', layoutMode: 'VERTICAL', gap: 8, padding: [16, 16, 16, 16], width: 320, fill: '#ffffff',
    children: [{ type: 'TEXT', characters: 'Olá', fontSize: 20, fill: '#111827' }, { type: 'RECTANGLE', width: 50, height: 50, cornerRadius: 4 }],
  });
  assert.equal(card.children[0].characters, 'Olá');
  assert.equal(card.fills[0], '#FFFFFF');
  assert.deepEqual(card.layout.padding, [16, 16, 16, 16]);
  const up = await a.tool('update_node', { nodeId: card.children[0].id, characters: 'Tchau', fill: '#FF000080' });
  assert.deepEqual([up.characters, up.fills[0]], ['Tchau', '#FF000080']);
  assert.equal((await a.tool('find_nodes', { query: 'tchau' })).total, 1);
  assert.equal((await a.tool('get_node', { nodeId: `https://figma.com/design/x/y?node-id=${card.id.replace(':', '-')}&t=1` })).nodes[0].name, 'Card');
  fig.page.selection = [fig.page.children[0]];
  assert.equal((await a.tool('get_selection')).nodes[0].id, card.id);
  await a.tool('delete_nodes', { nodeIds: [card.id] });
  assert.equal(fig.page.children.length, 0);
});

test('falha na criação não deixa restos', async () => {
  await assert.rejects(a.tool('create_node', { type: 'FRAME', children: [{ type: 'TEXT', fontFamily: 'Inexistente' }] }), /Fonte indisponível/);
  await assert.rejects(a.tool('create_node', { type: 'FRAME', children: [{ type: 'TEXT', corr: 1 }] }), /desconhecida "corr"/);
  assert.equal(fig.page.children.length, 0);
});

test('tokens: referências, modos e vínculo', async () => {
  const r = await a.tool('set_variables', { collection: 'Tema', variables: [
    { name: 'primary', type: 'COLOR', values: [{ value: '{blue}' }, { mode: 'Dark', value: '#000000' }] },
    { name: 'blue', type: 'COLOR', values: [{ value: '#0000FF' }] },
  ] });
  const t = await a.tool('get_design_tokens');
  assert.deepEqual(t.collections[0].variables[0].values, { 'Mode 1': '{blue}', Dark: '#000000' });
  const n = await a.tool('create_node', { type: 'RECTANGLE', variables: [{ field: 'fill', variableId: r.variables[0].id }] });
  assert.equal(n.fills[0].variable, 'primary');
});

test('screenshot, exportação e imagem local', async () => {
  const id = fig.page.children[0].id;
  assert.equal((await a.raw('get_screenshot', { nodeId: id })).content[0].mimeType, 'image/png');
  const out = path.join(tmp, 'sub', 'a.svg');
  await a.tool('export_asset', { nodeId: id, path: out });
  assert.equal(fs.statSync(out).size, 3);
  await assert.rejects(a.tool('export_asset', { nodeId: id, path: out }), /já existe/);
  await assert.rejects(a.tool('set_image', { nodeId: id, path: out }), /não é PNG/);
  const png = path.join(tmp, 'a.png');
  fs.writeFileSync(png, Buffer.from('89504e470d0a', 'hex'));
  await a.tool('set_image', { nodeId: id, path: png });
  assert.equal(fig.page.children[0].fills[0].type, 'IMAGE');
});

test('duas IDEs ao mesmo tempo', async () => {
  const r = await Promise.all([a.tool('get_document'), b.tool('get_document'), b.tool('figma_status')]);
  assert.equal(r[1].name, 'App');
  assert.equal(r[2].files.length, 1);
});

test('dois arquivos exigem escolha; Dev Mode não edita', async () => {
  const dev = plugin('Outro', { editor: 'dev' });
  await until(async () => (await a.tool('figma_status')).files.length === 2);
  await assert.rejects(a.tool('get_document'), /mais de um/);
  assert.equal((await b.tool('get_document', { file: 'Outro' })).name, 'Outro');
  await assert.rejects(a.tool('create_page', { file: 'Outro', name: 'x' }), /somente leitura/);
  dev.close();
  await until(async () => (await a.tool('figma_status')).files.length === 1);
});

test('rejeita código errado, sites e Host forjado', async () => {
  const bad = plugin('Intruso', { token: 'errado' });
  await until(() => bad.els.status?.textContent === 'Código incorreto');
  const status = (headers) => new Promise((r) => http.request({ port: PORT, host: '127.0.0.1', path: '/rpc', method: 'POST', headers }, (x) => { x.resume(); r(x.statusCode); }).end('{}'));
  const authorization = `Bearer ${TOKEN}`;
  assert.equal(await status({}), 401);
  assert.equal(await status({ authorization, origin: 'https://evil.com' }), 403);
  assert.equal(await status({ authorization, host: 'evil.com' }), 403);
});

test('MCP por HTTP: chamada, notificação, método e autenticação', async () => {
  const post = (body, h = {}, method = 'POST') => fetch(`http://127.0.0.1:${PORT}/mcp`, { method, headers: { authorization: `Bearer ${TOKEN}`, ...h }, body: body && JSON.stringify(body) });
  const init = await (await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const r = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_document' } })).json();
  assert.equal(JSON.parse(r.result.content[0].text).name, 'App');
  assert.equal((await post(undefined, {}, 'GET')).status, 405);
  assert.equal((await post({}, { authorization: 'x' })).status, 401);
});

test('modo somente leitura esconde a escrita', async () => {
  const ro = client({ FIGMA_MCP_READONLY: '1' });
  const names = (await ro.rpc('tools/list')).result.tools.map((t) => t.name);
  assert.ok(names.includes('get_node') && !names.includes('create_node') && !names.includes('delete_nodes'));
  assert.ok((await ro.rpc('tools/call', { name: 'create_node', arguments: { type: 'FRAME' } })).error);
  ro.p.kill();
});

test('a segunda IDE assume quando a primeira fecha', async () => {
  a.p.stdin.end();
  await new Promise((r) => a.p.on('exit', r));
  await until(async () => { try { return (await b.tool('get_document')).name === 'App'; } catch { return false; } });
});
