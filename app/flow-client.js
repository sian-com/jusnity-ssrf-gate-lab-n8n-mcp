'use strict';
// ワークフロー基盤の API クライアント。
const { send } = require('./http-send');

class FlowClient {
  constructor({ baseUrl, apiKey }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
  }

  request(method, path, body) {
    return send(`${this.baseUrl}${path}`, { method, body, headers: { 'x-flow-key': this.apiKey } });
  }

  listWorkflows() {
    return this.request('GET', '/api/workflows');
  }
}

module.exports = { FlowClient };
