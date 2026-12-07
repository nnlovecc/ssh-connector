# SSH 连接器 — 自建同步服务部署到甲骨文大阪机（待用户确认后执行）

> 目的：把 `sync-server/` 部署到主力服务器 <服务器 IP>，让 Windows 客户端不用第三方网盘就能云同步加密保险库。
> 状态：方案已写好，**尚未部署**。部署前需在主会话里用 SSH 核实两项（本研究阶段出站 SSH 被代理挡住，未能核实）：① 服务器 Node 版本；② 8890 端口空闲。
> 依据：`sync-server/API.md` 与 `sync-server/server.js`（纯 Node、无依赖、只监听 127.0.0.1、只存加密密文）。

## 部署目标

- 目录：`/opt/ssh-sync/`（server.js + API.md，数据文件同目录 `data.json`）
- 端口：`127.0.0.1:8890`（API.md 示例端口；邻近服务：小管家 8787、订阅管理器 8899，均不冲突）
- 对外地址：`https://sync.nnlovecc.com`（DNS 已解析，见下；经宝塔 / nginx 反代到 127.0.0.1:8890 并配 HTTPS 证书）
- 认证：单个长随机 `SYNC_TOKEN`，请求头 `Authorization: Bearer <token>`；健康检查 `GET /health` 无需令牌

## 部署前核实（主会话 SSH 执行，只读）

```bash
ssh ubuntu@<服务器 IP> 'node --version; ss -tln | grep -E "8890|8787|8899"; ls /opt'
getent hosts sync.nnlovecc.com   # 2026-12-06 已查：解析到 <解析出的 IP>（与 nnlovecc.com 同段，疑似泛解析），
                                 # 但反代是否指向甲骨文机、证书是否就绪仍需部署时在宝塔里确认
```

- 若服务器无 Node：先装 Node 20 LTS（与客户端打包要求一致），再继续。
- 若 8890 已被占用：换一个未用端口，同步改 systemd 与反代配置。

## 部署步骤（用户点头后执行）

```bash
# 1. 传文件
scp -r ~/workspace/ssh-connector/sync-server ubuntu@<服务器 IP>:/opt/ssh-sync

# 2. 在服务器上生成令牌并写入环境文件（令牌只存服务器 + 用户的 Vaultwarden，绝不贴到聊天里）
ssh ubuntu@<服务器 IP>
cd /opt/ssh-sync
printf 'SYNC_TOKEN=%s\nSYNC_PORT=8890\n' "$(openssl rand -hex 32)" | sudo tee /opt/ssh-sync/.env >/dev/null
sudo chmod 600 /opt/ssh-sync/.env && sudo chown ubuntu:ubuntu /opt/ssh-sync/.env

# 3. systemd 服务（与小管家 / 订阅管理器同一模式）
sudo tee /etc/systemd/system/ssh-sync.service >/dev/null <<'EOF'
[Unit]
Description=SSH Connector sync server
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/ssh-sync
EnvironmentFile=/opt/ssh-sync/.env
ExecStart=/usr/bin/node server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now ssh-sync
curl -s http://127.0.0.1:8890/health   # 应返回 {"ok": true}

# 4. 宝塔 / nginx：新建站点 sync.nnlovecc.com，反代到 http://127.0.0.1:8890，申请并启用 HTTPS 证书
# 5. 备份提醒：定期备份 /opt/ssh-sync/data.json（丢了只丢云端备份，本地保险库不受影响）
```

## 客户端配置（部署成功后）

- SSH 连接器 → 右上角「同步」→ 自建服务器
- 服务器地址填 `https://sync.nnlovecc.com`，令牌填第 2 步生成的 `SYNC_TOKEN`（从 Vaultwarden 取）
- 先在一台 Windows 上点「上传」，再在另一台点「下载」验证；下载是全量替换，首次下载前确认本地已有备份

## 验证清单

- [ ] `curl https://sync.nnlovecc.com/health` 返回 `{"ok": true}`
- [ ] 无令牌调 `GET /api/v1/sync` 返回 401
- [ ] Windows 客户端上传后，服务器 `data.json` 有内容；换一台下载能解密恢复主机列表
- [ ] `sudo systemctl status ssh-sync` 为 active，重启服务器后服务自启

## 回滚

```bash
sudo systemctl disable --now ssh-sync
sudo rm /etc/systemd/system/ssh-sync.service
sudo rm -rf /opt/ssh-sync
# 宝塔里删除 sync.nnlovecc.com 站点；客户端改回 WebDAV 同步即可
```

## 待用户决定的事

1. 是否部署到甲骨文机（推荐：是，自有服务器，不依赖第三方网盘）。
2. 令牌由部署时现场生成、存 Vaultwarden——不需要用户提前提供。
3. 若用户还没在 Windows 上试过 v1 客户端，可把部署和客户端试用合并在一次测试里：先连东京 VPS <VPS IP>，再试同步上传/下载。
