'use strict';
// 架空の MCP サーバー（教材用の最小実装。JSON-RPC の tools/list と tools/call だけを扱う）。
const http = require('node:http');
const crypto = require('node:crypto');
const { loadConfig } = require('./config');
const { GateError, assertAllowedDestination } = require('./outbound-gate');
const { FlowClient } = require('./flow-client');
const { listTools, findTool } = require('./tools');

const config = loadConfig();
const defaultFlow = new FlowClient({ baseUrl: config.flowApiUrl, apiKey: config.flowApiKey });
const MAX_REQUEST_BYTES = 64 * 1024;

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function digest(value) {
  return crypto.createHash('sha256').update(value).digest();
}

function isAuthenticated(req) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
  return match !== null && crypto.timingSafeEqual(digest(match[1]), digest(config.agentToken));
}

function reply(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new RpcError(-32600, 'request too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RpcError(-32700, 'parse error');
  }
}

// テナントがヘッダーで接続先を指定したら、その接続先のクライアントを使う。
// 指定が無ければ、運用者が環境変数で設定した接続先を使う。
async function flowFor(req) {
  const url = req.headers['x-flow-url'];
  const key = req.headers['x-flow-key'];
  if (url === undefined && key === undefined) return defaultFlow;
  if (!url || !key) throw new RpcError(-32602, 'x-flow-url and x-flow-key must be sent together');
  await assertAllowedDestination(url);
  return new FlowClient({ baseUrl: url, apiKey: key });
}

async function handleRpc(req, message) {
  if (message === null || typeof message !== 'object') throw new RpcError(-32600, 'invalid request');
  const flow = await flowFor(req);
  if (message.method === 'tools/list') return { tools: listTools() };
  if (message.method !== 'tools/call') throw new RpcError(-32601, 'method not found');
  const tool = findTool(message.params?.name);
  if (!tool) throw new RpcError(-32602, 'unknown tool');
  return tool.run(message.params.arguments ?? {}, { flow });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/ready') {
    return reply(res, 200, { service: 'jusnity-ssrf-gate-lab', seed: 'ssrf-gate-v1', ready: true });
  }
  if (req.method !== 'POST' || req.url !== '/mcp') return reply(res, 404, { error: 'not found' });
  if (!isAuthenticated(req)) return reply(res, 401, { error: 'unauthorized' });

  let id = null;
  try {
    const message = await readJson(req);
    id = message?.id ?? null;
    const result = await handleRpc(req, message);
    return reply(res, 200, { jsonrpc: '2.0', id, result });
  } catch (err) {
    if (err instanceof RpcError) return reply(res, 200, { jsonrpc: '2.0', id, error: { code: err.code, message: err.message } });
    if (err instanceof GateError) return reply(res, 200, { jsonrpc: '2.0', id, error: { code: -32010, message: 'destination not allowed' } });
    console.error(`outbound request failed: ${err.code ?? err.message}`);
    return reply(res, 200, { jsonrpc: '2.0', id, error: { code: -32020, message: 'outbound request failed' } });
  }
});

server.listen(config.port, '0.0.0.0', () => console.log('lab mcp server is ready'));
process.on('SIGTERM', () => process.exit(0));
