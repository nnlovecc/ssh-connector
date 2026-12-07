'use strict';
/**
 * 云同步层
 * 核心原则：
 *  1. 先加密、后上传 —— 上传的是本地已加密的保险库文件本身，服务器/网盘
 *     永远看不到明文密码。同步配置（WebDAV 账号、token）也只存在加密库内。
 *  2. 可选（opt-in）—— 不配同步就不联网，默认不同步。
 *  3. 冲突用 updatedAt + version 做 last-write-wins，覆盖前先在本地留 .bak 备份。
 *
 * 两种后端：
 *  (a) WebDAV —— 已实现，可直接对接坚果云、Nextcloud、群晖、ownCloud 等。
 *      上传：PUT <url>/ssh-connector-vault.json 与 <url>/ssh-connector-vault.meta.json
 *      下载：GET 同上两个文件。
 *  (b) 自建 REST —— 见 sync-server/API.md，客户端已实现，服务器参考实现在
 *      sync-server/server.js（纯 Node，无依赖，可直接部署在甲骨文服务器上）。
 */
const fs = require('fs');
const path = require('path');

function basicAuth(username, password) {
  return 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64');
}

function joinUrl(base, file) {
  return base.replace(/\/+$/, '') + '/' + file;
}

const VAULT_FILE = 'ssh-connector-vault.json';
const META_FILE = 'ssh-connector-vault.meta.json';

class SyncManager {
  constructor(vaultPath) {
    this.vaultPath = vaultPath; // 本地保险库文件路径
  }

  /** 读取本地保险库原始字节（已加密） */
  readLocalBlob() {
    return fs.readFileSync(this.vaultPath);
  }

  /** 用远端加密文件覆盖本地；覆盖前备份到 vault.json.bak */
  writeLocalBlob(blob) {
    if (fs.existsSync(this.vaultPath)) {
      fs.copyFileSync(this.vaultPath, this.vaultPath + '.bak');
    }
    fs.writeFileSync(this.vaultPath, blob);
  }

  /** 从加密库数据里解析版本信息（不解密内容也能读 meta） */
  static parseMeta(metaJson) {
    try {
      const m = JSON.parse(metaJson);
      return { version: m.version || 0, updatedAt: m.updatedAt || '' };
    } catch {
      return { version: 0, updatedAt: '' };
    }
  }

  // ---------------- WebDAV ----------------
  async webdavPush(cfg, localMeta) {
    const { url, username, password } = cfg.webdav;
    if (!url) throw new Error('请先填写 WebDAV 地址');
    const blob = this.readLocalBlob();
    const headers = { 'Content-Type': 'application/json' };
    if (username) headers.Authorization = basicAuth(username, password || '');
    const putVault = await fetch(joinUrl(url, VAULT_FILE), { method: 'PUT', headers, body: blob });
    if (!putVault.ok) throw new Error(`WebDAV 上传保险库失败：HTTP ${putVault.status}`);
    const putMeta = await fetch(joinUrl(url, META_FILE), {
      method: 'PUT',
      headers,
      body: JSON.stringify(localMeta),
    });
    if (!putMeta.ok) throw new Error(`WebDAV 上传元数据失败：HTTP ${putMeta.status}`);
    return { ok: true };
  }

  async webdavPull(cfg) {
    const { url, username, password } = cfg.webdav;
    if (!url) throw new Error('请先填写 WebDAV 地址');
    const headers = {};
    if (username) headers.Authorization = basicAuth(username, password || '');
    const resMeta = await fetch(joinUrl(url, META_FILE), { method: 'GET', headers });
    if (resMeta.status === 404) return { found: false };
    if (!resMeta.ok) throw new Error(`WebDAV 拉取失败：HTTP ${resMeta.status}`);
    const remoteMeta = SyncManager.parseMeta(await resMeta.text());
    const resBlob = await fetch(joinUrl(url, VAULT_FILE), { method: 'GET', headers });
    if (!resBlob.ok) throw new Error(`WebDAV 拉取保险库失败：HTTP ${resBlob.status}`);
    const blob = Buffer.from(await resBlob.arrayBuffer());
    this.writeLocalBlob(blob);
    return { found: true, remoteMeta };
  }

  // ---------------- 自建 REST（见 sync-server/API.md） ----------------
  async customPush(cfg, localMeta) {
    const { url, token } = cfg.custom;
    if (!url) throw new Error('请先填写同步服务器地址');
    if (!token) throw new Error('请先填写同步令牌');
    const blob = this.readLocalBlob();
    const res = await fetch(joinUrl(url, 'api/v1/sync'), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({
        version: localMeta.version,
        updatedAt: localMeta.updatedAt,
        blob: blob.toString('base64'),
      }),
    });
    if (!res.ok) throw new Error(`同步服务器上传失败：HTTP ${res.status}`);
    return { ok: true };
  }

  async customPull(cfg) {
    const { url, token } = cfg.custom;
    if (!url) throw new Error('请先填写同步服务器地址');
    if (!token) throw new Error('请先填写同步令牌');
    const res = await fetch(joinUrl(url, 'api/v1/sync'), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token },
    });
    if (res.status === 404) return { found: false };
    if (!res.ok) throw new Error(`同步服务器拉取失败：HTTP ${res.status}`);
    const body = await res.json();
    const remoteMeta = { version: body.version || 0, updatedAt: body.updatedAt || '' };
    if (!body.blob) return { found: false };
    this.writeLocalBlob(Buffer.from(body.blob, 'base64'));
    return { found: true, remoteMeta };
  }

  /** 按配置的后端上传 */
  push(cfg, localMeta) {
    if (cfg.backend === 'webdav') return this.webdavPush(cfg, localMeta);
    if (cfg.backend === 'custom') return this.customPush(cfg, localMeta);
    throw new Error('未配置同步方式');
  }

  /** 按配置的后端下载 */
  pull(cfg) {
    if (cfg.backend === 'webdav') return this.webdavPull(cfg);
    if (cfg.backend === 'custom') return this.customPull(cfg);
    throw new Error('未配置同步方式');
  }
}

module.exports = { SyncManager, VAULT_FILE, META_FILE };
