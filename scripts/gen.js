// 定时抓取三个公开订阅源，合并后生成静态订阅文件
// 输出: sub.txt (base64 编码，客户端直接订阅) 与 sub_plain.txt (明文)
const fs = require('fs');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function httpGet(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept': '*/*' },
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return text;
}

function aesDecrypt(b64, key, iv) {
  const data = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

// 1) v2nodes：首页 data-config 里取出订阅链接，返回 base64
async function v2nodes() {
  const html = await httpGet('https://www.v2nodes.com/');
  const m = html.match(/data-config="(.*?)"/);
  if (!m || !m[1]) throw new Error('订阅链接截取失败');
  return await httpGet(m[1]);
}

// 2) shadowshare：AES-128-CBC 解密
const SHADOWSHARE_URLS = [
  'https://gitee.com/api/v5/repos/configshare/share/raw/%s?access_token=9019dae4f65bd15afba8888f95d7ebcc&ref=hotfix',
  'https://raw.githubusercontent.com/configshare/share/hotfix/%s',
  'https://shadowshare.v2cross.com/servers/%s',
];
async function shadowshare(file) {
  let lastErr;
  for (const tpl of SHADOWSHARE_URLS) {
    const url = tpl.replace('%s', file);
    try {
      const resp = await httpGet(url);
      return aesDecrypt(resp, '8YfiQ8wrkziZ5YFW', '8YfiQ8wrkziZ5YFW');
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error('所有接口均失败: ' + (lastErr && lastErr.message));
}

// 3) cnc07：JSON -> AES 解密 -> JSON，抽取 alias 里的 ss 节点
async function cnc07() {
  const resp = await httpGet('http://cnc07api.cnc07.com/api/cnc07iuapis');
  const j = JSON.parse(resp);
  if (!j.servers) throw new Error('缺少 servers 字段');
  const plain = aesDecrypt(j.servers, '1kv10h7t*C3f8c@$', '@$6l&bxb5n35c2w9');
  const arr = JSON.parse(plain);
  let out = '';
  for (const c of arr) {
    const m = (c.alias || '').match(/SS = ss, ([\d.]+), (\d+),encrypt-method=([\w-]+),password=([\w\d]+)/);
    if (m) out += `ss://${m[3]}:${m[4]}@${m[1]}:${m[2]}#${c.city_cn} ${c.city}\n`;
  }
  return out;
}

(async () => {
  const parts = [];
  const errors = [];

  try {
    const b64 = await v2nodes();
    parts.push(Buffer.from(b64, 'base64').toString('utf8'));
  } catch (e) { errors.push('v2nodes: ' + e.message); }

  try {
    parts.push(await shadowshare('shadowshareserver'));
  } catch (e) { errors.push('shadowshare: ' + e.message); }

  try {
    parts.push(await cnc07());
  } catch (e) { errors.push('cnc07: ' + e.message); }

  if (parts.length === 0) {
    console.error('所有订阅源均失败: ' + errors.join(' | '));
    process.exit(1);
  }

  const plain = parts.join('\n');
  const lines = plain.split('\n').filter(l => l.trim());
  fs.writeFileSync('sub_plain.txt', plain);
  fs.writeFileSync('sub.txt', Buffer.from(plain, 'utf8').toString('base64'));
  console.log(`已生成: ${lines.length} 行节点` + (errors.length ? `（部分源失败: ${errors.join(' | ')}）` : ''));
})();
