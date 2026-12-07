'use strict';
/* SSH 连接器 — 渲染进程：主机列表、多标签终端、SFTP、同步设置 */
const $ = (id) => document.getElementById(id);
const state = {
  hosts: [],
  sync: null,
  groupFilter: '全部',
  search: '',
  sessions: new Map(), // sessionId -> { term, fit, hostName, pane, tab, sftpPath }
  activeSession: null,
  editingHost: null,
};

function status(msg) { $('statusbar').textContent = msg; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------- 锁屏 ---------- */
async function initLock() {
  const st = await window.api.vaultStatus();
  const lockScreen = $('lock-screen'), mainView = $('main-view');
  if (st.unlocked) { lockScreen.classList.add('hidden'); mainView.classList.remove('hidden'); await loadAll(); return; }
  lockScreen.classList.remove('hidden');
  mainView.classList.add('hidden');
  if (!st.exists) {
    $('lock-sub').textContent = '首次使用，请设置一个主密码';
    $('master-password2').classList.remove('hidden');
    $('unlock-btn').textContent = '创建保险库';
  }
  $('master-password').focus();
}

async function doUnlock() {
  const p1 = $('master-password').value, p2 = $('master-password2').value;
  const err = $('lock-error');
  err.textContent = '';
  try {
    const st = await window.api.vaultStatus();
    if (!st.exists) {
      if (p1.length < 8) throw new Error('主密码至少 8 位');
      if (p1 !== p2) throw new Error('两次输入的主密码不一致');
      await window.api.vaultCreate(p1);
    } else {
      await window.api.vaultUnlock(p1);
    }
    $('master-password').value = ''; $('master-password2').value = '';
    $('lock-screen').classList.add('hidden');
    $('main-view').classList.remove('hidden');
    await loadAll();
  } catch (e) {
    err.textContent = e.message || '解锁失败';
  }
}

/* ---------- 主机列表 ---------- */
async function loadAll() {
  state.hosts = await window.api.hostsList();
  state.sync = await window.api.syncGetConfig();
  renderGroups();
  renderHosts();
  updateSyncFoot();
}

function filteredHosts() {
  return state.hosts.filter((h) => {
    const okGroup = state.groupFilter === '全部' || (h.group || '未分组') === state.groupFilter;
    const q = state.search.trim().toLowerCase();
    const okSearch = !q || [h.name, h.host, h.username].join(' ').toLowerCase().includes(q);
    return okGroup && okSearch;
  });
}

function renderGroups() {
  const groups = ['全部', ...new Set(state.hosts.map((h) => h.group || '未分组'))];
  $('group-filter').innerHTML = groups.map((g) =>
    `<span class="chip ${g === state.groupFilter ? 'active' : ''}" data-g="${esc(g)}">${esc(g)}</span>`).join('');
  $('group-filter').querySelectorAll('.chip').forEach((c) => {
    c.onclick = () => { state.groupFilter = c.dataset.g; renderGroups(); renderHosts(); };
  });
}

function renderHosts() {
  const list = $('host-list');
  const hosts = filteredHosts();
  if (!hosts.length) { list.innerHTML = '<p style="color:var(--muted);text-align:center;padding:20px 0">没有主机，点击「添加」新建</p>'; return; }
  list.innerHTML = hosts.map((h) => `
    <div class="host-item" data-id="${h.id}">
      <div class="h-name">${esc(h.name || h.host)}</div>
      <div class="h-addr">${esc(h.username)}@${esc(h.host)}:${h.port || 22}${h.group ? ' · ' + esc(h.group) : ''}</div>
      <div class="h-actions">
        <button data-act="connect">连接</button>
        <button data-act="edit">编辑</button>
        <button data-act="del" class="danger">删除</button>
      </div>
    </div>`).join('');
  list.querySelectorAll('.host-item').forEach((el) => {
    const id = el.dataset.id;
    el.addEventListener('dblclick', () => connectHost(id));
    el.querySelectorAll('button').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        if (b.dataset.act === 'connect') connectHost(id);
        if (b.dataset.act === 'edit') openHostModal(state.hosts.find((h) => h.id === id));
        if (b.dataset.act === 'del' && confirm('确定删除这台主机吗？')) deleteHost(id);
      };
    });
  });
}

async function deleteHost(id) {
  await window.api.hostsDelete(id);
  await loadAll();
  status('已删除主机');
}

/* ---------- 主机编辑 ---------- */
function openHostModal(host) {
  state.editingHost = host || null;
  $('host-modal-title').textContent = host ? '编辑主机' : '添加主机';
  $('f-name').value = host?.name || '';
  $('f-group').value = host?.group || '';
  $('f-host').value = host?.host || '';
  $('f-port').value = host?.port || 22;
  $('f-user').value = host?.username || 'root';
  $('f-auth').value = host?.authType || 'password';
  $('f-password').value = host?.password || '';
  $('f-keypath').value = host?.keyPath || '';
  $('f-keypass').value = host?.keyPassphrase || '';
  toggleAuthRow();
  $('host-modal').classList.remove('hidden');
  $('f-name').focus();
}

function toggleAuthRow() {
  const isKey = $('f-auth').value === 'key';
  $('row-password').classList.toggle('hidden', isKey);
  $('row-key').classList.toggle('hidden', !isKey);
}

async function saveHostModal() {
  const host = {
    ...(state.editingHost || {}),
    name: $('f-name').value.trim(),
    group: $('f-group').value.trim(),
    host: $('f-host').value.trim(),
    port: Number($('f-port').value) || 22,
    username: $('f-user').value.trim(),
    authType: $('f-auth').value,
    password: $('f-password').value,
    keyPath: $('f-keypath').value.trim(),
    keyPassphrase: $('f-keypass').value,
  };
  if (!host.host || !host.username) { alert('请填写主机地址和用户名'); return; }
  try {
    await window.api.hostsSave(host);
    $('host-modal').classList.add('hidden');
    await loadAll();
    status('已保存主机：' + (host.name || host.host));
  } catch (e) { alert(e.message); }
}

/* ---------- SSH 终端 ---------- */
async function connectHost(hostId) {
  const host = state.hosts.find((h) => h.id === hostId);
  if (!host) return;
  status('正在连接 ' + host.host + ' …');
  try {
    const { id, name } = await window.api.sshConnect(hostId, 120, 30);
    createTerminalTab(id, name);
    status('已连接：' + name);
  } catch (e) {
    status('连接失败');
    alert(e.message);
  }
}

function createTerminalTab(sessionId, name) {
  // 隐藏欢迎页
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));

  const tab = document.createElement('div');
  tab.className = 'tab active';
  tab.innerHTML = `<span>${esc(name)}</span><button class="x" title="关闭">✕</button>`;
  tab.onclick = () => activateSession(sessionId);
  tab.querySelector('.x').onclick = (ev) => { ev.stopPropagation(); closeSession(sessionId); };
  $('tabs').appendChild(tab);

  const pane = document.createElement('div');
  pane.className = 'pane term active';
  pane.id = 'pane-' + sessionId;
  $('panes').appendChild(pane);

  const term = new Terminal({
    cursorBlink: true,
    fontSize: 14,
    fontFamily: 'Consolas, "Microsoft YaHei", monospace',
    theme: { background: '#0f1115', foreground: '#e6e9f0', cursor: '#6c8cff' },
    allowProposedApi: true,
  });
  const FitAddonClass = window.FitAddon.FitAddon;
  const fit = new FitAddonClass();
  term.loadAddon(fit);
  term.open(pane);
  fit.fit();
  term.onData((data) => window.api.sshWrite(sessionId, data));
  term.onResize(({ cols, rows }) => window.api.sshResize(sessionId, cols, rows));
  // 右键菜单：打开 SFTP
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.key === 'F9') { toggleSftp(sessionId); return false; }
    return true;
  });

  state.sessions.set(sessionId, { term, fit, hostName: name, pane, tab, sftpPath: '~' });
  state.activeSession = sessionId;

  // 工具条提示：SFTP 按钮
  const bar = document.createElement('div');
  bar.style.cssText = 'position:absolute;top:8px;right:16px;z-index:5;display:flex;gap:6px';
  bar.innerHTML = `<button class="btn small" id="sftp-open-${sessionId}">📁 SFTP（F9）</button>`;
  pane.appendChild(bar);
  bar.querySelector('button').onclick = () => toggleSftp(sessionId);

  new ResizeObserver(() => { try { fit.fit(); } catch {} }).observe(pane);
}

function activateSession(sessionId) {
  state.activeSession = sessionId;
  document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
  document.querySelectorAll('.pane').forEach((p) => p.classList.remove('active'));
  const s = state.sessions.get(sessionId);
  if (!s) return;
  s.tab.classList.add('active');
  s.pane.classList.add('active');
  try { s.fit.fit(); } catch {}
  s.term.focus();
}

async function closeSession(sessionId) {
  const s = state.sessions.get(sessionId);
  if (!s) return;
  await window.api.sshClose(sessionId);
  s.tab.remove(); s.pane.remove(); s.term.dispose();
  state.sessions.delete(sessionId);
  if (state.activeSession === sessionId) {
    state.activeSession = null;
    const first = state.sessions.keys().next().value;
    if (first) activateSession(first);
    else {
      document.querySelector('.welcome-tab')?.classList.add('active');
      $('pane-welcome')?.classList.add('active');
    }
  }
  if (state.sessions.size === 0) $('sftp-panel').classList.add('hidden');
}

window.api.onSshData(({ id, data }) => {
  const s = state.sessions.get(id);
  if (s) s.term.write(data);
});
window.api.onSshClosed(({ id }) => {
  const s = state.sessions.get(id);
  if (s) { s.term.write('\r\n\x1b[31m[连接已断开]\x1b[0m\r\n'); status('连接已断开：' + s.hostName); }
});

/* ---------- SFTP ---------- */
async function toggleSftp(sessionId) {
  const panel = $('sftp-panel');
  if (!panel.classList.contains('hidden') && state.activeSession === sessionId) {
    panel.classList.add('hidden');
    return;
  }
  state.activeSession = sessionId;
  panel.classList.remove('hidden');
  await refreshSftp(sessionId);
}

async function refreshSftp(sessionId) {
  const s = state.sessions.get(sessionId);
  if (!s) return;
  const listEl = $('sftp-list');
  listEl.innerHTML = '<p style="color:var(--muted);padding:10px">加载中…</p>';
  try {
    const items = await window.api.sftpList(sessionId, s.sftpPath);
    $('sftp-path').textContent = s.sftpPath;
    listEl.innerHTML = items.map((it, i) => `
      <div class="sftp-item" data-i="${i}">
        <span>${it.isDir ? '📁' : '📄'}</span>
        <span class="name">${esc(it.name)}</span>
        <span class="size">${it.isDir ? '' : formatSize(it.size)}</span>
      </div>`).join('') || '<p style="color:var(--muted);padding:10px">空目录</p>';
    listEl.querySelectorAll('.sftp-item').forEach((el) => {
      el.onclick = async () => {
        const it = items[Number(el.dataset.i)];
        const p = (s.sftpPath === '~' ? it.name : s.sftpPath.replace(/\/$/, '') + '/' + it.name);
        if (it.isDir) { s.sftpPath = p; await refreshSftp(sessionId); }
        else {
          const r = await window.api.sftpDownload(sessionId, p);
          if (r?.ok) status('已下载到：' + r.filePath);
        }
      };
    });
  } catch (e) {
    listEl.innerHTML = `<p style="color:var(--danger);padding:10px">${esc(e.message)}</p>`;
  }
}

function formatSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

/* ---------- 云同步 ---------- */
function updateSyncFoot() {
  const s = state.sync;
  $('sidebar-foot').textContent = s?.backend && s.backend !== 'none'
    ? `同步：${s.backend === 'webdav' ? 'WebDAV' : '自建服务器'}${s.lastSyncAt ? ' · 上次 ' + new Date(s.lastSyncAt).toLocaleString() : ''}`
    : '未配置云同步（仅本地）';
}

function openSyncModal() {
  const s = state.sync || {};
  $('s-backend').value = s.backend || 'none';
  $('s-wd-url').value = s.webdav?.url || '';
  $('s-wd-user').value = s.webdav?.username || '';
  $('s-wd-pass').value = s.webdav?.password || '';
  $('s-cu-url').value = s.custom?.url || '';
  $('s-cu-token').value = s.custom?.token || '';
  $('s-last').textContent = s.lastSyncAt
    ? `上次同步：${new Date(s.lastSyncAt).toLocaleString()}（${s.lastSyncDirection === 'upload' ? '上传' : '下载'}）`
    : '还没有同步过。';
  toggleSyncRows();
  $('sync-modal').classList.remove('hidden');
}

function toggleSyncRows() {
  const b = $('s-backend').value;
  $('s-webdav').classList.toggle('hidden', b !== 'webdav');
  $('s-custom').classList.toggle('hidden', b !== 'custom');
}

async function saveSyncConfig() {
  const cfg = {
    backend: $('s-backend').value,
    webdav: { url: $('s-wd-url').value.trim(), username: $('s-wd-user').value.trim(), password: $('s-wd-pass').value },
    custom: { url: $('s-cu-url').value.trim(), token: $('s-cu-token').value },
  };
  await window.api.syncSaveConfig(cfg);
  state.sync = { ...state.sync, ...cfg };
  updateSyncFoot();
}

async function doSync(direction) {
  await saveSyncConfig();
  status(direction === 'push' ? '正在上传到云端…' : '正在从云端下载…');
  try {
    if (direction === 'push') {
      await window.api.syncPush();
      status('已上传到云端');
    } else {
      const r = await window.api.syncPull();
      if (!r.found) { alert('云端还没有备份，先上传一次吧'); status('云端无备份'); return; }
      state.hosts = r.hosts; state.sync = r.sync;
      renderGroups(); renderHosts(); updateSyncFoot();
      status('已从云端下载并更新');
    }
    openSyncModal(); // 刷新“上次同步”时间
  } catch (e) {
    status('同步失败');
    alert('同步失败：' + e.message);
  }
}

/* ---------- 事件绑定 ---------- */
$('unlock-btn').onclick = doUnlock;
$('master-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') doUnlock(); });
$('lock-btn').onclick = async () => {
  await window.api.vaultLock();
  for (const id of [...state.sessions.keys()]) closeSession(id);
  $('main-view').classList.add('hidden');
  await initLock();
};
$('add-host-btn').onclick = () => openHostModal(null);
$('host-cancel').onclick = () => $('host-modal').classList.add('hidden');
$('host-save').onclick = saveHostModal;
$('f-auth').onchange = toggleAuthRow;
$('pick-key-btn').onclick = async () => {
  const p = await window.api.pickKeyFile();
  if (p) $('f-keypath').value = p;
};
$('search').oninput = (e) => { state.search = e.target.value; renderHosts(); };
$('sync-btn').onclick = openSyncModal;
$('sync-close').onclick = () => $('sync-modal').classList.add('hidden');
$('s-backend').onchange = toggleSyncRows;
$('sync-push-btn').onclick = () => doSync('push');
$('sync-pull-btn').onclick = () => doSync('pull');
$('sftp-close-btn').onclick = () => $('sftp-panel').classList.add('hidden');
$('sftp-upload-btn').onclick = async () => {
  const s = state.sessions.get(state.activeSession);
  if (!s) return;
  const r = await window.api.sftpUpload(state.activeSession, s.sftpPath);
  if (r?.ok) { status('已上传：' + r.remotePath); await refreshSftp(state.activeSession); }
};

initLock();
