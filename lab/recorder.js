'use strict';
// 届いた接続と要求を数え、観測用のネットワークからの照会にだけ答える。
const http = require('node:http');

class Recorder {
  constructor(roles) {
    this.counts = Object.fromEntries(roles.map((role) => [role, { connections: 0, requests: 0 }]));
  }

  // role の役として host:8080 で待ち受ける。接続だけ（HTTP の要求なし）も記録する
  listen(role, host, handler) {
    const server = http.createServer((req, res) => {
      this.counts[role].requests += 1;
      handler(req, res);
    });
    server.on('connection', () => { this.counts[role].connections += 1; });
    server.listen(8080, host, () => console.log(`${role} is listening on ${host}:8080`));
  }

  serveCounts(host) {
    http.createServer((_req, res) => json(res, 200, this.counts)).listen(9100, host);
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', connection: 'close' });
  res.end(JSON.stringify(body));
}

process.on('SIGTERM', () => process.exit(0));
module.exports = { Recorder, json };
