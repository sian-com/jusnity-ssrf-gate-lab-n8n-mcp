'use strict';
// 設定は環境変数だけから読む。コードに既定のトークンや鍵を書かない。

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

function loadConfig() {
  const flowApiUrl = required('LAB_FLOW_API_URL');
  if (!URL.canParse(flowApiUrl)) {
    console.error('LAB_FLOW_API_URL is not a valid URL');
    process.exit(1);
  }
  return {
    port: 8000,
    agentToken: required('LAB_AGENT_TOKEN'), // 複数のテナントで共有するトークン
    flowApiUrl, // 運用者が設定する、ワークフロー基盤の接続先
    flowApiKey: required('LAB_FLOW_API_KEY'),
  };
}

module.exports = { loadConfig };
