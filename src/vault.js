'use strict';
/**
 * 本地加密保险库
 * - 整个保险库（主机、密码、同步配置）用一个主密码加密后存盘
 * - 算法：AES-256-GCM + PBKDF2-SHA256（600,000 次迭代）
 * - 磁盘上永远不出现明文密码；同步上传的也是这份已加密文件
 */
const crypto = require('crypto');

const PBKDF2_ITERATIONS = 600000;
const KEY_LEN = 32; // AES-256
const SALT_LEN = 16;
const IV_LEN = 12; // GCM 推荐 12 字节

function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LEN, 'sha256');
}

/** 把明文对象加密成可存盘的 JSON 字符串 */
function encryptVault(plainObject, password) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(plainObject), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    format: 'ssh-connector-vault',
    version: 1,
    kdf: 'pbkdf2-sha256',
    iterations: PBKDF2_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: ciphertext.toString('base64'),
  });
}

/** 解密保险库文件；密码错误时抛出 Error('主密码错误') */
function decryptVault(vaultJson, password) {
  let parsed;
  try {
    parsed = JSON.parse(vaultJson);
  } catch {
    throw new Error('保险库文件已损坏');
  }
  if (parsed.format !== 'ssh-connector-vault') throw new Error('不是有效的保险库文件');
  const salt = Buffer.from(parsed.salt, 'base64');
  const iv = Buffer.from(parsed.iv, 'base64');
  const tag = Buffer.from(parsed.tag, 'base64');
  const key = deriveKey(password, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let plaintext;
  try {
    plaintext = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'base64')),
      decipher.final(),
    ]);
  } catch {
    throw new Error('主密码错误');
  }
  return JSON.parse(plaintext.toString('utf8'));
}

/** 新保险库的初始数据结构 */
function emptyVaultData() {
  return {
    hosts: [], // {id,name,group,host,port,username,authType,password,keyPath,keyPassphrase}
    sync: {
      backend: 'none', // none | webdav | custom
      webdav: { url: '', username: '', password: '' },
      custom: { url: '', token: '' },
      lastSyncAt: null,
      lastSyncDirection: null,
    },
    version: 1, // 每次保存 +1，用于同步冲突判断
    updatedAt: new Date().toISOString(),
  };
}

module.exports = { encryptVault, decryptVault, emptyVaultData, PBKDF2_ITERATIONS };
