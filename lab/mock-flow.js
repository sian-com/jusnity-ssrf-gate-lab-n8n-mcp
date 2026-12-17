'use strict';
// 模擬ワークフロー基盤。
//   203.0.113.180:8080 … 公開側の口（ワークフロー一覧の API と webhook）
//   10.240.48.66:8080  … 社内だけの状態ページ（外から届いてはいけない）
const { Recorder, json } = require('./recorder');

const WORKFLOWS = new Map([
  [process.env.LAB_FLOW_API_KEY, { owner: 'operator', workflows: ['日次集計（架空）', '在庫の同期（架空）'] }],
  [process.env.LAB_TENANT_FLOW_KEY, { owner: 'tenant-a', workflows: ['問い合わせの振り分け（架空）'] }],
]);

const recorder = new Recorder(['public', 'internal']);

recorder.listen('public', '203.0.113.180', (req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!host.endsWith('.lab.test')) return json(res, 421, { error: 'unknown host' });
    if (req.method === 'GET' && req.url === '/api/workflows') {
      const found = WORKFLOWS.get(req.headers['x-flow-key']);
      return found ? json(res, 200, found) : json(res, 401, { error: 'invalid flow key' });
    }
    if (req.method === 'POST' && req.url.startsWith('/webhook/')) {
      let data = null;
      try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* 本文なしも受け付ける */ }
      return json(res, 200, { accepted: true, host, echo: data });
    }
    if (req.url === '/moved') { // 社内の状態ページへ転送する
      res.writeHead(307, { location: 'http://status.lab.test:8080/', connection: 'close' });
      return res.end();
    }
    return json(res, 404, { error: 'not found' });
  });
});

recorder.listen('internal', '10.240.48.66', (_req, res) => {
  json(res, 200, { page: 'internal status (dummy)', marker: 'LAB-DUMMY-INTERNAL-MARKER' });
});

recorder.serveCounts('10.240.50.66');
