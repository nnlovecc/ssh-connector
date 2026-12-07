'use strict';
/**
 * SSH 连接器 — 云同步服务器参考实现
 * 纯 Node.js，无任何依赖。只存客户端上传的已加密保险库密文，不存明文。
 *
 * 启动：
 *   SYNC_TOKEN='换一个长随机字符串' SYNC_PORT=8890 node server.js
 * 建议放在 nginx 反代后面，只暴露 HTTPS。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.SYNC_PORT || 8890);
const TOKEN = process.env.SYNC_TOKEN || '';
const DATA_FILE = path.join(__dirname, 'data.json');

if (!TOKEN) {
  console.error('错误：请设置环境变量 SYNC_TOKEN（一个长随机字符串）');
  process.exit(1);
}

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return null; // 还没有备份
  }
}

function writeStore(obj) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(obj), 'utf8');
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => {
      chunks.push(c);
      if (Buffer.concat(chunks).length > 20 * 1024 * 1024) reject(new Error('请求体过大（>20MB）'));
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true });
    }
    if (url.pathname !== '/api/v1/sync') return send(res, 404, { error: 'not found' });

    const auth = req.headers.authorization || '';
    if (auth !== 'Bearer ' + TOKEN) return send(res, 401, { error: 'unauthorized' });

    if (req.method === 'GET') {
      const store = readStore();
      if (!store) return send(res, 404, { error: 'not found' });
      return send(res, 200, store);
    }

    if (req.method === 'PUT') {
      const body = JSON.parse(await readBody(req));
      if (!body.blob || typeof body.version !== 'number' || !body.updatedAt) {
        return send(res, 400, { error: '缺少 version / updatedAt / blob 字段' });
      }
      const store = { version: body.version, updatedAt: body.updatedAt, blob: body.blob };
      writeStore(store);
      return send(res, 200, { ok: true, version: store.version, updatedAt: store.updatedAt });
    }

    return send(res, 405, { error: 'method not allowed' });
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SSH 连接器同步服务器已启动：http://127.0.0.1:${PORT}`);
  console.log('数据文件：' + DATA_FILE);
});
