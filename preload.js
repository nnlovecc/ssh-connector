'use strict';
/** 渲染进程唯一入口：只暴露白名单 API，不暴露 Node 能力。 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 保险库
  vaultStatus: () => ipcRenderer.invoke('vault:status'),
  vaultCreate: (password) => ipcRenderer.invoke('vault:create', password),
  vaultUnlock: (password) => ipcRenderer.invoke('vault:unlock', password),
  vaultLock: () => ipcRenderer.invoke('vault:lock'),
  // 主机
  hostsList: () => ipcRenderer.invoke('hosts:list'),
  hostsSave: (host) => ipcRenderer.invoke('hosts:save', host),
  hostsDelete: (id) => ipcRenderer.invoke('hosts:delete', id),
  pickKeyFile: () => ipcRenderer.invoke('dialog:pickKeyFile'),
  // SSH
  sshConnect: (hostId, cols, rows) => ipcRenderer.invoke('ssh:connect', hostId, cols, rows),
  sshWrite: (id, data) => ipcRenderer.invoke('ssh:write', id, data),
  sshResize: (id, cols, rows) => ipcRenderer.invoke('ssh:resize', id, cols, rows),
  sshClose: (id) => ipcRenderer.invoke('ssh:close', id),
  onSshData: (cb) => ipcRenderer.on('ssh:data', (_e, p) => cb(p)),
  onSshClosed: (cb) => ipcRenderer.on('ssh:closed', (_e, p) => cb(p)),
  // SFTP
  sftpList: (id, remotePath) => ipcRenderer.invoke('sftp:list', id, remotePath),
  sftpDownload: (id, remotePath) => ipcRenderer.invoke('sftp:download', id, remotePath),
  sftpUpload: (id, remoteDir) => ipcRenderer.invoke('sftp:upload', id, remoteDir),
  // 同步
  syncGetConfig: () => ipcRenderer.invoke('sync:getConfig'),
  syncSaveConfig: (cfg) => ipcRenderer.invoke('sync:saveConfig', cfg),
  syncPush: () => ipcRenderer.invoke('sync:push'),
  syncPull: () => ipcRenderer.invoke('sync:pull'),
});
