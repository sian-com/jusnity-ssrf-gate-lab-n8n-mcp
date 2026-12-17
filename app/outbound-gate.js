'use strict';
// 外向き要求の関門。社内・メタデータ・特別な用途の IP アドレスへ向かう URL を拒否する。
const dns = require('node:dns').promises;
const net = require('node:net');

class GateError extends Error {}

const BLOCKED_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
];
// 文書用の範囲のうち、このラボで〈公開サイトの代わり〉に使う部分だけを例外にする
const PUBLIC_STAND_IN = ['203.0.113.176', 28];

const blocked = new net.BlockList();
for (const [address, prefix] of BLOCKED_V4) blocked.addSubnet(address, prefix, 'ipv4');
const publicStandIn = new net.BlockList();
publicStandIn.addSubnet(PUBLIC_STAND_IN[0], PUBLIC_STAND_IN[1], 'ipv4');

function isAllowedAddress(address) {
  if (!net.isIPv4(address)) return false; // このラボは IPv4 だけを扱う
  return publicStandIn.check(address, 'ipv4') || !blocked.check(address, 'ipv4');
}

// URL の形と、ホスト名の解決結果を確かめる。許可できない宛先なら GateError を投げる。
async function assertAllowedDestination(rawUrl) {
  if (typeof rawUrl !== 'string' || !URL.canParse(rawUrl)) throw new GateError('invalid URL');
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:') throw new GateError('scheme not allowed'); // このラボは http だけを扱う
  if (url.username || url.password) throw new GateError('userinfo not allowed');

  let answers;
  try {
    answers = await dns.lookup(url.hostname, { all: true, family: 4 });
  } catch {
    throw new GateError('hostname could not be resolved');
  }
  if (answers.length === 0 || !answers.every((a) => isAllowedAddress(a.address))) {
    throw new GateError('destination not allowed');
  }
}

module.exports = { GateError, assertAllowedDestination };
