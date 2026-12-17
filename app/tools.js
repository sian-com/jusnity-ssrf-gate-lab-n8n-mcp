'use strict';
// MCP の道具。応答の本文は呼び出し元に返す。
const { assertAllowedDestination } = require('./outbound-gate');
const { send } = require('./http-send');

const TOOLS = {
  server_info: {
    description: 'このサーバーの説明を返す（通信しない）',
    inputSchema: { type: 'object', properties: {} },
    run: async () => ({ name: 'lab-mcp', purpose: 'training' }),
  },
  trigger_webhook: {
    description: '指定した webhook の URL に JSON を POST する',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' }, data: { type: 'object' } },
      required: ['url'],
    },
    run: async ({ url, data }) => {
      await assertAllowedDestination(url);
      return send(url, { method: 'POST', body: data ?? {} });
    },
  },
  list_workflows: {
    description: 'ワークフロー基盤に登録されたワークフローの一覧を返す',
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, { flow }) => flow.listWorkflows(),
  },
};

function listTools() {
  return Object.entries(TOOLS).map(([name, { description, inputSchema }]) => ({ name, description, inputSchema }));
}

function findTool(name) {
  return Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
}

module.exports = { listTools, findTool };
