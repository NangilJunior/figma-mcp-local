// Ponte HTTP em localhost entre os servidores MCP e o plugin do Figma.
//
// Cada IDE inicia o seu próprio processo. O primeiro que abre a porta vira o "hub";
// os demais encaminham as chamadas para ele e assumem a porta se ele encerrar.
import crypto from 'node:crypto';
import http from 'node:http';

const POLL_MS = 25_000;          // duração de cada long-poll do plugin
const SESSION_GRACE_MS = 8_000;  // tolerância entre dois polls
const CALL_TIMEOUT_MS = Number(process.env.FIGMA_MCP_TIMEOUT_MS) || 60_000;
const WAIT_PLUGIN_MS = 3_500;    // espera o plugin (re)conectar antes de falhar
const MAX_BODY = 100 * 1024 * 1024;
const MARK = 'x-figma-mcp-local';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Hub {
  constructor({ port, token, log = () => {} }) {
    Object.assign(this, { port, token, log });
    this.server = null;
    this.sessions = new Map();
    this.agent = new http.Agent(); // agente próprio: nunca passa pelo proxy corporativo
  }

  async start() {
    await this.tryListen();
    this.timer = setInterval(() => (this.server ? this.sweep() : this.tryListen()), 1_500);
    this.timer.unref();
  }

  /** Libera a porta para que outra janela ou IDE assuma. */
  stop() {
    clearInterval(this.timer);
    this.stopped = true;
    for (const s of [...this.sessions.values()]) this.drop(s);
    const s = this.server;
    this.server = null;
    if (!s) return Promise.resolve();
    return new Promise((r) => { s.close(() => r()); s.closeAllConnections(); });
  }

  tryListen() {
    if (this.stopped) return Promise.resolve(false);
    if (this.server) return Promise.resolve(true);
    return (this.listening ??= new Promise((resolve) => {
      const s = http.createServer((q, r) => this.handle(q, r).catch((e) => {
        if (!r.headersSent) this.json(r, e.status || 500, { error: e.message });
      }));
      s.once('error', (e) => {
        if (e.code !== 'EADDRINUSE') this.log(`porta ${this.port}: ${e.message}`);
        resolve(false);
      });
      s.listen(this.port, '127.0.0.1', () => {
        this.server = s;
        this.log(`hub ativo em 127.0.0.1:${this.port}`);
        resolve(true);
      });
    }).finally(() => { this.listening = null; }));
  }

  // ---------- chamadas vindas das ferramentas MCP ----------

  async call(method, params, file) {
    for (let i = 0; i < 3; i++) {
      if (this.server) return this.dispatch(method, params, file);
      try {
        return await this.forward({ method, params, file });
      } catch (e) {
        // ECONNREFUSED = nada foi enviado, então é seguro repetir como novo hub.
        if (e.code !== 'ECONNREFUSED') throw e;
        await this.tryListen();
      }
    }
    throw new Error(`Não foi possível abrir nem alcançar a porta ${this.port}.`);
  }

  forward(payload) {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port: this.port, path: '/rpc', method: 'POST', agent: this.agent,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        timeout: CALL_TIMEOUT_MS + 10_000,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          if (!res.headers[MARK]) {
            return reject(new Error(`A porta ${this.port} está em uso por outro programa. Feche-o ou troque a porta (veja o README).`));
          }
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (res.statusCode === 200) resolve(body.result);
            else reject(new Error(body.error || `HTTP ${res.statusCode}`));
          } catch (e) { reject(e); }
        });
      });
      req.on('timeout', () => req.destroy(new Error('Tempo esgotado falando com o hub local.')));
      req.on('error', reject);
      req.end(JSON.stringify(payload));
    });
  }

  alive() {
    const now = Date.now();
    return [...this.sessions.values()].filter((s) => s.waiting || now - s.lastSeen < SESSION_GRACE_MS);
  }

  async dispatch(method, params, file) {
    const limit = Date.now() + WAIT_PLUGIN_MS;
    while (!this.alive().length && Date.now() < limit) await sleep(100);
    const live = this.alive();
    const list = live.map((s) => ({ file: s.file, sessionId: s.id, page: s.page, editor: s.editor }));
    if (method === '__status') return { connected: live.length > 0, files: list };

    if (!live.length) {
      throw new Error('Nenhum arquivo do Figma conectado. Peça ao usuário para abrir o arquivo no Figma Desktop e executar Plugins > Development > MCP Local, conferindo se o código de pareamento foi informado.');
    }
    const matches = file ? live.filter((s) => s.id === file || s.file === file) : live;
    if (matches.length !== 1) {
      throw new Error(`${matches.length ? 'Há mais de um arquivo possível' : `Arquivo "${file}" não está conectado`}. Informe "file" com um destes sessionId: ${JSON.stringify(list)}`);
    }
    return this.send(matches[0], method, params);
  }

  send(session, method, params) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        session.pending.delete(id);
        session.queue = session.queue.filter((c) => c.id !== id);
        reject(new Error(`O Figma não respondeu "${method}" em ${CALL_TIMEOUT_MS / 1000}s. A operação ainda pode ter sido aplicada: confira o arquivo antes de repetir.`));
      }, CALL_TIMEOUT_MS);
      session.pending.set(id, { resolve, reject, timer });
      session.queue.push({ id, method, params: params || {} });
      this.flush(session);
    });
  }

  flush(session) {
    if (!session.waiting || !session.queue.length) return;
    const res = session.waiting;
    session.waiting = null;
    session.lastSeen = Date.now();
    this.json(res, 200, { commands: session.queue.splice(0) });
  }

  sweep() {
    const live = new Set(this.alive());
    for (const s of this.sessions.values()) if (!live.has(s)) this.drop(s);
  }

  drop(session) {
    this.sessions.delete(session.id);
    for (const p of session.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('O plugin do Figma foi fechado durante a operação.'));
    }
    session.pending.clear();
  }

  // ---------- HTTP ----------

  json(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', [MARK]: '1' });
    res.end(JSON.stringify(body));
  }

  authorized(req) {
    const a = Buffer.from(String(req.headers.authorization || ''));
    const b = Buffer.from(`Bearer ${this.token}`);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async handle(req, res) {
    // Host fixo bloqueia DNS rebinding; Origin restrito bloqueia sites comuns.
    // A interface de um plugin do Figma roda com origem opaca ("null").
    if (![`localhost:${this.port}`, `127.0.0.1:${this.port}`].includes(req.headers.host)) {
      return this.json(res, 403, { error: 'Host inválido' });
    }
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (origin !== 'null' && origin !== 'https://www.figma.com') return this.json(res, 403, { error: 'Origem não permitida' });
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-methods': 'POST',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-allow-private-network': 'true',
        'access-control-max-age': '600',
      });
      return res.end();
    }
    if (!this.authorized(req)) return this.json(res, 401, { error: 'Código de pareamento inválido' });
    if (req.method !== 'POST') return this.json(res, 405, { error: 'Use POST' });

    const body = await readJson(req);
    if (req.url === '/mcp' && this.mcp) { // MCP Streamable HTTP, sem estado
      const reply = await this.mcp(body);
      if (reply) return this.json(res, 200, reply);
      res.writeHead(202);
      return res.end();
    }
    if (req.url === '/poll') return this.poll(body, res);
    if (req.url === '/result') return this.result(body, res);
    if (req.url === '/rpc') {
      try {
        return this.json(res, 200, { result: (await this.dispatch(body.method, body.params, body.file)) ?? null });
      } catch (e) {
        return this.json(res, 422, { error: e.message });
      }
    }
    this.json(res, 404, { error: 'Rota inexistente' });
  }

  poll(body, res) {
    if (typeof body.session !== 'string' || !body.session) return this.json(res, 400, { error: 'session obrigatória' });
    let s = this.sessions.get(body.session);
    if (!s) {
      s = { id: body.session, queue: [], pending: new Map(), waiting: null };
      this.sessions.set(s.id, s);
    }
    Object.assign(s, { file: body.file, page: body.page, editor: body.editor, lastSeen: Date.now() });
    if (body.bye) { this.drop(s); return this.json(res, 200, {}); }
    if (s.waiting) this.json(s.waiting, 200, { commands: [] });
    s.waiting = res;
    const timer = setTimeout(() => {
      if (s.waiting !== res) return;
      s.waiting = null;
      s.lastSeen = Date.now();
      this.json(res, 200, { commands: [] });
    }, POLL_MS);
    res.on('close', () => {
      clearTimeout(timer);
      if (s.waiting === res) { s.waiting = null; s.lastSeen = Date.now(); }
    });
    this.flush(s);
  }

  result(body, res) {
    const s = this.sessions.get(body.session);
    const p = s?.pending.get(body.id);
    if (p) {
      s.pending.delete(body.id);
      clearTimeout(p.timer);
      if (body.error) p.reject(new Error(body.error));
      else p.resolve(body.result ?? null);
    }
    this.json(res, 200, { ok: Boolean(p) });
  }
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Conteúdo grande demais'), { status: 413 });
    chunks.push(c);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (v && typeof v === 'object') return v;
  } catch { /* cai no erro abaixo */ }
  throw Object.assign(new Error('JSON inválido'), { status: 400 });
}
