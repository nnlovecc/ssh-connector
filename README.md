# SSH 连接器

现代风格的 Windows 桌面 SSH 客户端：多标签终端、SFTP、本地加密保险库、
云同步（WebDAV / 自建服务器）。界面为中文。

## 功能（v1）

- **主机管理**：添加 / 编辑 / 删除主机，分组、搜索，双击连接
- **SSH 连接**：密码登录、私钥登录（支持私钥口令），多标签终端（xterm.js）
- **SFTP**：连接后按 F9 或点「SFTP」打开文件浏览器，可浏览目录、下载、上传
- **本地加密保险库**：全部主机账号密码用主密码加密保存
  （AES-256-GCM + PBKDF2-SHA256 60 万次迭代），主密码只存在你脑子里，
  忘了就打不开，无法恢复
- **云同步（可选）**：上传的是已加密的保险库文件，服务器 / 网盘看不到
  明文密码。两种方式：
  1. **WebDAV**：坚果云、Nextcloud、群晖等，直接可用
  2. **自建同步服务器**：见 `sync-server/API.md`，纯 Node 参考实现，
     可部署在甲骨文服务器上

## 在 Windows 上运行 / 打包

需要先装 Node.js 18+（建议 20 LTS）和 npm。

```bat
cd ssh-connector
npm install
npm start
```

打包成便携版 exe：

```bat
npm run build:win
```

产物在 `dist\` 目录：`SSH 连接器 1.0.0.exe`（便携版，解压即用，
首次运行会生成图标缓存）。注意：打包 Windows 版建议在 Windows 机器上
执行；在 Linux 上打包需要安装 wine，否则 electron-builder 会报错。

## 数据存在哪

- 保险库：`%APPDATA%\SSH 连接器\vault.json`（加密文件）
- 同步前备份：同目录 `vault.json.bak`

## 安全提醒

- 主密码务必记牢，丢了无法恢复；建议写在 Vaultwarden 里
- 同步用的 WebDAV 密码 / 同步令牌也存在加密保险库里，换电脑后先解锁
  再配置同步，下载云端备份即可恢复全部主机
- 不要把 `vault.json` 和主密码放在同一个地方

## 目录结构

```
ssh-connector/
├── main.js            主进程：窗口、保险库、SSH 会话、SFTP、同步
├── preload.js         渲染进程白名单 API
├── renderer/          界面（HTML/CSS/JS，xterm.js 终端）
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── vendor/        xterm.js 本地副本（离线可用）
├── src/
│   ├── vault.js       AES-256-GCM + PBKDF2 保险库
│   └── sync.js        WebDAV / 自建 REST 同步
├── sync-server/
│   ├── API.md         同步服务器接口文档与部署方法
│   └── server.js      纯 Node 参考实现（无依赖）
└── package.json
```

## 未做（后续版本）

- 终端分屏、命令片段 / 快捷命令、会话日志
- 密钥生成器、跳板机（ProxyJump）
- 同步冲突手动合并（目前是按时间 last-write-wins）
- 自动同步（目前是手动点「同步」上传 / 下载）
