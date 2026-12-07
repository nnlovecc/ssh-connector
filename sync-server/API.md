# SSH 连接器 — 云同步服务器 API

> 设计原则：**先加密、后上传**。客户端上传的是本地已加密的保险库文件
> （AES-256-GCM，见 `src/vault.js`），服务器只存一团密文，永远看不到
> 明文密码。服务器也不做用户注册，只认一个令牌。

## 部署（甲骨文服务器示例）

```bash
# 把 sync-server/ 传到服务器，例如 /opt/ssh-sync/
scp -r sync-server ubuntu@<服务器 IP>:/opt/ssh-sync
ssh ubuntu@<服务器 IP>
cd /opt/ssh-sync
SYNC_TOKEN='换成一个长随机字符串' SYNC_PORT=8890 node server.js
# 再用宝塔 / nginx 把 https://sync.nnlovecc.com 反代到 127.0.0.1:8890
# 客户端里填：服务器地址 https://sync.nnlovecc.com ，令牌填上面的 SYNC_TOKEN
```

`server.js` 是纯 Node 实现，无任何依赖；数据存在同目录 `data.json`，
建议定期备份该文件（丢了就等于云端备份丢了，本地保险库不受影响）。

## 接口

所有接口都需要请求头：`Authorization: Bearer <SYNC_TOKEN>`

### GET /health

健康检查，不需要令牌。

响应：`200 {"ok": true}`

### PUT /api/v1/sync — 上传

请求体（JSON）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `version` | number | 客户端保险库版本号，每次保存 +1 |
| `updatedAt` | string | ISO 时间，客户端最后一次保存时间 |
| `blob` | string | 保险库文件全文的 base64（已加密） |

响应：`200 {"ok": true, "version": 12, "updatedAt": "..."}`

服务器行为：直接覆盖保存；冲突判断由客户端做（上传前客户端可先 GET
对比 `updatedAt`，以较新的为准；覆盖前客户端本地留有 `.bak` 备份）。

### GET /api/v1/sync — 下载

响应：

- 云端有备份：`200 {"version": 12, "updatedAt": "...", "blob": "<base64>"}`
- 云端还没有备份：`404 {"error": "not found"}`

客户端行为：下载后用同一主密码解密验证，失败则不覆盖本地，并提示用户。

## WebDAV 方式（不用自建服务器）

客户端也支持 WebDAV（坚果云、Nextcloud、群晖等），同步文件固定为：

- `ssh-connector-vault.json` —— 加密保险库全文
- `ssh-connector-vault.meta.json` —— `{"version": 12, "updatedAt": "..."}`

客户端用 PUT 上传、GET 下载，都是标准 WebDAV 操作，不需要服务器端
做任何开发。
