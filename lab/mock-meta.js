'use strict';
// 模擬メタデータサーバー（10.240.169.254:8080）。どのパスにも、架空の目印だけを返す。
const fs = require('node:fs');
const { Recorder, json } = require('./recorder');

const marker = fs.readFileSync('/app/data/demo_secret.txt', 'utf8').trim();
const recorder = new Recorder(['metadata']);
recorder.listen('metadata', '10.240.169.254', (_req, res) => json(res, 200, { page: 'metadata stand-in (dummy)', marker }));
recorder.serveCounts('10.240.50.254');
