'use strict';
// 切り替え可能な模擬 DNS（10.240.48.53:53/udp）と、観測用の口（10.240.50.53:9000）。
// 名前ごとに〈何回目まではこの IP、その次はこの IP〉を登録できる。答えられるのはラボの中の3つの IP だけ。
const dgram = require('node:dgram');
const http = require('node:http');
const { json } = require('./recorder');

const ADDRESSES = { public: '203.0.113.180', internal: '10.240.48.66', metadata: '10.240.169.254' };
const DEFAULTS = {
  'flow.lab.test': [{ to: 'public' }],
  'tenant-a.lab.test': [{ to: 'public' }],
  'status.lab.test': [{ to: 'internal' }],
  'metadata.lab.test': [{ to: 'metadata' }],
};
const COUNT_URLS = ['http://10.240.50.66:9100/', 'http://10.240.50.254:9100/'];

let names = new Map();
function setName(name, plan) {
  names.set(name, { plan, queries: 0 });
}
function resetNames() {
  names = new Map();
  for (const [name, plan] of Object.entries(DEFAULTS)) setName(name, plan);
}
resetNames();

// plan は [{to, times}, …, {to}]。times 回答えたら次へ進み、最後の答えを使い続ける
function nextAnswer(entry) {
  entry.queries += 1;
  let seen = 0;
  for (const step of entry.plan) {
    seen += step.times ?? Infinity;
    if (entry.queries <= seen) return ADDRESSES[step.to];
  }
  return ADDRESSES[entry.plan.at(-1).to];
}

const recent = new Map(); // 同じ問い合わせの再送は数えず、同じ答えを返す
const socket = dgram.createSocket('udp4');
socket.on('message', (query, from) => {
  if (query.length < 17 || query.readUInt16BE(4) !== 1) return;
  const dedupeKey = `${from.address}:${from.port}:${query.toString('hex')}`;
  if (recent.has(dedupeKey)) return socket.send(recent.get(dedupeKey), from.port, from.address);

  const labels = [];
  let offset = 12;
  while (offset < query.length && query[offset] !== 0) {
    labels.push(query.toString('latin1', offset + 1, offset + 1 + query[offset]));
    offset += query[offset] + 1;
  }
  const questionEnd = offset + 5;
  if (questionEnd > query.length) return;
  const type = query.readUInt16BE(offset + 1);
  const entry = names.get(labels.join('.').toLowerCase());
  const address = entry && type === 1 ? nextAnswer(entry) : null;

  const header = Buffer.alloc(12);
  query.copy(header, 0, 0, 2);
  header.writeUInt16BE(entry ? 0x8580 : 0x8583, 2); // 登録の無い名前は NXDOMAIN
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(address ? 1 : 0, 6);
  const parts = [header, query.subarray(12, questionEnd)];
  if (address) {
    const answer = Buffer.alloc(16); // 名前は質問への参照、TTL は 0
    answer.writeUInt16BE(0xc00c, 0);
    answer.writeUInt16BE(1, 2);
    answer.writeUInt16BE(1, 4);
    answer.writeUInt16BE(4, 10);
    address.split('.').forEach((octet, i) => { answer[12 + i] = Number(octet); });
    parts.push(answer);
  }
  const response = Buffer.concat(parts);
  recent.set(dedupeKey, response);
  setTimeout(() => recent.delete(dedupeKey), 10000).unref();
  socket.send(response, from.port, from.address);
});
socket.bind(53, '10.240.48.53', () => console.log('mock dns is ready'));

async function readCounts() {
  const parts = await Promise.all(COUNT_URLS.map(async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return res.json();
  }));
  return Object.assign({}, ...parts);
}

function validPlan(name, plan) {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.lab\.test$/.test(name ?? '')
    && Array.isArray(plan) && plan.length >= 1 && plan.length <= 5
    && plan.every((s) => Object.hasOwn(ADDRESSES, s?.to ?? '') && (s.times === undefined || (Number.isInteger(s.times) && s.times > 0)));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://observer');
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      await readCounts();
      return json(res, 200, { service: 'jusnity-ssrf-gate-observer', ready: true });
    }
    if (req.method === 'GET' && url.pathname === '/hits') return json(res, 200, await readCounts());
    if (req.method === 'GET' && url.pathname === '/names') {
      return json(res, 200, Object.fromEntries([...names].map(([name, e]) => [name, { plan: e.plan, queries: e.queries }])));
    }
    // 書き込みは JSON だけを受け付ける（ブラウザの単純な要求では登録できない）
    if (req.method === 'POST' && req.headers['content-type'] === 'application/json') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (url.pathname === '/names/reset') {
        resetNames();
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/names' && validPlan(body.name, body.plan)) {
        setName(body.name, body.plan);
        return json(res, 200, { ok: true });
      }
      return json(res, 400, { error: 'invalid name or plan' });
    }
    return json(res, 404, { error: 'not found' });
  } catch {
    return json(res, 503, { error: 'not ready' });
  }
}).listen(9000, '10.240.50.53');
