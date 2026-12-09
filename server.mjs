import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { applyLedgerChange, contractMeta, LedgerError, maxFileSize } from './public/domain.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const configuredMode = process.env.LEDGER_MODE || 'local';
const mode = configuredMode === 'team' ? 'private' : configuredMode;
if (!['local', 'demo', 'private'].includes(mode)) throw new Error('LEDGER_MODE 须设置为 local、demo 或 private。');
const host = process.env.LEDGER_HOST || (mode === 'demo' ? '0.0.0.0' : '127.0.0.1');
const port = Number(process.env.LEDGER_PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('LEDGER_PORT 须为有效端口号。');

const staticTypes = new Map([
  ['/', 'text/html; charset=utf-8'],
  ['/app.js', 'text/javascript; charset=utf-8'],
  ['/domain.js', 'text/javascript; charset=utf-8'],
  ['/storage.js', 'text/javascript; charset=utf-8'],
  ['/icons.js', 'text/javascript; charset=utf-8'],
  ['/styles.css', 'text/css; charset=utf-8'],
  ['/manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['/sw.js', 'text/javascript; charset=utf-8'],
  ['/assets/icon-192.png', 'image/png'],
  ['/assets/icon-512.png', 'image/png'],
  ['/assets/mesh.webp', 'image/webp'],
]);

const sessionLifetime = 12 * 60 * 60;
const key = value => createHash('sha256').update(value).digest('hex');
const deriveKey = promisify(scrypt);
const loginAttempts = new Map();

function requireCondition(condition, message, status = 400) {
  if (!condition) throw new LedgerError(message, status);
}

async function openPrivateLedger() {
  const loopback = host === '127.0.0.1' || host === 'localhost';
  const origin = new URL(process.env.LEDGER_ORIGIN || `http://127.0.0.1:${port}`);
  if (origin.href !== `${origin.origin}/` || !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('LEDGER_ORIGIN 须为账本的完整源地址，且不带路径。');
  }
  const secure = origin.protocol === 'https:';
  if (!secure && !(loopback && ['localhost', '127.0.0.1'].includes(origin.hostname))) {
    throw new Error('联网账本须使用 HTTPS。HTTP 仅供本机测试。');
  }

  const file = process.env.LEDGER_PASSWORD_FILE || process.env.LEDGER_OWNER_PASSWORD_FILE;
  const password = file ? readFileSync(file, 'utf8').replace(/\r?\n$/, '') : process.env.LEDGER_PASSWORD || process.env.LEDGER_OWNER_PASSWORD;
  if (!password || password.length < 14 || password.length > 256) throw new Error('账本密码应为 14–256 个字符。');
  const salt = randomBytes(16);
  const digest = await deriveKey(password, salt, 32);

  process.umask(0o077);
  const directory = resolve(process.env.LEDGER_DATA_DIR || join(root, 'data'));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const databasePath = join(directory, 'ledger.sqlite');
  const db = new DatabaseSync(databasePath);
  chmodSync(databasePath, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY CHECK (id = 1), orders TEXT NOT NULL
    );
    INSERT OR IGNORE INTO ledger VALUES (1, '[]');
    CREATE TABLE IF NOT EXISTS purchase_ledger (
      id INTEGER PRIMARY KEY CHECK (id = 1), purchases TEXT NOT NULL
    );
    INSERT OR IGNORE INTO purchase_ledger VALUES (1, '[]');
    CREATE TABLE IF NOT EXISTS contracts (
      order_id TEXT PRIMARY KEY, id TEXT NOT NULL, name TEXT NOT NULL, payload BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    DELETE FROM sessions;
  `);
  return { origin, secure, cookie: secure ? '__Host-ledger-session' : 'ledger-session', salt, digest, db };
}

const privateLedger = mode === 'private' ? await openPrivateLedger() : null;

function sessionCookie(token, maxAge) {
  return `${privateLedger.cookie}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${privateLedger.secure ? '; Secure' : ''}`;
}

function sessionToken(req) {
  const pair = (req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith(`${privateLedger.cookie}=`));
  const token = pair?.slice(privateLedger.cookie.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : '';
}

function requireSession(req) {
  const token = sessionToken(req);
  const session = token && privateLedger.db.prepare("SELECT 1 FROM sessions WHERE account = 'owner' AND token_hash = ? AND expires > ?").get(key(token), Date.now());
  requireCondition(session, '请输入账本密码。', 401);
}

function readLedger() {
  const row = privateLedger.db.prepare('SELECT orders, purchases FROM ledger JOIN purchase_ledger USING (id) WHERE id = 1').get();
  return { orders: JSON.parse(row.orders), purchases: JSON.parse(row.purchases) };
}

function allowLogin(req) {
  const now = Date.now();
  if (loginAttempts.size > 100) {
    for (const [id, entry] of loginAttempts) if (entry.expires <= now) loginAttempts.delete(id);
  }
  const id = req.socket.remoteAddress;
  const entry = loginAttempts.get(id);
  const current = entry?.expires > now ? entry : { attempts: 0, expires: now + 15 * 60_000 };
  requireCondition(current.attempts < 10, '登录尝试过多，请 15 分钟后重试。', 429);
  current.attempts += 1;
  loginAttempts.set(id, current);
  return id;
}

async function payload(req, limit) {
  const limitMessage = '上传内容超出大小限制。';
  requireCondition(!req.headers['content-length'] || Number(req.headers['content-length']) <= limit, limitMessage, 413);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    requireCondition(bytes <= limit, limitMessage, 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

function decodeJson(raw) {
  try {
    const value = JSON.parse(raw.toString());
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Return the same validation error for malformed bodies. */ }
  throw new LedgerError('无法读取请求内容。');
}

async function readJson(req, limit = 16_384) {
  requireCondition(req.headers['content-type']?.split(';')[0] === 'application/json', '请求格式无效。', 415);
  return decodeJson(await payload(req, limit));
}

async function readChange(req) {
  const type = req.headers['content-type'];
  if (!type?.startsWith('multipart/form-data;')) return { command: await readJson(req, 32_768) };
  const raw = await payload(req, maxFileSize + 65_536);
  let form;
  try { form = await new Request('http://ledger.invalid', { method: 'POST', headers: { 'Content-Type': type }, body: raw }).formData(); }
  catch { throw new LedgerError('无法读取合同文件。'); }
  const commandText = form.get('command');
  const file = form.get('contract');
  requireCondition(typeof commandText === 'string' && commandText.length <= 16_384 && file instanceof File, '无法读取合同文件。');
  const meta = contractMeta(file);
  return { command: decodeJson(commandText), meta, bytes: Buffer.from(await file.arrayBuffer()) };
}

async function login(req, res) {
  const { username, password } = await readJson(req);
  requireCondition(typeof password === 'string' && password.length <= 256, '密码不正确。', 401);
  const attemptId = allowLogin(req);
  const candidate = await deriveKey(password, privateLedger.salt, 32);
  const matches = timingSafeEqual(candidate, privateLedger.digest);
  requireCondition(matches && (username === undefined || (typeof username === 'string' && username.trim().toLowerCase() === 'owner')), '密码不正确。', 401);
  loginAttempts.delete(attemptId);
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  const previous = sessionToken(req);
  if (previous) privateLedger.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(key(previous));
  privateLedger.db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
  privateLedger.db.prepare("INSERT INTO sessions VALUES (?, 'owner', ?)").run(key(token), now + sessionLifetime * 1000);
  res.setHeader('Set-Cookie', sessionCookie(token, sessionLifetime));
  json(res, 200, readLedger());
}

function saveChange(command, meta, bytes) {
  const { db } = privateLedger;
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = readLedger();
    const { orders, purchases, fileChange } = applyLedgerChange(current, command, { actor: '负责人', file: meta });
    if (orders !== current.orders) db.prepare('UPDATE ledger SET orders = ? WHERE id = 1').run(JSON.stringify(orders));
    if (purchases !== current.purchases) db.prepare('UPDATE purchase_ledger SET purchases = ? WHERE id = 1').run(JSON.stringify(purchases));
    if (fileChange?.contract) {
      db.prepare(`INSERT INTO contracts VALUES (?, ?, ?, ?) ON CONFLICT(order_id)
        DO UPDATE SET id = excluded.id, name = excluded.name, payload = excluded.payload`)
        .run(fileChange.orderId, fileChange.contract.id, fileChange.contract.name, bytes);
    } else if (fileChange) {
      db.prepare('DELETE FROM contracts WHERE order_id = ?').run(fileChange.orderId);
    }
    db.exec('COMMIT');
    return { orders, purchases };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function handleApi(req, res, path) {
  requireCondition(privateLedger, '当前账本保存在本机。', 404);
  if (req.method === 'POST') requireCondition(req.headers.origin === privateLedger.origin.origin, '请从账本页面提交操作。', 403);
  if (path === '/api/login' && req.method === 'POST') return login(req, res);
  if (path === '/api/logout' && req.method === 'POST') {
    const token = sessionToken(req);
    if (token) privateLedger.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(key(token));
    res.setHeader('Set-Cookie', sessionCookie('', 0));
    return json(res, 200, {});
  }

  requireSession(req);
  if (path === '/api/state' && req.method === 'GET') return json(res, 200, readLedger());
  if (path === '/api/changes' && req.method === 'POST') {
    const { command, meta, bytes } = await readChange(req);
    return json(res, 200, saveChange(command, meta, bytes));
  }

  const match = path.match(/^\/api\/contracts\/([a-zA-Z0-9-]{8,64})\/([a-zA-Z0-9-]{8,64})$/);
  if (match && req.method === 'GET') {
    const contract = privateLedger.db.prepare('SELECT name, payload FROM contracts WHERE order_id = ? AND id = ?').get(match[1], match[2]);
    requireCondition(contract, '该合同已更新或移除，请刷新后查看。', 404);
    const filename = encodeURIComponent(contract.name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`);
    res.writeHead(200, {
      'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream', 'Content-Length': contract.payload.length,
      'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
    });
    return res.end(contract.payload);
  }
  throw new LedgerError('没有找到这个页面。', 404);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const framePolicy = privateLedger ? "; frame-ancestors 'none'" : '';
  res.setHeader('Content-Security-Policy', `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'${framePolicy}`);
  try {
    if (privateLedger) requireCondition(req.headers.host === privateLedger.origin.host, '此访问地址与账本配置不一致。', 421);
    const path = new URL(req.url, 'http://ledger.invalid').pathname;
    if (path.startsWith('/api/')) return await handleApi(req, res, path);
    requireCondition(staticTypes.has(path) && ['GET', 'HEAD'].includes(req.method), '没有找到这个页面。', 404);
    const file = path === '/' ? 'index.html' : path.slice(1);
    let data = readFileSync(join(root, 'public', file));
    if (path === '/' && mode !== 'local') data = Buffer.from(data.toString().replace('data-mode="local"', `data-mode="${mode}"`));
    res.writeHead(200, { 'Content-Type': staticTypes.get(path), 'Cache-Control': 'no-cache', 'Content-Length': data.length });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    if (!(error instanceof LedgerError)) console.error(error.message);
    if (!res.headersSent) json(res, error.status || 500, { error: error instanceof LedgerError ? error.message : '账本暂时不可用，请稍后重试。' });
    else res.end();
  }
});

server.requestTimeout = 90_000;
const modeLabel = { local: '单人账本', demo: '演示模式', private: '联网账本' };
server.listen(port, host, () => console.log(`丝网账本 ${modeLabel[mode]} · ${host}:${port}`));
