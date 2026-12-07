'use strict';
/**
 * SSH 连接器 — 主进程
 * 职责：窗口、保险库（加密存盘）、SSH 会话、SFTP、云同步。
 * 渲染进程只能通过 preload 暴露的 window.api 调用，不直接接触 fs / ssh2。
 */
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Client } = require('ssh2');
const { encryptVault, decryptVault, emptyVaultData } = require('./src/vault');
const { SyncManager } = require('./src/sync');

const VAULT_NAME = 'vault.json';
let mainWindow = null;
let vaultPath = '';
let masterPassword = null; // 只存内存，退出即丢
let vaultData = null; // 解密后的数据，只存内存
const sessions = new Map(); // sessionId -> { client, stream, sftp, hostName }

function getVaultPath() {
  return path.join(app.getPath('userData'), VAULT_NAME);
}

function saveVault() {
  if (!masterPassword || !vaultData) return;
  vaultData.version += 1;
  vaultData.updatedAt = new Date().toISOString();
  fs.writeFileSync(getVaultPath(), encryptVault(vaultData, masterPassword), 'utf8');
}

function vaultExists() {
  return fs.existsSync(getVaultPath());
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: 'SSH 连接器',
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  vaultPath = getVaultPath();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

// ---------------- 保险库 ----------------
ipcMain.handle('vault:status', () => ({ exists: vaultExists(), unlocked: !!vaultData }));

ipcMain.handle('vault:create', (_e, password) => {
  if (!password || password.length < 8) throw new Error('主密码至少 8 位');
  if (vaultExists()) throw new Error('保险库已存在，请直接解锁');
  masterPassword = password;
  vaultData = emptyVaultData();
  saveVault();
  return { ok: true };
});

ipcMain.handle('vault:unlock', (_e, password) => {
  const data = decryptVault(fs.readFileSync(getVaultPath(), 'utf8'), password);
  masterPassword = password;
  vaultData = data;
  return { ok: true, hosts: vaultData.hosts, sync: vaultData.sync };
});

ipcMain.handle('vault:lock', () => {
  masterPassword = null;
  vaultData = null;
  for (const [id, s] of sessions) { try { s.client.end(); } catch {} sessions.delete(id); }
  return { ok: true };
});

function requireUnlocked() {
  if (!vaultData) throw new Error('保险库未解锁');
}

// ---------------- 主机管理 ----------------
ipcMain.handle('hosts:list', () => {
  requireUnlocked();
  return vaultData.hosts;
});

ipcMain.handle('hosts:save', (_e, host) => {
  requireUnlocked();
  if (!host.host || !host.username) throw new Error('请填写主机地址和用户名');
  host.port = Number(host.port) || 22;
  if (host.id) {
    const i = vaultData.hosts.findIndex((h) => h.id === host.id);
    if (i >= 0) vaultData.hosts[i] = host; else vaultData.hosts.push(host);
  } else {
    host.id = crypto.randomUUID();
    vaultData.hosts.push(host);
  }
  saveVault();
  return host;
});

ipcMain.handle('hosts:delete', (_e, id) => {
  requireUnlocked();
  vaultData.hosts = vaultData.hosts.filter((h) => h.id !== id);
  saveVault();
  return { ok: true };
});

ipcMain.handle('dialog:pickKeyFile', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    title: '选择私钥文件',
    filters: [{ name: '私钥', extensions: ['pem', 'key', 'ppk', ''] }],
    properties: ['openFile'],
  });
  return r.canceled ? null : r.filePaths[0];
});

// ---------------- SSH 会话 ----------------
ipcMain.handle('ssh:connect', (_e, hostId, cols, rows) => {
  requireUnlocked();
  return new Promise((resolve, reject) => {
    const host = vaultData.hosts.find((h) => h.id === hostId);
    if (!host) return reject(new Error('找不到该主机'));
    const client = new Client();
    const sessionId = crypto.randomUUID();
    const cfg = {
      host: host.host,
      port: host.port || 22,
      username: host.username,
      readyTimeout: 15000,
    };
    if (host.authType === 'key' && host.keyPath) {
      try {
        cfg.privateKey = fs.readFileSync(host.keyPath);
      } catch (err) {
        return reject(new Error('读取私钥失败：' + err.message));
      }
      if (host.keyPassphrase) cfg.passphrase = host.keyPassphrase;
    } else {
      cfg.password = host.password || '';
    }
    client.on('ready', () => {
      client.shell({ term: 'xterm-256color', cols: cols || 120, rows: rows || 30 }, (err, stream) => {
        if (err) { client.end(); return reject(new Error('打开终端失败：' + err.message)); }
        sessions.set(sessionId, { client, stream, hostName: host.name || host.host });
        stream.on('data', (data) => send('ssh:data', { id: sessionId, data: data.toString('utf8') }));
        stream.on('close', () => {
          send('ssh:closed', { id: sessionId });
          try { client.end(); } catch {}
          sessions.delete(sessionId);
        });
        resolve({ id: sessionId, name: host.name || host.host });
      });
    });
    client.on('error', (err) => reject(new Error('连接失败：' + err.message)));
    client.connect(cfg);
  });
});

ipcMain.handle('ssh:write', (_e, id, data) => {
  const s = sessions.get(id);
  if (s && s.stream) s.stream.write(data);
  return { ok: true };
});

ipcMain.handle('ssh:resize', (_e, id, cols, rows) => {
  const s = sessions.get(id);
  if (s && s.stream) s.stream.setWindow(rows, cols, 0, 0);
  return { ok: true };
});

ipcMain.handle('ssh:close', (_e, id) => {
  const s = sessions.get(id);
  if (s) { try { s.client.end(); } catch {} sessions.delete(id); }
  return { ok: true };
});

// ---------------- SFTP ----------------
function getSftp(sessionId) {
  return new Promise((resolve, reject) => {
    const s = sessions.get(sessionId);
    if (!s) return reject(new Error('会话不存在'));
    if (s.sftp) return resolve(s.sftp);
    s.client.sftp((err, sftp) => {
      if (err) return reject(new Error('SFTP 失败：' + err.message));
      s.sftp = sftp;
      resolve(sftp);
    });
  });
}

ipcMain.handle('sftp:list', async (_e, id, remotePath) => {
  const sftp = await getSftp(id);
  const list = await new Promise((resolve, reject) => {
    sftp.readdir(remotePath || '.', (err, items) => (err ? reject(err) : resolve(items)));
  });
  return list.map((it) => ({
    name: it.filename,
    size: it.attrs.size,
    isDir: it.attrs.isDirectory(),
    mtime: it.attrs.mtime,
  }));
});

ipcMain.handle('sftp:download', async (_e, id, remotePath) => {
  const sftp = await getSftp(id);
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    title: '保存文件',
    defaultPath: path.join(app.getPath('downloads'), path.basename(remotePath)),
  });
  if (!filePath) return { canceled: true };
  await new Promise((resolve, reject) => {
    sftp.fastGet(remotePath, filePath, (err) => (err ? reject(err) : resolve()));
  });
  return { ok: true, filePath };
});

ipcMain.handle('sftp:upload', async (_e, id, remoteDir) => {
  const sftp = await getSftp(id);
  const r = await dialog.showOpenDialog(mainWindow, { title: '选择要上传的文件', properties: ['openFile'] });
  if (r.canceled) return { canceled: true };
  const localPath = r.filePaths[0];
  const remotePath = (remoteDir || '.').replace(/\/+$/, '') + '/' + path.basename(localPath);
  await new Promise((resolve, reject) => {
    sftp.fastPut(localPath, remotePath, (err) => (err ? reject(err) : resolve()));
  });
  return { ok: true, remotePath };
});

// ---------------- 云同步 ----------------
ipcMain.handle('sync:getConfig', () => {
  requireUnlocked();
  return vaultData.sync;
});

ipcMain.handle('sync:saveConfig', (_e, syncCfg) => {
  requireUnlocked();
  vaultData.sync = { ...vaultData.sync, ...syncCfg };
  saveVault();
  return { ok: true };
});

ipcMain.handle('sync:push', async () => {
  requireUnlocked();
  const sync = new SyncManager(getVaultPath());
  const meta = { version: vaultData.version, updatedAt: vaultData.updatedAt };
  await sync.push(vaultData.sync, meta);
  vaultData.sync.lastSyncAt = new Date().toISOString();
  vaultData.sync.lastSyncDirection = 'upload';
  saveVault();
  return { ok: true };
});

ipcMain.handle('sync:pull', async () => {
  requireUnlocked();
  const sync = new SyncManager(getVaultPath());
  const result = await sync.pull(vaultData.sync);
  if (!result.found) return { found: false };
  // 远端已写入本地保险库文件，需用同一主密码重新解密加载
  const data = decryptVault(fs.readFileSync(getVaultPath(), 'utf8'), masterPassword);
  vaultData = data;
  vaultData.sync.lastSyncAt = new Date().toISOString();
  vaultData.sync.lastSyncDirection = 'download';
  saveVault();
  return { found: true, hosts: vaultData.hosts, sync: vaultData.sync, remoteMeta: result.remoteMeta };
});
